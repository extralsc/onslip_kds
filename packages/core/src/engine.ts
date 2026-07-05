import type {
  Callout,
  Dish,
  EngineOptions,
  NewOrder,
  Order,
  OrderItem,
  Station,
} from './types.js';

/** Format engine-clock seconds as mm:ss (for human-readable log lines). */
function mmss(seconds: number): string {
  const s = Math.round(seconds);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * The kitchen scheduling engine — a pure `state + event -> new state + call-outs`
 * core. Every event (new order, started, ready, clock tick) triggers a FULL
 * replan of all active orders. No incremental logic: with tens of active orders
 * it takes microseconds, and simplicity wins.
 *
 * Ported verbatim (in semantics) from reference/kitchen-engine.js — INCLUDING the
 * liveness guard in {@link resyncTableAfterCapacity} (PROJECT.md step 4b): never
 * lift an item whose start time has already arrived, or a single table whose
 * volume exceeds a station's capacity livelocks forever. reference/kitchen-rush.js
 * is the OLDER copy that lacks the guard and demonstrates the livelock.
 */
export class KitchenEngine {
  private readonly dishes: Map<string, Dish>;
  private readonly stations: Map<string, Station>;
  private readonly options: EngineOptions;
  private readonly orders = new Map<string, Order>();
  /** Log a batch decision only when it is NEW (otherwise every replan spams). */
  private readonly loggedBatches = new Set<string>();
  private readonly loggedWarnings = new Set<string>();
  private batchCounter = 0;

  constructor(dishes: Dish[], stations: Station[], options: EngineOptions) {
    this.dishes = new Map(dishes.map((d) => [d.id, d]));
    this.stations = new Map(stations.map((s) => [s.id, s]));
    this.options = options;
  }

  dish(id: string): Dish {
    const d = this.dishes.get(id);
    if (!d) throw new Error(`unknown dish ${id}`);
    return d;
  }

  /**
   * Add or update a dish in the catalog. Production is dynamic — products appear
   * as orders arrive — so the API upserts each resolved dish before ingesting an
   * order. Purely additive; it does not affect replan semantics.
   */
  upsertDish(dish: Dish): void {
    this.dishes.set(dish.id, dish);
  }

  hasDish(id: string): boolean {
    return this.dishes.has(id);
  }

  private log(line: string): void {
    this.options.log?.(line);
  }

  // ---------- EVENTS IN ----------
  // Everything that happens in the world enters here. Each event mutates state
  // and ends with a full replan.

  ingestOrder(input: NewOrder, now: number): void {
    const order: Order = {
      id: input.id,
      tableNumber: input.tableNumber,
      receivedAt: input.receivedAt,
      deadline: input.receivedAt + this.options.maxWaitSeconds,
      items: input.items.map((it) => ({
        id: it.id,
        orderId: input.id,
        dishId: it.dishId,
        status: 'WAITING',
        plannedStart: null,
        actualStart: null,
        actualReady: null,
        batchId: null,
        comment: it.comment,
      })),
    };
    this.orders.set(order.id, order);
    this.log(
      `${mmss(now)}  ORDER IN  table ${order.tableNumber}: ` +
        order.items.map((i) => this.dish(i.dishId).name).join(', '),
    );
    this.replan(now);
  }

  markStarted(itemId: string, now: number): void {
    const it = this.findItem(itemId);
    it.status = 'STARTED';
    it.actualStart = now;
    this.replan(now);
  }

  markReady(itemId: string, now: number): void {
    const it = this.findItem(itemId);
    it.status = 'READY';
    it.actualReady = now;
    const o = this.orders.get(it.orderId)!;
    this.log(`${mmss(now)}  READY     ${this.dish(it.dishId).name} (table ${o.tableNumber})`);

    // Whole table done? -> signal the pass/expo.
    if (o.items.every((i) => i.status === 'READY' || i.status === 'SERVED')) {
      o.completedAt = now;
      this.log(
        `${mmss(now)}  >> TABLE ${o.tableNumber} COMPLETE - serve! (wait ${mmss(now - o.receivedAt)})`,
      );
      o.items.forEach((i) => (i.status = 'SERVED'));
    }
    this.replan(now);
  }

  /** Mark an item served explicitly (expo hand-out); idempotent-ish. */
  markServed(itemId: string, now: number): void {
    const it = this.findItem(itemId);
    it.status = 'SERVED';
    this.replan(now);
  }

  /** The clock itself is an event. */
  tick(now: number): void {
    this.replan(now);
  }

  findItem(itemId: string): OrderItem {
    for (const o of this.orders.values())
      for (const it of o.items) if (it.id === itemId) return it;
    throw new Error(`unknown item ${itemId}`);
  }

  getOrders(): Order[] {
    return [...this.orders.values()];
  }

  /**
   * Restore an order with its persisted item states. The plan is a pure function
   * of the facts (statuses + actual timestamps), so the API can rebuild the whole
   * engine from the DB on every event/tick rather than keeping long-lived state.
   */
  restoreOrder(order: Order): void {
    this.orders.set(order.id, order);
  }

  getOrder(id: string): Order | undefined {
    return this.orders.get(id);
  }

  // ============================================================
  //  THE REPLAN — the heart. Five steps, run on every event.
  // ============================================================
  replan(now: number): void {
    const active = [...this.orders.values()].filter((o) =>
      o.items.some((i) => i.status !== 'SERVED'),
    );

    // ---- Step 1: meal time per table ---------------------------------
    // Driven by the dish that finishes LAST:
    //  - STARTED dish: actualStart + prep (but never in the past — a late dish
    //    automatically pushes the whole table forward)
    //  - not-yet-started dish: earliest now + prep
    const mealTime = new Map<string, number>();
    for (const o of active) {
      let m = now;
      for (const it of o.items) {
        if (it.status === 'READY' || it.status === 'SERVED') continue;
        const t = this.dish(it.dishId).prepSeconds;
        if (it.status === 'STARTED') {
          m = Math.max(m, Math.max((it.actualStart ?? now) + t, now + 30));
        } else {
          m = Math.max(m, now + t);
        }
      }
      mealTime.set(o.id, m);
    }

    // ---- Step 2: backward-count start times --------------------------
    // Every not-yet-started dish gets start = table's meal time - prep, so the
    // whole table lands together.
    const pending: OrderItem[] = [];
    for (const o of active)
      for (const it of o.items)
        if (it.status === 'WAITING' || it.status === 'CALLED') {
          it.plannedStart = mealTime.get(o.id)! - this.dish(it.dishId).prepSeconds;
          // Re-batching only re-plans not-yet-fired dishes; a batch that already
          // fired stays grouped so it keeps cooking as one load (not re-split).
          if (it.status === 'WAITING') it.batchId = null;
          pending.push(it);
        }

    // ---- Steps 3-5 ---------------------------------------------------
    this.batchItems(pending, mealTime, now);
    this.applyStationCapacity(pending, now);
    this.resyncTableAfterCapacity(pending, mealTime, now);
    this.announce(pending, now);
  }

  // ------------------------------------------------------------
  //  Step 3: BATCHING across table boundaries.
  //  Same dish, start times within the batch window, up to maxBatch -> cook
  //  together. Batch start = the LATEST member's start (we'd rather delay a
  //  little than serve cold). If the delay would blow a table's deadline that
  //  member leaves the batch. When a batch delays a table, that table's OTHER
  //  dishes are resynced so the whole table still lands together.
  // ------------------------------------------------------------
  private batchItems(pending: OrderItem[], mealTime: Map<string, number>, now: number): void {
    const perDish = new Map<string, OrderItem[]>();
    for (const it of pending) {
      const d = this.dish(it.dishId);
      if (!d.canBatch || it.status === 'CALLED') continue; // already on screen -> leave it
      if (!perDish.has(it.dishId)) perDish.set(it.dishId, []);
      perDish.get(it.dishId)!.push(it);
    }

    for (const [dishId, items] of perDish) {
      const d = this.dish(dishId);
      items.sort((a, b) => a.plannedStart! - b.plannedStart!);

      let group: OrderItem[] = [];
      const closeGroup = (): void => {
        if (group.length >= 2) this.formBatch(group, d, mealTime, now);
        group = [];
      };

      for (const it of items) {
        const fits =
          group.length > 0 &&
          it.plannedStart! - group[0]!.plannedStart! <= this.options.batchWindowSeconds &&
          group.length < d.maxBatch;
        if (group.length === 0 || fits) group.push(it);
        else {
          closeGroup();
          group = [it];
        }
      }
      closeGroup();
    }
  }

  private formBatch(
    group: OrderItem[],
    dish: Dish,
    mealTime: Map<string, number>,
    now: number,
  ): void {
    const batchStart = Math.max(...group.map((i) => i.plannedStart!));
    const members: { it: OrderItem; o: Order; newMealTime: number }[] = [];

    for (const it of group) {
      const o = this.orders.get(it.orderId)!;
      const newMealTime = Math.max(mealTime.get(o.id)!, batchStart + dish.prepSeconds);
      // Deadline guard: does batching blow the table's wait budget?
      if (newMealTime > o.deadline) continue; // run it separately instead
      // Gap guard: siblings ALREADY cooking can't be delayed. If the batch would
      // leave them waiting too long at the pass -> skip this member.
      let gapOk = true;
      for (const sibling of o.items) {
        if (sibling.status === 'STARTED' || sibling.status === 'READY') {
          const readyAt =
            sibling.status === 'READY'
              ? sibling.actualReady!
              : sibling.actualStart! + this.dish(sibling.dishId).prepSeconds;
          if (newMealTime - readyAt > this.options.maxGapSeconds) {
            gapOk = false;
            break;
          }
        }
      }
      if (!gapOk) continue;
      members.push({ it, o, newMealTime });
    }
    if (members.length < 2) return;

    const batchId = 'B' + ++this.batchCounter;
    for (const { it, o, newMealTime } of members) {
      it.batchId = batchId;
      it.plannedStart = batchStart;

      // Table's meal time moved? -> resync the table's OTHER dishes.
      if (newMealTime > mealTime.get(o.id)!) {
        mealTime.set(o.id, newMealTime);
        for (const sibling of o.items) {
          if (sibling === it || sibling.batchId) continue;
          if (sibling.status === 'WAITING' || sibling.status === 'CALLED') {
            sibling.plannedStart = newMealTime - this.dish(sibling.dishId).prepSeconds;
          }
        }
      }
    }

    const signature =
      dish.id + '|' + members.map((m) => m.it.id).sort().join(',') + '|' + batchStart;
    if (!this.loggedBatches.has(signature)) {
      this.loggedBatches.add(signature);
      const tables = [...new Set(members.map((m) => m.o.tableNumber))].join(', ');
      this.log(
        `${mmss(now)}  BATCH     ${dish.name} x${members.length} (table ${tables}) -> shared start ${mmss(batchStart)}`,
      );
    }
  }

  // ------------------------------------------------------------
  //  Step 4: STATION CAPACITY.
  //  Greedy model: each station has N slots. Dishes take a slot for their cook
  //  time. If all slots are busy at the planned start, the start is pushed to the
  //  first free slot — and then the whole table's meal time + siblings shift
  //  forward in the next replan.
  //
  //  Queue order: COMMITTED tables first (a table with a dish already cooking or
  //  done), then by planned start. Once a table is on the fire it must finish as a
  //  unit — its remaining dishes preempt not-yet-started tables so a plated dish
  //  never strands at the pass waiting on a sibling stuck behind fresh orders.
  //
  //  TABLE COHESION: a table's same-station dishes are kept CONTIGUOUS (ordered by
  //  the table's earliest planned start, then grouped by table) so they grab
  //  adjacent slots and cook as one load instead of being interleaved with other
  //  tables. It's a PREFERENCE, not an absolute — the greedy loop still fills every
  //  free slot, so a table splits only when capacity genuinely forces it. (A strict
  //  "wait for the whole load" rule was tried and rejected: it livelocks a large
  //  table under a saturated station — see engine.committed.test.ts.)
  //
  //  BATCH = ONE SLOT: a batch of identical batchable dishes cooks TOGETHER (a cook
  //  makes them in one go), so it occupies a single slot, not N. That's why a
  //  table's 6 salads fire together instead of dribbling over a 4-cap cold station.
  //  Deadlines are guarded by the warning; finish-together by resyncTableAfterCapacity.
  // ------------------------------------------------------------
  private applyStationCapacity(pending: OrderItem[], now: number): void {
    // A table is "committed" once any of its dishes is cooking or plated.
    const committed = new Set<string>();
    for (const o of this.orders.values())
      if (o.items.some((i) => i.status === 'STARTED' || i.status === 'READY'))
        committed.add(o.id);

    for (const [stationId, station] of this.stations) {
      // Slots already busy with dishes that are cooking right now (a running batch
      // shares one slot — dedupe by batchId).
      const slots: number[] = [];
      const busyBatch = new Set<string>();
      for (const o of this.orders.values())
        for (const it of o.items)
          if (it.status === 'STARTED' && this.dish(it.dishId).stationId === stationId) {
            if (it.batchId) {
              if (busyBatch.has(it.batchId)) continue;
              busyBatch.add(it.batchId);
            }
            slots.push((it.actualStart ?? now) + this.dish(it.dishId).prepSeconds);
          }
      while (slots.length < station.capacity) slots.push(0); // free
      slots.sort((a, b) => a - b);

      // Build cook UNITS: a batch is one unit (one slot); unbatched dishes are their
      // own unit.
      const onStation = pending.filter((i) => this.dish(i.dishId).stationId === stationId);
      const batches = new Map<string, OrderItem[]>();
      const units: { items: OrderItem[]; prep: number; planned: number; orderId: string }[] = [];
      for (const it of onStation) {
        if (it.batchId) {
          const arr = batches.get(it.batchId);
          if (arr) arr.push(it);
          else batches.set(it.batchId, [it]);
        } else {
          units.push({ items: [it], prep: this.dish(it.dishId).prepSeconds, planned: it.plannedStart!, orderId: it.orderId });
        }
      }
      for (const members of batches.values())
        units.push({
          items: members,
          prep: this.dish(members[0]!.dishId).prepSeconds,
          planned: Math.min(...members.map((m) => m.plannedStart!)),
          orderId: members[0]!.orderId,
        });

      // Order units: committed first, then the table's earliest start (cohesion),
      // then planned start.
      const tableStart = new Map<string, number>();
      for (const u of units) {
        const cur = tableStart.get(u.orderId);
        if (cur === undefined || u.planned < cur) tableStart.set(u.orderId, u.planned);
      }
      units.sort((a, b) => {
        const ca = committed.has(a.orderId) ? 0 : 1;
        const cb = committed.has(b.orderId) ? 0 : 1;
        if (ca !== cb) return ca - cb; // committed tables win the slot
        const ta = tableStart.get(a.orderId)!;
        const tb = tableStart.get(b.orderId)!;
        if (ta !== tb) return ta - tb; // earliest table first
        if (a.orderId !== b.orderId) return a.orderId < b.orderId ? -1 : 1; // keep a table together
        return a.planned - b.planned;
      });

      for (const u of units) {
        slots.sort((a, b) => a - b);
        const freeFrom = slots[0]!;
        const start = Math.max(u.planned, freeFrom);
        for (const it of u.items) {
          const orig = it.plannedStart!;
          it.plannedStart = start; // batch members share the load's start
          if (start > orig) {
            const o = this.orders.get(it.orderId)!;
            if (start + u.prep > o.deadline && !this.loggedWarnings.has(it.id)) {
              this.loggedWarnings.add(it.id);
              this.log(
                `${mmss(now)}  WARNING   table ${o.tableNumber}: ${this.dish(it.dishId).name} may blow its deadline (${station.name} full)`,
              );
            }
          }
        }
        slots[0] = start + u.prep; // one slot for the whole unit (batch cooks together)
      }
    }
  }

  // ------------------------------------------------------------
  //  Step 4b: A CAPACITY DELAY RESYNCS THE TABLE.
  //  If a station queue pushed a dish forward, the table's other dishes must wait
  //  for it — otherwise the table is served out of sync. (Batched dishes are left
  //  alone: their start is shared with other tables.)
  // ------------------------------------------------------------
  private resyncTableAfterCapacity(
    pending: OrderItem[],
    mealTime: Map<string, number>,
    now: number,
  ): void {
    const perOrder = new Map<string, OrderItem[]>();
    for (const it of pending) {
      if (!perOrder.has(it.orderId)) perOrder.set(it.orderId, []);
      perOrder.get(it.orderId)!.push(it);
    }
    for (const [orderId, items] of perOrder) {
      let m = mealTime.get(orderId)!;
      for (const it of items) m = Math.max(m, it.plannedStart! + this.dish(it.dishId).prepSeconds);
      if (m > mealTime.get(orderId)!) {
        mealTime.set(orderId, m);
        for (const it of items) {
          // LIVENESS (PROJECT.md 4b): NEVER lift an item whose start is already
          // due. Otherwise a table can be pushed forward forever without anything
          // ever starting, when a single table's volume exceeds a station's
          // capacity. A small gap beats an eternal wait.
          if (it.status === 'WAITING' && !it.batchId && it.plannedStart! > now) {
            it.plannedStart = Math.max(it.plannedStart!, m - this.dish(it.dishId).prepSeconds);
          }
        }
      }
    }
  }

  // ------------------------------------------------------------
  //  Step 5: CALL-OUT to the station screens.
  //  WAITING items whose start time has arrived become CALLED. Batch members are
  //  called together. (In production: WebSocket push to the station's channel.)
  // ------------------------------------------------------------
  private announce(pending: OrderItem[], now: number): void {
    const toCall = pending.filter((i) => i.status === 'WAITING' && i.plannedStart! <= now);
    const groups = new Map<string, OrderItem[]>(); // station + batch -> items
    for (const it of toCall) {
      const key = this.dish(it.dishId).stationId + '|' + (it.batchId ?? it.id);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(it);
    }
    for (const [key, items] of groups) {
      items.forEach((i) => (i.status = 'CALLED'));
      const stationId = key.split('|')[0]!;
      const callout: Callout = { stationId, batchId: items[0]!.batchId, items };
      this.options.onCallout(callout, now);
    }
  }
}

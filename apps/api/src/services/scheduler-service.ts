import {
  KitchenEngine,
  engineTuningFromConfig,
  kitchenStations,
  type ItemStatus as EngineItemStatus,
  type Order as EngineOrder,
} from '@kds/core';
import type { ItemStatus } from '@prisma/client';
import type { ConfigService } from '../config/config-service.js';
import type { Broadcaster } from '../realtime/broadcaster.js';
import * as repo from '../db/repositories.js';
import { passView, stationState } from '../views.js';

const toSec = (d: Date): number => Math.floor(d.getTime() / 1000);
const toDate = (sec: number): Date => new Date(sec * 1000);

/**
 * The dirigent. On every event (new order, start, ready) and on a clock tick, it
 * rebuilds the engine from the DB, runs a full replan (meal-time per table →
 * backward-count each dish's start → batch → capacity), fires whatever is now
 * due, holds the rest, persists the plan, and broadcasts the changes. The engine
 * plan is a pure function of the facts, so rebuilding from the DB each time keeps
 * Postgres the single source of truth.
 */
export class SchedulerService {
  private running = false;
  private rerun = false;

  constructor(
    private readonly config: ConfigService,
    private readonly broadcaster: Broadcaster,
  ) {}

  /** Coalesce concurrent triggers into one in-flight replan + one rerun. */
  async replan(nowMs = Date.now()): Promise<void> {
    if (this.running) {
      this.rerun = true;
      return;
    }
    this.running = true;
    try {
      await this.runOnce(nowMs);
      while (this.rerun) {
        this.rerun = false;
        await this.runOnce(Date.now());
      }
    } finally {
      this.running = false;
    }
  }

  private async runOnce(nowMs: number): Promise<void> {
    const now = Math.floor(nowMs / 1000);
    const cfg = this.config.get();
    const [orders, dishes, dbStations] = await Promise.all([
      repo.listSchedulableOrders(),
      repo.listAllDishes(),
      repo.listStations(),
    ]);
    if (orders.length === 0) return;

    // The Settings page edits station capacity in the DB — let it drive the
    // planner. A null DB capacity falls back to the config default.
    const dbCapacity = new Map(dbStations.map((s) => [s.id, s.capacity]));
    const stations = kitchenStations(cfg).map((s) => ({
      ...s,
      capacity: dbCapacity.get(s.id) ?? s.capacity,
    }));

    const stationOf = new Map(dishes.map((d) => [d.id, d.stationId]));
    const engine = new KitchenEngine(
      dishes.map((d) => ({
        id: d.id,
        name: d.name,
        stationId: d.stationId,
        prepSeconds: d.prepSeconds,
        canBatch: d.canBatch,
        maxBatch: d.maxBatch,
      })),
      stations,
      { ...engineTuningFromConfig(cfg), onCallout: () => {} },
    );

    for (const o of orders) {
      const restored: EngineOrder = {
        id: o.id,
        tableNumber: o.tableNumber,
        receivedAt: toSec(o.receivedAt),
        deadline: toSec(o.deadlineAt),
        items: o.items.map((it) => ({
          id: it.id,
          orderId: it.orderId,
          dishId: it.dishId,
          status: it.status as EngineItemStatus,
          plannedStart: it.plannedStart ? toSec(it.plannedStart) : null,
          actualStart: it.actualStart ? toSec(it.actualStart) : null,
          actualReady: it.actualReady ? toSec(it.actualReady) : null,
          batchId: null, // engine re-forms batches each replan (batchId is a DB FK)
          comment: it.comment ?? undefined,
        })),
      };
      engine.restoreOrder(restored);
    }

    engine.tick(now);

    // Persist the new plan (status transitions + planned starts); collect changes.
    const affected = new Set<string>();
    let passDirty = false;
    for (const o of engine.getOrders()) {
      const dbOrder = orders.find((x) => x.id === o.id);
      if (!dbOrder) continue;
      for (const it of o.items) {
        const dbItem = dbOrder.items.find((x) => x.id === it.id);
        if (!dbItem) continue;
        const planned = it.plannedStart != null ? toDate(it.plannedStart) : null;
        const plannedChanged =
          (dbItem.plannedStart?.getTime() ?? null) !== (planned?.getTime() ?? null);
        const statusChanged = it.status !== (dbItem.status as EngineItemStatus);
        if (!statusChanged && !plannedChanged) continue;

        await repo.setItemPlan(it.id, {
          ...(statusChanged ? { status: it.status as ItemStatus } : {}),
          plannedStart: planned,
        });
        const station = stationOf.get(it.dishId);
        if (station) affected.add(station);
        passDirty = true;

        if (statusChanged && it.status === 'CALLED') {
          await repo.appendEvent({
            orderItemId: it.id,
            type: 'CALLED',
            data: { mode: 'scheduled', plannedStart: it.plannedStart },
          });
        }
      }
    }

    for (const station of affected) {
      this.broadcaster.toStation(station, 'station:state', await stationState(station));
    }
    if (passDirty) this.broadcaster.toPass('pass:state', { orders: await passView() });
  }
}

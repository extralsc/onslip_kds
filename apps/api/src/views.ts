import type { ItemStatus, OrderStatus, Prisma } from '@prisma/client';
import * as repo from './db/repositories.js';

/** An order item joined with its dish + order — what a screen needs to render. */
export type ItemRecord = Prisma.OrderItemGetPayload<{ include: { dish: true; order: true } }>;

export interface ItemView {
  id: string;
  orderId: string;
  tableNumber: string;
  dishId: string;
  dishName: string;
  stationId: string;
  status: ItemStatus;
  /** Cook time in seconds — lets the station show a progress bar. */
  prepSeconds: number;
  comment: string | null;
  unmapped: boolean;
  /** How many times this item's order was sent back to the kitchen. */
  refiredCount: number;
  /** When the order came in — for the "came in HH:MM · Xm ago" stamp + arrival order. */
  receivedAt: string;
  actualStart: string | null;
  actualReady: string | null;
}

export function itemView(item: ItemRecord): ItemView {
  return {
    id: item.id,
    orderId: item.orderId,
    tableNumber: item.order.tableNumber,
    dishId: item.dishId,
    dishName: item.dish.name,
    stationId: item.stationId,
    status: item.status,
    prepSeconds: item.dish.prepSeconds,
    comment: item.comment,
    unmapped: item.unmapped,
    refiredCount: item.order.refiredCount,
    receivedAt: item.order.receivedAt.toISOString(),
    actualStart: item.actualStart?.toISOString() ?? null,
    actualReady: item.actualReady?.toISOString() ?? null,
  };
}

/** A held dish waiting for its scheduled start (the UPCOMING list). */
export interface UpcomingView {
  id: string;
  tableNumber: string;
  dishName: string;
  startAt: string | null;
  /** Why it's held — the dish/kitchen the table is syncing to. */
  reason: string | null;
  receivedAt: string;
}

/** What another kitchen is doing for a table (cross-kitchen status). */
export interface SiblingView {
  stationId: string;
  dishName: string;
  status: ItemStatus;
}

export interface StationStatePayload {
  stationId: string;
  items: ItemView[];
  upcoming: UpcomingView[];
  /** tableNumber → what the OTHER kitchens are running for this table. */
  siblings: Record<string, SiblingView[]>;
}

/** A station screen's full state: its items, held dishes, and cross-kitchen status. */
export async function stationState(stationId: string): Promise<StationStatePayload> {
  const items = (await repo.listStationItems(stationId)).map(itemView);
  const held = await repo.listStationUpcoming(stationId);
  const tables = [
    ...new Set([...items.map((i) => i.tableNumber), ...held.map((h) => h.order.tableNumber)]),
  ];

  const active = tables.length ? await repo.listActiveItemsByTables(tables) : [];
  const byTable = new Map<string, typeof active>();
  for (const it of active) {
    const arr = byTable.get(it.order.tableNumber) ?? [];
    arr.push(it);
    byTable.set(it.order.tableNumber, arr);
  }

  // What the OTHER kitchens are running for each table.
  const siblings: Record<string, SiblingView[]> = {};
  for (const t of tables) {
    siblings[t] = (byTable.get(t) ?? [])
      .filter((it) => it.stationId !== stationId)
      .map((it) => ({ stationId: it.stationId, dishName: it.dish.name, status: it.status }))
      // Stable order so the "other kitchens" chips don't reshuffle on updates.
      .sort((a, b) => a.stationId.localeCompare(b.stationId) || a.dishName.localeCompare(b.dishName));
  }

  // Held dishes with the reason (the table's slowest dish sets the meal time).
  const upcoming: UpcomingView[] = held.map((it) => {
    const sibs = byTable.get(it.order.tableNumber) ?? [];
    const driver = sibs
      .filter((s) => s.id !== it.id)
      .reduce<(typeof sibs)[number] | undefined>(
        (a, b) => (b.dish.prepSeconds > (a?.dish.prepSeconds ?? -1) ? b : a),
        undefined,
      );
    const reason = driver
      ? `waiting for ${driver.dish.name}${driver.stationId !== stationId ? ` · ${driver.stationId}` : ''}`
      : null;
    return {
      id: it.id,
      tableNumber: it.order.tableNumber,
      dishName: it.dish.name,
      startAt: it.plannedStart?.toISOString() ?? null,
      reason,
      receivedAt: it.order.receivedAt.toISOString(),
    };
  });

  return { stationId, items, upcoming, siblings };
}

export interface PassItemView {
  id: string;
  dishId: string;
  dishName: string;
  stationId: string;
  status: ItemStatus;
  unmapped: boolean;
  comment: string | null;
}

export interface PassOrderView {
  id: string;
  tableNumber: string;
  receivedAt: string;
  status: OrderStatus;
  refiredCount: number;
  /** When the whole table is expected to be ready (max dish finish), or null if already ready. */
  estimatedReadyAt: string | null;
  items: PassItemView[];
}

export interface HistoryItemView {
  id: string;
  dishName: string;
  stationId: string;
  status: ItemStatus;
  actualStart: string | null;
  actualReady: string | null;
}

export interface HistoryOrderView {
  id: string;
  tableNumber: string;
  status: OrderStatus;
  receivedAt: string;
  completedAt: string | null;
  refiredCount: number;
  items: HistoryItemView[];
}

/** Recent orders (all statuses) with their timeline — for the history view. */
export async function historyView(limit = 50): Promise<HistoryOrderView[]> {
  const orders = await repo.listRecentOrders(limit);
  return orders.map((o) => ({
    id: o.id,
    tableNumber: o.tableNumber,
    status: o.status,
    receivedAt: o.receivedAt.toISOString(),
    completedAt: o.completedAt?.toISOString() ?? null,
    refiredCount: o.refiredCount,
    items: o.items.map((it) => ({
      id: it.id,
      dishName: it.dish.name,
      stationId: it.stationId,
      status: it.status,
      actualStart: it.actualStart?.toISOString() ?? null,
      actualReady: it.actualReady?.toISOString() ?? null,
    })),
  }));
}

export interface StationSettingView {
  id: string;
  name: string;
  capacity: number | null;
  active: boolean;
  screen: string | null;
  outsideKitchenPlanning: boolean;
  dishCount: number;
}

export interface DishSettingView {
  id: string;
  name: string;
  stationId: string;
  productGroup: number | null;
  prepSeconds: number;
  canBatch: boolean;
  maxBatch: number;
  holdWarmSeconds: number;
  source: string;
}

export interface SettingsPayload {
  stations: StationSettingView[];
  dishes: DishSettingView[];
  config: { version: number; updatedAt: string } | null;
}

/** Everything on the settings page: stations, the dish catalog, config meta. */
export async function settingsView(): Promise<SettingsPayload> {
  const [stations, dishes, config] = await Promise.all([
    repo.listStations(),
    repo.listAllDishes(),
    repo.getActiveConfig(),
  ]);

  const dishCount = new Map<string, number>();
  for (const d of dishes) dishCount.set(d.stationId, (dishCount.get(d.stationId) ?? 0) + 1);

  return {
    stations: stations.map((s) => ({
      id: s.id,
      name: s.name,
      capacity: s.capacity,
      active: s.active,
      screen: s.screen,
      outsideKitchenPlanning: s.outsideKitchenPlanning,
      dishCount: dishCount.get(s.id) ?? 0,
    })),
    dishes: dishes
      .map((d) => ({
        id: d.id,
        name: d.name,
        stationId: d.stationId,
        productGroup: d.productGroup,
        prepSeconds: d.prepSeconds,
        canBatch: d.canBatch,
        maxBatch: d.maxBatch,
        holdWarmSeconds: d.holdWarmSeconds,
        source: d.source,
      }))
      .sort((a, b) => a.stationId.localeCompare(b.stationId) || a.name.localeCompare(b.name)),
    config: config ? { version: config.version, updatedAt: config.changedAt.toISOString() } : null,
  };
}

/** All active orders for the pass view, oldest first (longest wait on top). */
export async function passView(): Promise<PassOrderView[]> {
  const orders = await repo.listActiveOrders();
  const nowMs = Date.now();
  return orders.map((o) => {
    // Estimated ready = the latest dish finish across the table's unfinished items.
    // Conservative: an un-started dish can't finish before now + prep even if its
    // planned start is in the past (fired but the cook hasn't picked it up yet),
    // so we never read too optimistic on a backed-up station.
    let est = 0;
    for (const it of o.items) {
      if (it.status === 'READY' || it.status === 'SERVED') continue;
      const prepMs = it.dish.prepSeconds * 1000;
      const startBase =
        it.status === 'STARTED' && it.actualStart
          ? it.actualStart.getTime()
          : Math.max(it.plannedStart?.getTime() ?? nowMs, nowMs);
      est = Math.max(est, startBase + prepMs);
    }
    return {
      id: o.id,
      tableNumber: o.tableNumber,
      receivedAt: o.receivedAt.toISOString(),
      status: o.status,
      refiredCount: o.refiredCount,
      estimatedReadyAt: est > 0 ? new Date(est).toISOString() : null,
      items: o.items.map((it) => ({
        id: it.id,
        dishId: it.dishId,
        dishName: it.dish.name,
        stationId: it.stationId,
        status: it.status,
        unmapped: it.unmapped,
        comment: it.comment,
      })),
    };
  });
}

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
    actualStart: item.actualStart?.toISOString() ?? null,
    actualReady: item.actualReady?.toISOString() ?? null,
  };
}

export interface StationStatePayload {
  stationId: string;
  items: ItemView[];
  /** tableNumber → the OTHER stations this table still has active dishes on. */
  siblings: Record<string, string[]>;
}

/** A station screen's full state: its items + cross-kitchen awareness per table. */
export async function stationState(stationId: string): Promise<StationStatePayload> {
  const items = (await repo.listStationItems(stationId)).map(itemView);
  const tables = [...new Set(items.map((i) => i.tableNumber))];
  const siblings: Record<string, string[]> = {};
  if (tables.length) {
    const active = await repo.listActiveItemsByTables(tables);
    const byTable = new Map<string, Set<string>>();
    for (const it of active) {
      let set = byTable.get(it.order.tableNumber);
      if (!set) byTable.set(it.order.tableNumber, (set = new Set()));
      set.add(it.stationId);
    }
    for (const t of tables) {
      siblings[t] = [...(byTable.get(t) ?? [])].filter((s) => s !== stationId);
    }
  }
  return { stationId, items, siblings };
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
  items: PassItemView[];
}

/** All active orders for the pass view, oldest first (longest wait on top). */
export async function passView(): Promise<PassOrderView[]> {
  const orders = await repo.listActiveOrders();
  return orders.map((o) => ({
    id: o.id,
    tableNumber: o.tableNumber,
    receivedAt: o.receivedAt.toISOString(),
    status: o.status,
    items: o.items.map((it) => ({
      id: it.id,
      dishId: it.dishId,
      dishName: it.dish.name,
      stationId: it.stationId,
      status: it.status,
      unmapped: it.unmapped,
      comment: it.comment,
    })),
  }));
}

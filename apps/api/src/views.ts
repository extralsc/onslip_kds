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

/** Current items on a station screen (called or in progress). */
export async function stationView(stationId: string): Promise<ItemView[]> {
  return (await repo.listStationItems(stationId)).map(itemView);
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

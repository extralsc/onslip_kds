import type { ItemStatus, Prisma } from '@prisma/client';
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

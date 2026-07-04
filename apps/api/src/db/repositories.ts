import type { DishSource, ItemStatus, OrderStatus, Prisma } from '@prisma/client';
import { prisma } from './client.js';

// ============================================================
//  Config (versioned; never mutated in place)
// ============================================================

export function getActiveConfig() {
  return prisma.config.findFirst({ orderBy: { version: 'desc' } });
}

/** Append a new config version (version = latest + 1). */
export async function insertConfigVersion(json: Prisma.InputJsonValue, changedBy?: string) {
  const latest = await prisma.config.findFirst({ orderBy: { version: 'desc' } });
  const version = (latest?.version ?? 0) + 1;
  return prisma.config.create({ data: { version, json, changedBy } });
}

// ============================================================
//  Catalog (stations + dishes; grow as products appear)
// ============================================================

export interface StationInput {
  id: string;
  name: string;
  capacity?: number | null;
  screen?: string | null;
  outsideKitchenPlanning?: boolean;
  active?: boolean;
}

export function upsertStation(s: StationInput) {
  const data = {
    name: s.name,
    capacity: s.capacity ?? null,
    screen: s.screen ?? null,
    outsideKitchenPlanning: s.outsideKitchenPlanning ?? false,
    active: s.active ?? true,
  };
  return prisma.station.upsert({ where: { id: s.id }, create: { id: s.id, ...data }, update: data });
}

export interface DishInput {
  id: string;
  name: string;
  productGroup?: number | null;
  stationId: string;
  prepSeconds: number;
  canBatch?: boolean;
  maxBatch?: number;
  holdWarmSeconds?: number;
  source?: DishSource;
}

export function upsertDish(d: DishInput) {
  const data = {
    name: d.name,
    productGroup: d.productGroup ?? null,
    stationId: d.stationId,
    prepSeconds: d.prepSeconds,
    canBatch: d.canBatch ?? false,
    maxBatch: d.maxBatch ?? 1,
    holdWarmSeconds: d.holdWarmSeconds ?? 0,
    source: d.source ?? 'category',
  };
  return prisma.dish.upsert({ where: { id: d.id }, create: { id: d.id, ...data }, update: data });
}

// ============================================================
//  Orders + items
// ============================================================

export interface CreateOrderItemInput {
  id: string;
  dishId: string;
  stationId: string;
  comment?: string | null;
  unmapped?: boolean;
}

export interface CreateOrderInput {
  id: string;
  tableNumber: string;
  receivedAt: Date;
  deadlineAt: Date;
  serveEarliestAt?: Date | null;
  priority?: number;
  items: CreateOrderItemInput[];
}

/** Persist a new order with its items in one transaction. */
export function createOrder(input: CreateOrderInput) {
  return prisma.order.create({
    data: {
      id: input.id,
      tableNumber: input.tableNumber,
      receivedAt: input.receivedAt,
      deadlineAt: input.deadlineAt,
      serveEarliestAt: input.serveEarliestAt ?? null,
      priority: input.priority ?? 0,
      items: {
        create: input.items.map((it) => ({
          id: it.id,
          dishId: it.dishId,
          stationId: it.stationId,
          comment: it.comment ?? null,
          unmapped: it.unmapped ?? false,
        })),
      },
    },
    include: { items: true },
  });
}

export async function orderExists(id: string): Promise<boolean> {
  return (await prisma.order.count({ where: { id } })) > 0;
}

/** Orders still on the pass — ACTIVE or COMPLETE (awaiting the Served press). */
export function listActiveOrders() {
  return prisma.order.findMany({
    where: { status: { in: ['ACTIVE', 'COMPLETE'] } },
    include: { items: { include: { dish: true } } },
    orderBy: { receivedAt: 'asc' },
  });
}

/** Orders for a table still on the pass (for the Served action). */
export function listOrdersByTable(tableNumber: string) {
  return prisma.order.findMany({
    where: { tableNumber, status: { in: ['ACTIVE', 'COMPLETE'] } },
    include: { items: true },
  });
}

export function setOrderStatus(id: string, status: OrderStatus, completedAt?: Date) {
  return prisma.order.update({
    where: { id },
    data: { status, ...(completedAt ? { completedAt } : {}) },
  });
}

export function markOrderItemsServed(orderId: string) {
  return prisma.orderItem.updateMany({ where: { orderId }, data: { status: 'SERVED' } });
}

export function getOrder(id: string) {
  return prisma.order.findUnique({
    where: { id },
    include: { items: { include: { dish: true } } },
  });
}

export function setOrderCompleted(id: string, completedAt: Date) {
  return prisma.order.update({ where: { id }, data: { status: 'COMPLETE', completedAt } });
}

/** Recent orders across all statuses (for the history view), newest first. */
export function listRecentOrders(limit = 40) {
  return prisma.order.findMany({
    orderBy: { createdAt: 'desc' },
    take: limit,
    include: { items: { include: { dish: true } } },
  });
}

/** Undo a serve: revert served items to READY and the order to COMPLETE. */
export async function reopenOrder(id: string) {
  await prisma.orderItem.updateMany({
    where: { orderId: id, status: 'SERVED' },
    data: { status: 'READY' },
  });
  return prisma.order.update({ where: { id }, data: { status: 'COMPLETE' } });
}

/**
 * Send an order back to the kitchen to be re-cooked: reset all items to WAITING
 * (clearing cook stamps) and reactivate the order, so the scheduler re-plans it
 * and it reappears on the station KDS.
 */
export async function refireOrder(id: string, maxWaitSeconds = 20 * 60) {
  const now = new Date();
  await prisma.orderItem.updateMany({
    where: { orderId: id },
    data: { status: 'WAITING', actualStart: null, actualReady: null, plannedStart: null, batchId: null },
  });
  return prisma.order.update({
    where: { id },
    data: {
      status: 'ACTIVE',
      completedAt: null,
      receivedAt: now,
      deadlineAt: new Date(now.getTime() + maxWaitSeconds * 1000),
      refiredCount: { increment: 1 },
    },
  });
}

/** The event-log timeline for one order's items (chronological). */
export function listOrderEvents(orderId: string) {
  return prisma.eventLog.findMany({
    where: { orderItem: { orderId } },
    orderBy: { at: 'asc' },
  });
}

export function getItem(id: string) {
  return prisma.orderItem.findUnique({ where: { id }, include: { dish: true, order: true } });
}

export interface ItemStatusPatch {
  actualStart?: Date;
  actualReady?: Date;
  plannedStart?: Date | null;
  batchId?: string | null;
}

export function setItemStatus(id: string, status: ItemStatus, patch: ItemStatusPatch = {}) {
  return prisma.orderItem.update({ where: { id }, data: { status, ...patch } });
}

/** Undo a done check: item READY → STARTED, clearing the ready stamp. */
export function unreadyItem(id: string) {
  return prisma.orderItem.update({
    where: { id },
    data: { status: 'STARTED', actualReady: null },
  });
}

/** Items currently on a station screen (called or in progress). */
export function listStationItems(stationId: string) {
  return prisma.orderItem.findMany({
    where: { stationId, status: { in: ['CALLED', 'STARTED'] } },
    include: { dish: true, order: true },
    orderBy: { order: { receivedAt: 'asc' } },
  });
}

/** Active (not-yet-served) items for a set of tables — for cross-kitchen view. */
export function listActiveItemsByTables(tableNumbers: string[]) {
  return prisma.orderItem.findMany({
    where: {
      order: { tableNumber: { in: tableNumbers } },
      status: { in: ['WAITING', 'CALLED', 'STARTED', 'READY'] },
    },
    include: { order: true, dish: true },
  });
}

/** Held items on a station (WAITING with a future planned start) — the UPCOMING list. */
export function listStationUpcoming(stationId: string) {
  return prisma.orderItem.findMany({
    where: { stationId, status: 'WAITING' },
    include: { dish: true, order: true },
    orderBy: { plannedStart: 'asc' },
  });
}

/** Active orders (with items + dishes) for the scheduler to (re)plan. */
export function listSchedulableOrders() {
  return prisma.order.findMany({
    where: { status: 'ACTIVE' },
    include: { items: { include: { dish: true } } },
    orderBy: { receivedAt: 'asc' },
  });
}

/** The full dish catalog (the engine's dishes). */
export function listAllDishes() {
  return prisma.dish.findMany();
}

/** All stations (for the settings page). */
export function listStations() {
  return prisma.station.findMany({ orderBy: { id: 'asc' } });
}

export function updateStationSettings(
  id: string,
  data: { name?: string; capacity?: number | null; active?: boolean },
) {
  return prisma.station.update({ where: { id }, data });
}

export function updateDishSettings(
  id: string,
  data: {
    prepSeconds?: number;
    canBatch?: boolean;
    maxBatch?: number;
    holdWarmSeconds?: number;
    stationId?: string;
  },
) {
  return prisma.dish.update({ where: { id }, data });
}

/** Persist a scheduler decision on an item (status transition + planned start). */
export function setItemPlan(id: string, data: { status?: ItemStatus; plannedStart?: Date | null }) {
  return prisma.orderItem.update({ where: { id }, data });
}

// ============================================================
//  Event log (append-only audit trail)
// ============================================================

export interface AppendEventInput {
  orderItemId?: string | null;
  type: string;
  at?: Date;
  data?: Prisma.InputJsonValue;
}

export function appendEvent(input: AppendEventInput) {
  return prisma.eventLog.create({
    data: {
      orderItemId: input.orderItemId ?? null,
      type: input.type,
      ...(input.at ? { at: input.at } : {}),
      ...(input.data !== undefined ? { data: input.data } : {}),
    },
  });
}

export function listEvents(orderItemId: string) {
  return prisma.eventLog.findMany({ where: { orderItemId }, orderBy: { at: 'asc' } });
}

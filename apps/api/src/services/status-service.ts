import type { Broadcaster } from '../realtime/broadcaster.js';
import * as repo from '../db/repositories.js';
import { itemView, passView, stationView, type ItemView } from '../views.js';
import { HttpError } from '../lib/errors.js';

/**
 * Handles the item state machine transitions (Start / Ready / Served), each of
 * which persists, appends to the event log, and broadcasts fresh state to the
 * affected station + the pass. Marking the last item READY completes the table.
 */
export class StatusService {
  constructor(private readonly broadcaster: Broadcaster) {}

  async startItem(itemId: string): Promise<ItemView> {
    const item = await this.requireItem(itemId);
    await repo.setItemStatus(itemId, 'STARTED', { actualStart: new Date() });
    await repo.appendEvent({ orderItemId: itemId, type: 'STARTED' });
    return this.afterItemChange(item.stationId, item.orderId, itemId, 'STARTED');
  }

  async readyItem(itemId: string): Promise<ItemView> {
    const item = await this.requireItem(itemId);
    await repo.setItemStatus(itemId, 'READY', { actualReady: new Date() });
    await repo.appendEvent({ orderItemId: itemId, type: 'READY' });
    const view = await this.afterItemChange(item.stationId, item.orderId, itemId, 'READY');
    await this.maybeCompleteTable(item.orderId);
    return view;
  }

  /** Expo hands out a whole table: mark its orders + items SERVED. */
  async serveTable(tableNumber: string): Promise<{ served: number; orders: number }> {
    const orders = await repo.listOrdersByTable(tableNumber);
    let served = 0;
    const stationIds = new Set<string>();
    for (const order of orders) {
      await repo.markOrderItemsServed(order.id);
      await repo.setOrderStatus(order.id, 'SERVED');
      await repo.appendEvent({ type: 'TABLE_SERVED', data: { orderId: order.id, table: tableNumber } });
      served += order.items.length;
      for (const it of order.items) stationIds.add(it.stationId);
    }
    if (orders.length) {
      this.broadcaster.toPass('table:served', { tableNumber });
      for (const stationId of stationIds) await this.refreshStation(stationId);
      await this.refreshPass();
    }
    return { served, orders: orders.length };
  }

  private async requireItem(itemId: string) {
    const item = await repo.getItem(itemId);
    if (!item) throw new HttpError(404, 'item_not_found', `item ${itemId} not found`);
    return item;
  }

  private async afterItemChange(
    stationId: string,
    orderId: string,
    itemId: string,
    status: string,
  ): Promise<ItemView> {
    await this.refreshStation(stationId);
    this.broadcaster.toStation(stationId, 'item:status', { id: itemId, status });
    this.broadcaster.toPass('item:status', { id: itemId, orderId, status });
    await this.refreshPass();
    const updated = await repo.getItem(itemId);
    return itemView(updated!);
  }

  private async maybeCompleteTable(orderId: string): Promise<void> {
    const order = await repo.getOrder(orderId);
    if (!order) return;
    if (order.items.every((i) => i.status === 'READY' || i.status === 'SERVED')) {
      await repo.setOrderStatus(order.id, 'COMPLETE', new Date());
      await repo.appendEvent({ type: 'TABLE_COMPLETE', data: { orderId: order.id, table: order.tableNumber } });
      this.broadcaster.toPass('table:complete', { orderId: order.id, tableNumber: order.tableNumber });
      await this.refreshPass();
    }
  }

  private async refreshStation(stationId: string): Promise<void> {
    this.broadcaster.toStation(stationId, 'station:state', {
      stationId,
      items: await stationView(stationId),
    });
  }

  private async refreshPass(): Promise<void> {
    this.broadcaster.toPass('pass:state', { orders: await passView() });
  }
}

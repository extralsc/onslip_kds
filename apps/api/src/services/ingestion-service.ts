import { orderToKitchenTicket, ticketToNewOrder } from '@kds/core';
import type { KitchenTicket, OnslipOrder } from '@kds/core';
import type { ConfigService } from '../config/config-service.js';
import type { Broadcaster } from '../realtime/broadcaster.js';
import * as repo from '../db/repositories.js';
import { stationView } from '../views.js';

export type IngestResult =
  | { status: 'ingested'; orderId: string; itemCount: number; unmapped: string[] }
  | { status: 'duplicate'; orderId: string }
  | { status: 'skipped'; reason: string };

/**
 * Ingest an Onslip order into the KDS (Step-1 "dumb" mode): normalize via the
 * core adapter, persist (never drop, dedupe on order id, carry the unmapped
 * flag), route each item to its station, and announce it to the station screen
 * IMMEDIATELY (no backward planning yet — that arrives in Step 2). Every
 * transition is written to the append-only event log.
 */
export class IngestionService {
  constructor(
    private readonly config: ConfigService,
    private readonly broadcaster: Broadcaster,
  ) {}

  ingestOnslipOrder(order: OnslipOrder): Promise<IngestResult> {
    return this.ingestTicket(orderToKitchenTicket(order));
  }

  async ingestTicket(ticket: KitchenTicket): Promise<IngestResult> {
    const config = this.config.get();
    const nowSeconds = Math.floor(Date.now() / 1000);
    const { order, dishes, unmappedProducts } = ticketToNewOrder(config, ticket, { nowSeconds });

    if (!order) return { status: 'skipped', reason: 'no-kitchen-items' };
    // Idempotent: a re-delivered order (or a missed dedupe) never creates twice.
    if (await repo.orderExists(order.id)) return { status: 'duplicate', orderId: order.id };

    const dishById = new Map(dishes.map((d) => [d.dishId, d]));

    // Upsert the catalog (products appear dynamically).
    for (const d of dishes) {
      await repo.upsertDish({
        id: d.dishId,
        name: d.name,
        stationId: d.stationId,
        prepSeconds: d.prepSeconds,
        canBatch: d.canBatch,
        maxBatch: d.maxBatch,
        holdWarmSeconds: d.holdWarmSeconds,
        source: d.source,
      });
    }

    const maxWaitSeconds = config.rules.maxWaitMinutes * 60;
    await repo.createOrder({
      id: order.id,
      tableNumber: order.tableNumber,
      receivedAt: new Date(order.receivedAt * 1000),
      deadlineAt: new Date((order.receivedAt + maxWaitSeconds) * 1000),
      items: order.items.map((it) => {
        const resolved = dishById.get(it.dishId)!;
        return {
          id: it.id,
          dishId: it.dishId,
          stationId: resolved.stationId,
          comment: it.comment ?? null,
          unmapped: resolved.unmapped,
        };
      }),
    });

    // Step-1 dumb mode: announce every item to its station immediately.
    const stationIds = new Set<string>();
    for (const it of order.items) {
      stationIds.add(dishById.get(it.dishId)!.stationId);
      await repo.setItemStatus(it.id, 'CALLED');
      await repo.appendEvent({ orderItemId: it.id, type: 'CALLED', data: { mode: 'dumb-immediate' } });
    }
    await repo.appendEvent({
      type: 'ORDER_INGESTED',
      data: { orderId: order.id, table: order.tableNumber, unmapped: unmappedProducts },
    });

    // Broadcast the fresh state to each affected station + the pass.
    for (const stationId of stationIds) {
      this.broadcaster.toStation(stationId, 'station:state', {
        stationId,
        items: await stationView(stationId),
      });
    }
    this.broadcaster.toPass('pass:order', {
      orderId: order.id,
      tableNumber: order.tableNumber,
      itemCount: order.items.length,
      unmapped: unmappedProducts,
    });

    return {
      status: 'ingested',
      orderId: order.id,
      itemCount: order.items.length,
      unmapped: unmappedProducts,
    };
  }
}

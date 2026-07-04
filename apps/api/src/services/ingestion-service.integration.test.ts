import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { orderToKitchenTicket } from '@kds/core';
import { prisma } from '../db/client.js';
import * as repo from '../db/repositories.js';
import { ConfigService } from '../config/config-service.js';
import { IngestionService } from './ingestion-service.js';
import { RecordingBroadcaster } from '../realtime/broadcaster.js';

const ticket = (
  id: number,
  table: string,
  created: string,
  items: { name: string; group?: number; qty?: number }[],
) =>
  orderToKitchenTicket({
    id,
    name: table,
    created,
    items: items.map((i) => ({ 'product-name': i.name, 'product-group': i.group, quantity: i.qty ?? 1 })),
  });

describe('IngestionService (integration)', () => {
  const broadcaster = new RecordingBroadcaster();
  let svc: IngestionService;

  beforeAll(async () => {
    await prisma.eventLog.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.dish.deleteMany();
    await prisma.station.deleteMany();
    await prisma.config.deleteMany();
    const config = new ConfigService();
    await config.load();
    svc = new IngestionService(config, broadcaster);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('ingests a ticket: persists items as CALLED, drops the bar, broadcasts', async () => {
    const res = await svc.ingestTicket(
      ticket(500, '12', '2026-07-03T18:00:00Z', [
        { name: 'Margarita', group: 11, qty: 2 },
        { name: 'Stor stark', group: 15 }, // bar -> dropped
      ]),
    );
    expect(res).toMatchObject({ status: 'ingested', orderId: 'onslip:500', itemCount: 2 });

    const order = await repo.getOrder('onslip:500');
    expect(order?.items).toHaveLength(2); // 2 pizzas, no beer
    expect(order?.items.every((i) => i.status === 'CALLED')).toBe(true);
    expect(order?.items.every((i) => i.stationId === 'stoneoven')).toBe(true);

    // Broadcast the stone oven's fresh state + a pass event.
    const stone = broadcaster.station.filter((s) => s.stationId === 'stoneoven');
    expect(stone.length).toBeGreaterThanOrEqual(1);
    expect(broadcaster.pass.length).toBeGreaterThanOrEqual(1);
  });

  it('is idempotent — re-ingesting the same order is a duplicate', async () => {
    const res = await svc.ingestTicket(
      ticket(500, '12', '2026-07-03T18:00:00Z', [{ name: 'Margarita', group: 11 }]),
    );
    expect(res.status).toBe('duplicate');
  });

  it('flags an unmapped product but still routes it (fail-safe)', async () => {
    const res = await svc.ingestTicket(
      ticket(501, '3', '2026-07-03T18:05:00Z', [{ name: 'Mystery plate', group: 4242 }]),
    );
    expect(res).toMatchObject({ status: 'ingested' });
    if (res.status === 'ingested') expect(res.unmapped).toContain('Mystery plate');

    const order = await repo.getOrder('onslip:501');
    expect(order?.items[0]?.unmapped).toBe(true);
    expect(order?.items[0]?.stationId).toBe('grill'); // fallback station
  });

  it('skips a drinks-only ticket (nothing for the kitchen)', async () => {
    const res = await svc.ingestTicket(
      ticket(502, '9', '2026-07-03T18:10:00Z', [{ name: 'Stor stark', group: 15, qty: 2 }]),
    );
    expect(res.status).toBe('skipped');
  });
});

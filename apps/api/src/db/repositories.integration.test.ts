import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from './client.js';
import * as repo from './repositories.js';

/**
 * Integration test against a real Postgres (run `pnpm db:up` first, then
 * `pnpm --filter @kds/api test:integration`). Excluded from the default unit run.
 */
describe('db repositories (integration)', () => {
  beforeAll(async () => {
    // Clean slate, respecting FK order.
    await prisma.eventLog.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.batch.deleteMany();
    await prisma.dish.deleteMany();
    await prisma.station.deleteMany();
    await prisma.config.deleteMany();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('appends config versions and reads the latest as active', async () => {
    await repo.insertConfigVersion({ restaurant: 'A' });
    const v2 = await repo.insertConfigVersion({ restaurant: 'B' }, 'chef');
    expect(v2.version).toBe(2);
    const active = await repo.getActiveConfig();
    expect(active?.version).toBe(2);
    expect(active?.changedBy).toBe('chef');
  });

  it('upserts catalog, creates an order, appends events, updates status', async () => {
    await repo.upsertStation({ id: 'grill', name: 'Grill', capacity: 5 });
    await repo.upsertDish({
      id: 'burger',
      name: 'Burger',
      stationId: 'grill',
      prepSeconds: 420,
      canBatch: true,
      maxBatch: 6,
      source: 'category',
    });

    const now = new Date();
    const order = await repo.createOrder({
      id: 'onslip:1',
      tableNumber: '12',
      receivedAt: now,
      deadlineAt: new Date(now.getTime() + 1_200_000),
      items: [{ id: 'onslip:1:1', dishId: 'burger', stationId: 'grill' }],
    });
    expect(order.items).toHaveLength(1);
    expect(await repo.orderExists('onslip:1')).toBe(true);

    await repo.appendEvent({ orderItemId: 'onslip:1:1', type: 'CALLED', data: { via: 'test' } });
    await repo.setItemStatus('onslip:1:1', 'STARTED', { actualStart: now });

    const item = await repo.getItem('onslip:1:1');
    expect(item?.status).toBe('STARTED');
    expect(item?.dish.name).toBe('Burger');

    const onStation = await repo.listStationItems('grill');
    expect(onStation.map((i) => i.id)).toContain('onslip:1:1');

    const active = await repo.listActiveOrders();
    expect(active.map((o) => o.id)).toContain('onslip:1');

    const events = await repo.listEvents('onslip:1:1');
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0]!.type).toBe('CALLED');
  });

  it('marks an order complete', async () => {
    const done = await repo.setOrderCompleted('onslip:1', new Date());
    expect(done.status).toBe('COMPLETE');
    expect(done.completedAt).not.toBeNull();
  });
});

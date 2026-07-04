import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../db/client.js';
import { loadEnv } from '../env.js';
import { buildServer } from '../server.js';
import { registerApiRoutes } from './routes.js';
import { ConfigService } from '../config/config-service.js';
import { IngestionService } from '../services/ingestion-service.js';
import { StatusService } from '../services/status-service.js';
import { SchedulerService } from '../services/scheduler-service.js';
import { RecordingBroadcaster } from '../realtime/broadcaster.js';

describe('http routes (integration)', () => {
  let app: FastifyInstance;
  const broadcaster = new RecordingBroadcaster();

  beforeAll(async () => {
    await prisma.eventLog.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.dish.deleteMany();
    await prisma.station.deleteMany();
    await prisma.config.deleteMany();

    const config = new ConfigService();
    await config.load();
    const ingestion = new IngestionService(config, broadcaster);
    const status = new StatusService(broadcaster);
    const scheduler = new SchedulerService(config, broadcaster);

    app = buildServer(loadEnv({ NODE_ENV: 'test' } as NodeJS.ProcessEnv));
    registerApiRoutes(app, { ingestion, status, scheduler });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('POST /orders ingests an order', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/orders',
      payload: {
        id: 800,
        name: '12',
        created: '2026-07-03T18:00:00Z',
        items: [{ 'product-name': 'Margarita', 'product-group': 11, quantity: 2 }],
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ingested', itemCount: 2 });
  });

  it('POST /orders rejects a malformed body with 400', async () => {
    const res = await app.inject({ method: 'POST', url: '/orders', payload: { items: 'nope' } });
    expect(res.statusCode).toBe(400);
  });

  it('GET /stations/:id/state returns the called items', async () => {
    const res = await app.inject({ url: '/stations/stoneoven/state' });
    expect(res.statusCode).toBe(200);
    expect(res.json().items).toHaveLength(2);
    expect(res.json().items.every((i: { status: string }) => i.status === 'CALLED')).toBe(true);
  });

  it('start + ready both items completes the table', async () => {
    const order = await prisma.order.findUniqueOrThrow({
      where: { id: 'onslip:800' },
      include: { items: true },
    });
    const [a, b] = order.items;

    const startRes = await app.inject({ method: 'POST', url: `/items/${a!.id}/start` });
    expect(startRes.statusCode).toBe(200);
    expect(startRes.json().status).toBe('STARTED');

    await app.inject({ method: 'POST', url: `/items/${a!.id}/ready` });
    await app.inject({ method: 'POST', url: `/items/${b!.id}/start` });
    await app.inject({ method: 'POST', url: `/items/${b!.id}/ready` });

    const done = await prisma.order.findUniqueOrThrow({ where: { id: 'onslip:800' } });
    expect(done.status).toBe('COMPLETE');
    expect(broadcaster.pass.some((e) => e.event === 'table:complete')).toBe(true);
  });

  it('POST /items/:id/start 404s for an unknown item', async () => {
    const res = await app.inject({ method: 'POST', url: '/items/does-not-exist/start' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe('item_not_found');
  });

  it('GET /pass/state lists the complete order awaiting Served', async () => {
    const res = await app.inject({ url: '/pass/state' });
    expect(res.json().orders.map((o: { id: string }) => o.id)).toContain('onslip:800');
  });

  it('POST /tables/:table/served serves the table', async () => {
    const res = await app.inject({ method: 'POST', url: '/tables/12/served' });
    expect(res.statusCode).toBe(200);
    expect(res.json().served).toBe(2);

    const served = await prisma.order.findUniqueOrThrow({ where: { id: 'onslip:800' } });
    expect(served.status).toBe('SERVED');
    // Off the pass now.
    const pass = await app.inject({ url: '/pass/state' });
    expect(pass.json().orders.map((o: { id: string }) => o.id)).not.toContain('onslip:800');
  });
});

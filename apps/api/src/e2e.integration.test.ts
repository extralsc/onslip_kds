import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { io as ioClient, type Socket } from 'socket.io-client';
import { prisma } from './db/client.js';
import { loadEnv } from './env.js';
import { buildServer } from './server.js';
import { attachRealtime, type SocketBroadcaster } from './realtime/socket.js';
import { registerApiRoutes } from './http/routes.js';
import { ConfigService } from './config/config-service.js';
import { IngestionService } from './services/ingestion-service.js';
import { StatusService } from './services/status-service.js';
import { SchedulerService } from './services/scheduler-service.js';

/**
 * End-to-end smoke: one order driven through the entire dumb-KDS loop over the
 * real HTTP API + live WebSocket — ingest → station CALLED → Start → Ready →
 * table complete → Served → off the pass.
 */
function once<T>(socket: Socket, event: string): Promise<T> {
  return new Promise((resolve) => socket.once(event, resolve));
}

const pizzaOrder = {
  id: 900,
  name: '12',
  created: '2026-07-03T18:00:00Z',
  items: [{ 'product-name': 'Margarita', 'product-group': 11, quantity: 1 }],
};

describe('end-to-end (HTTP + WebSocket)', () => {
  const env = loadEnv({ NODE_ENV: 'test' } as NodeJS.ProcessEnv);
  const clients: Socket[] = [];
  let app: FastifyInstance;
  let broadcaster: SocketBroadcaster;
  let stationClient: Socket;
  let passClient: Socket;

  beforeAll(async () => {
    await prisma.eventLog.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.dish.deleteMany();
    await prisma.station.deleteMany();
    await prisma.config.deleteMany();

    const config = new ConfigService();
    await config.load();

    app = buildServer(env);
    broadcaster = attachRealtime(app, env);
    const ingestion = new IngestionService(config, broadcaster);
    const status = new StatusService(broadcaster);
    const scheduler = new SchedulerService(config, broadcaster);
    registerApiRoutes(app, { ingestion, status, scheduler });

    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    // Connect a station + pass screen and drain their initial snapshots.
    const connect = (query: Record<string, string>, snapshot: string): Promise<Socket> => {
      const s = ioClient(baseUrl, { query, transports: ['websocket'], forceNew: true });
      clients.push(s);
      return new Promise((resolve) => s.on(snapshot, () => resolve(s)));
    };
    stationClient = await connect({ station: 'stoneoven' }, 'station:state');
    passClient = await connect({ role: 'pass' }, 'pass:state');
  });

  afterAll(async () => {
    for (const c of clients) c.close();
    await broadcaster.close();
    await app.close();
    await prisma.$disconnect();
  });

  it('drives an order through the full loop', async () => {
    // 1) Ingest via HTTP → the station screen is pushed the CALLED item.
    const called = once<{ items: { id: string; status: string }[] }>(stationClient, 'station:state');
    const ingest = await app.inject({ method: 'POST', url: '/orders', payload: pizzaOrder });
    expect(ingest.json()).toMatchObject({ status: 'ingested', itemCount: 1 });
    const s1 = await called;
    expect(s1.items).toHaveLength(1);
    expect(s1.items[0]!.status).toBe('CALLED');
    const itemId = s1.items[0]!.id;

    // 2) Start → station shows it IN PROGRESS.
    const started = once<{ items: { status: string }[] }>(stationClient, 'station:state');
    const startRes = await app.inject({ method: 'POST', url: `/items/${itemId}/start` });
    expect(startRes.json().status).toBe('STARTED');
    expect((await started).items[0]!.status).toBe('STARTED');

    // 3) Ready → the table completes (pass is told) and the item leaves the station.
    const complete = once<{ tableNumber: string }>(passClient, 'table:complete');
    const stationCleared = once<{ items: unknown[] }>(stationClient, 'station:state');
    await app.inject({ method: 'POST', url: `/items/${itemId}/ready` });
    expect((await complete).tableNumber).toBe('12');
    expect((await stationCleared).items).toHaveLength(0);

    // 4) Served → the table drops off the pass (assert via the authoritative
    // HTTP state to avoid racing the leftover Ready-step pass:state broadcast).
    const servedRes = await app.inject({ method: 'POST', url: '/tables/12/served' });
    expect(servedRes.json().served).toBe(1);
    const passState = await app.inject({ url: '/pass/state' });
    expect(
      (passState.json().orders as { tableNumber: string }[]).find((o) => o.tableNumber === '12'),
    ).toBeUndefined();

    // Final DB truth.
    const order = await prisma.order.findUniqueOrThrow({ where: { id: 'onslip:900' } });
    expect(order.status).toBe('SERVED');
  }, 20000);
});

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'node:net';
import { io as ioClient, type Socket } from 'socket.io-client';
import { orderToKitchenTicket } from '@kds/core';
import { prisma } from '../db/client.js';
import { loadEnv } from '../env.js';
import { buildServer } from '../server.js';
import { ConfigService } from '../config/config-service.js';
import { IngestionService } from '../services/ingestion-service.js';
import { SchedulerService } from '../services/scheduler-service.js';
import { attachRealtime, type SocketBroadcaster } from './socket.js';

const pizza = (id: number, table: string) =>
  orderToKitchenTicket({
    id,
    name: table,
    created: '2026-07-03T18:00:00Z',
    items: [{ 'product-name': 'Margarita', 'product-group': 11, quantity: 1 }],
  });

function once<T>(socket: Socket, event: string): Promise<T> {
  return new Promise((resolve) => socket.once(event, resolve));
}

describe('realtime (socket.io) integration', () => {
  const clients: Socket[] = [];
  let app: ReturnType<typeof buildServer>;
  let broadcaster: SocketBroadcaster;
  let ingestion: IngestionService;
  let scheduler: SchedulerService;
  let baseUrl: string;

  beforeAll(async () => {
    await prisma.eventLog.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.dish.deleteMany();
    await prisma.station.deleteMany();
    await prisma.config.deleteMany();

    const config = new ConfigService();
    await config.load();

    app = buildServer(loadEnv({ NODE_ENV: 'test' } as NodeJS.ProcessEnv));
    broadcaster = attachRealtime(app, loadEnv({ NODE_ENV: 'test' } as NodeJS.ProcessEnv));
    ingestion = new IngestionService(config, broadcaster);
    scheduler = new SchedulerService(config, broadcaster);

    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    for (const c of clients) c.close();
    await broadcaster.close();
    await app.close();
    await prisma.$disconnect();
  });

  function connect(query: Record<string, string>): Promise<Socket> {
    const socket = ioClient(baseUrl, { query, transports: ['websocket'], forceNew: true });
    clients.push(socket);
    return new Promise((resolve) => socket.on('connect', () => resolve(socket)));
  }

  it('sends a station snapshot on connect and pushes updates on ingest', async () => {
    // Ingest persists WAITING; the scheduler fires the (single, driver) pizza.
    await ingestion.ingestTicket(pizza(700, '12'));
    await scheduler.replan();

    const screen = await connect({ station: 'stoneoven' });
    const snapshot = await once<{ stationId: string; items: unknown[] }>(screen, 'station:state');
    expect(snapshot.stationId).toBe('stoneoven');
    expect(snapshot.items.length).toBe(1);

    const update = once<{ items: unknown[] }>(screen, 'station:state');
    await ingestion.ingestTicket(pizza(701, '13'));
    await scheduler.replan();
    expect((await update).items.length).toBe(2);
  }, 15000);

  it('sends a pass snapshot on connect', async () => {
    const pass = await connect({ role: 'pass' });
    const snapshot = await once<{ orders: unknown[] }>(pass, 'pass:state');
    expect(snapshot.orders.length).toBeGreaterThanOrEqual(2);
  }, 15000);
});

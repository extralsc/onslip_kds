import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../db/client.js';
import { ConfigService } from '../config/config-service.js';
import { IngestionService } from './ingestion-service.js';
import { NullBroadcaster } from '../realtime/broadcaster.js';
import { FixtureOrderSource, defaultFixtureDataDir } from './order-source.js';
import { Poller } from './poller.js';

/**
 * End-to-end fixture pipeline against the REAL Friday journal:
 * data/ -> parse -> resolve (config) -> persist -> announce. Proves the whole
 * dumb-KDS ingest path and that it is idempotent.
 */
describe('Poller (fixture pipeline, integration)', () => {
  let poller: Poller;

  beforeAll(async () => {
    await prisma.eventLog.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.dish.deleteMany();
    await prisma.station.deleteMany();
    await prisma.config.deleteMany();

    const config = new ConfigService();
    await config.load();
    const ingestion = new IngestionService(config, new NullBroadcaster());
    poller = new Poller(new FixtureOrderSource(defaultFixtureDataDir()), ingestion, 60_000);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('ingests the real journal on the first tick and dedupes on the second', async () => {
    const first = await poller.tick();
    expect(first.ingested).toBeGreaterThan(40); // ~59 kitchen tickets in the data
    expect(await prisma.order.count()).toBe(first.ingested);

    // Every persisted item was announced (CALLED) in dumb mode.
    const called = await prisma.orderItem.count({ where: { status: 'CALLED' } });
    const total = await prisma.orderItem.count();
    expect(called).toBe(total);

    const second = await poller.tick();
    expect(second.ingested).toBe(0);
    expect(second.duplicate).toBe(first.ingested);
  });
});

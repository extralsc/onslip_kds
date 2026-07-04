import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pilotConfigRaw } from '@kds/core';
import { prisma } from '../db/client.js';
import * as repo from '../db/repositories.js';
import { ConfigService } from './config-service.js';

describe('ConfigService (integration)', () => {
  beforeAll(async () => {
    await prisma.eventLog.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.dish.deleteMany();
    await prisma.station.deleteMany();
    await prisma.config.deleteMany();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('seeds the pilot config as version 1 on first load', async () => {
    const svc = new ConfigService();
    const config = await svc.load();
    expect(config.restaurant).toBe('Hamnmagasinet');
    expect(svc.getVersion()).toBe(1);
    // Stations are synced into the catalog (5 incl. the bar).
    expect(await prisma.station.count()).toBe(5);
  });

  it('reload picks up a newer version and notifies subscribers', async () => {
    const svc = new ConfigService();
    await svc.load();

    let notified: string | null = null;
    svc.onReload((c) => {
      notified = c.restaurant;
    });

    const next = JSON.parse(JSON.stringify(pilotConfigRaw)) as { restaurant: string };
    next.restaurant = 'Hamnmagasinet v2';
    await repo.insertConfigVersion(next, 'chef');

    expect(await svc.reload()).toBe(true);
    expect(svc.get().restaurant).toBe('Hamnmagasinet v2');
    expect(notified).toBe('Hamnmagasinet v2');
    // A second reload with no change is a no-op.
    expect(await svc.reload()).toBe(false);
  });
});

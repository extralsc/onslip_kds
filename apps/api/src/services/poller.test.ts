import { describe, it, expect } from 'vitest';
import type { KitchenTicket } from '@kds/core';
import { Poller, type TicketIngester } from './poller.js';
import type { OrderSource } from './order-source.js';

const ticket = (id: string): KitchenTicket => ({
  recordId: id,
  tableName: '1',
  createdMs: 0,
  kitchenPrinter: null,
  items: [],
});

describe('Poller', () => {
  it('feeds each polled ticket to the ingester and tallies results', async () => {
    const source: OrderSource = {
      poll: () => Promise.resolve([ticket('1'), ticket('2'), ticket('3')]),
    };
    const seen = new Set<string>();
    const ingester: TicketIngester = {
      ingestTicket: (t) => {
        if (seen.has(t.recordId)) return Promise.resolve({ status: 'duplicate', orderId: t.recordId });
        seen.add(t.recordId);
        if (t.recordId === '3') return Promise.resolve({ status: 'skipped', reason: 'drinks-only' });
        return Promise.resolve({ status: 'ingested', orderId: t.recordId, itemCount: 1, unmapped: [] });
      },
    };

    const poller = new Poller(source, ingester, 1000);
    expect(await poller.tick()).toEqual({ ingested: 2, duplicate: 0, skipped: 1 });
    // Second tick: everything is now a duplicate (idempotent).
    expect(await poller.tick()).toEqual({ ingested: 0, duplicate: 3, skipped: 0 });
  });

  it('skips overlapping ticks', async () => {
    let polls = 0;
    const source: OrderSource = {
      poll: () =>
        new Promise((resolve) => {
          polls++;
          setTimeout(() => resolve([]), 20);
        }),
    };
    const ingester: TicketIngester = { ingestTicket: () => Promise.resolve({ status: 'skipped', reason: 'x' }) };
    const poller = new Poller(source, ingester, 1000);
    const [a, b] = await Promise.all([poller.tick(), poller.tick()]);
    // One real poll ran; the overlapping one returned an empty result.
    expect(polls).toBe(1);
    expect([a, b]).toContainEqual({ ingested: 0, duplicate: 0, skipped: 0 });
  });
});

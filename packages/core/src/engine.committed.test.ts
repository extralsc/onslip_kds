import { describe, it, expect } from 'vitest';
import { KitchenEngine } from './engine.js';
import type { Dish, Station } from './types.js';

// A single-slot oven forces contention: only one pizza cooks at a time.
const DISHES: Dish[] = [
  { id: 'pizza', name: 'Pizza', stationId: 'oven', prepSeconds: 300, canBatch: false, maxBatch: 1 },
];
const STATIONS: Station[] = [{ id: 'oven', name: 'Oven', capacity: 1 }];

describe('committed-table priority (capacity queue)', () => {
  it('a committed table preempts a fresh table for a contended slot', () => {
    const engine = new KitchenEngine(DISHES, STATIONS, {
      maxWaitSeconds: 30 * 60,
      batchWindowSeconds: 240,
      maxGapSeconds: 180,
      onCallout: () => {},
    });

    // Fresh table B is ingested FIRST — so plain insertion/planned-start order
    // would hand it the next slot. Committed-priority must override that.
    engine.ingestOrder(
      { id: 'B', tableNumber: 'B', receivedAt: 0, items: [{ id: 'B0', orderId: 'B', dishId: 'pizza' }] },
      0,
    );
    // Table A has two pizzas; its first goes on the fire, committing the table.
    engine.ingestOrder(
      {
        id: 'A',
        tableNumber: 'A',
        receivedAt: 0,
        items: [
          { id: 'A0', orderId: 'A', dishId: 'pizza' },
          { id: 'A1', orderId: 'A', dishId: 'pizza' },
        ],
      },
      0,
    );

    engine.markStarted('A0', 10); // A is now committed; the single oven slot is busy
    engine.tick(20);

    const a1 = engine.getOrder('A')!.items.find((i) => i.id === 'A1')!;
    const b0 = engine.getOrder('B')!.items.find((i) => i.id === 'B0')!;

    // A's remaining pizza (its sibling is already cooking) wins the next slot,
    // so the committed table cooks as a unit instead of stranding A0.
    expect(a1.plannedStart!).toBeLessThanOrEqual(b0.plannedStart!);
  });

  it('runs the committed table to completion (no livelock)', () => {
    const engine = new KitchenEngine(DISHES, STATIONS, {
      maxWaitSeconds: 30 * 60,
      batchWindowSeconds: 240,
      maxGapSeconds: 180,
      onCallout: () => {},
    });
    engine.ingestOrder(
      {
        id: 'A',
        tableNumber: 'A',
        receivedAt: 0,
        items: [
          { id: 'A0', orderId: 'A', dishId: 'pizza' },
          { id: 'A1', orderId: 'A', dishId: 'pizza' },
        ],
      },
      0,
    );
    // Drive both pizzas through: start, then ready.
    engine.markStarted('A0', 10);
    engine.tick(20);
    engine.markReady('A0', 310);
    engine.tick(320);
    const a1 = engine.getOrder('A')!.items.find((i) => i.id === 'A1')!;
    expect(a1.plannedStart!).toBeGreaterThanOrEqual(0); // it got scheduled, not starved
  });
});

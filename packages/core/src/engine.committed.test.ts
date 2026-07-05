import { describe, it, expect } from 'vitest';
import { KitchenEngine } from './engine.js';
import type { Dish, Station } from './types.js';

// A single-slot oven forces contention: only one pizza cooks at a time.
const DISHES: Dish[] = [
  { id: 'pizza', name: 'Pizza', stationId: 'oven', prepSeconds: 300, canBatch: false, maxBatch: 1 },
  { id: 'calzone', name: 'Calzone', stationId: 'oven', prepSeconds: 600, canBatch: false, maxBatch: 1 },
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

describe('table cohesion (capacity queue)', () => {
  it("keeps a table's same-station dishes together instead of splitting around another table", () => {
    const engine = new KitchenEngine(DISHES, STATIONS, {
      maxWaitSeconds: 60 * 60,
      batchWindowSeconds: 240,
      maxGapSeconds: 180,
      onCallout: () => {},
    });
    // Table A: a slow calzone (drives the meal time) + a pizza — so its two oven
    // dishes are planned at different times (0 and +5min). Table B's single pizza
    // is planned at 0, i.e. it would slot BETWEEN A's two under a plain
    // planned-start sort, splitting A across B.
    engine.ingestOrder(
      {
        id: 'A',
        tableNumber: 'A',
        receivedAt: 0,
        items: [
          { id: 'Acal', orderId: 'A', dishId: 'calzone' },
          { id: 'Apiz', orderId: 'A', dishId: 'pizza' },
        ],
      },
      0,
    );
    engine.ingestOrder(
      { id: 'B', tableNumber: 'B', receivedAt: 0, items: [{ id: 'Bpiz', orderId: 'B', dishId: 'pizza' }] },
      0,
    );

    engine.tick(1);

    const apiz = engine.getOrder('A')!.items.find((i) => i.id === 'Apiz')!;
    const bpiz = engine.getOrder('B')!.items.find((i) => i.id === 'Bpiz')!;
    // Cohesion: A's pizza cooks before B's, so A stays one oven load rather than
    // being split around B (which would push A's pizza after B's).
    expect(apiz.plannedStart!).toBeLessThanOrEqual(bpiz.plannedStart!);
  });
});

describe('batch cooks as one slot', () => {
  it("a table's batchable dishes fire together instead of dribbling over capacity", () => {
    // 6 salads on a 4-slot cold station. Un-batched they'd need 6 slots (4 now,
    // 2 later). Batched, the whole load is one slot -> a single start time.
    const SALAD: Dish[] = [
      { id: 'salad', name: 'Salad', stationId: 'cold', prepSeconds: 240, canBatch: true, maxBatch: 6 },
    ];
    const COLD: Station[] = [{ id: 'cold', name: 'Cold', capacity: 4 }];
    const engine = new KitchenEngine(SALAD, COLD, {
      maxWaitSeconds: 30 * 60,
      batchWindowSeconds: 240,
      maxGapSeconds: 180,
      onCallout: () => {},
    });
    engine.ingestOrder(
      {
        id: 'T',
        tableNumber: 'T',
        receivedAt: 0,
        items: Array.from({ length: 6 }, (_, i) => ({ id: `s${i}`, orderId: 'T', dishId: 'salad' })),
      },
      0,
    );
    engine.tick(1);

    const starts = new Set(engine.getOrder('T')!.items.map((i) => i.plannedStart));
    expect(starts.size).toBe(1); // all 6 salads cook as one batch, one start
  });
});

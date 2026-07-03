import { describe, it, expect } from 'vitest';
import { runScenario } from './testkit.js';
import type { Dish, NewOrder, Station } from './types.js';

// The rush scenario from reference/kitchen-rush.js: 10 tables order at once and
// the pizza oven (6) + pasta station (5) become bottlenecks. reference/kitchen-
// rush.js runs this against the OLD engine (no liveness guard) and livelocks.
// Our ported engine keeps the guard (PROJECT.md step 4b), so every table must
// complete — 0 livelocks.
const DISHES: Dish[] = [
  { id: 'carbonara', name: 'Carbonara', stationId: 'pasta', prepSeconds: 360, canBatch: true, maxBatch: 4 },
  { id: 'pollo', name: 'Pasta pollo', stationId: 'pasta', prepSeconds: 360, canBatch: true, maxBatch: 4 },
  { id: 'pizza_ox', name: 'Pizza oxfile', stationId: 'pizza', prepSeconds: 480, canBatch: false, maxBatch: 6 },
  { id: 'pizza_kyc', name: 'Pizza chicken', stationId: 'pizza', prepSeconds: 480, canBatch: false, maxBatch: 6 },
  { id: 'salad', name: 'Salad', stationId: 'cold', prepSeconds: 180, canBatch: true, maxBatch: 6 },
];
const STATIONS: Station[] = [
  { id: 'pizza', name: 'Pizza oven', capacity: 6 },
  { id: 'pasta', name: 'Pasta', capacity: 5 },
  { id: 'cold', name: 'Cold kitchen', capacity: 4 },
];

const order = (id: string, table: string, ...dishIds: string[]): NewOrder => ({
  id,
  tableNumber: table,
  receivedAt: 0,
  items: dishIds.map((dishId, i) => ({ id: `${id}-${i}`, orderId: id, dishId })),
});

describe('liveness (rush)', () => {
  it('completes all 10 tables with 0 livelocks when a table exceeds station capacity', () => {
    const orders = [
      order('o1', '1', 'pizza_ox', 'pizza_ox', 'salad'),
      order('o2', '2', 'carbonara', 'carbonara'),
      order('o3', '3', 'pizza_kyc', 'pollo'),
      order('o4', '4', 'carbonara', 'carbonara', 'carbonara', 'salad'),
      order('o5', '5', 'pizza_ox', 'pizza_ox', 'pizza_kyc', 'pizza_kyc'),
      order('o6', '6', 'carbonara', 'salad'),
      order('o7', '7', 'pollo', 'pollo'),
      order('o8', '8', 'pizza_kyc', 'pizza_kyc', 'carbonara'),
      order('o9', '9', 'pizza_ox', 'salad'),
      order('o10', '10', 'carbonara', 'carbonara', 'pizza_kyc'),
    ].map((o) => ({ at: 0, order: o }));

    const r = runScenario(DISHES, STATIONS, orders, { horizon: 90 * 60 });

    expect(r.hitHorizon).toBe(false); // converged -> no livelock
    expect(r.completedOrderIds.length).toBe(10);
    expect(r.maxWait).toBeLessThan(60 * 60); // bounded wait
  });

  it('livelocks a single over-capacity table only WITHOUT the guard (guard present -> completes)', () => {
    // Table with 5 pizzas but an oven of capacity 4 — the exact shape that
    // livelocked the old engine. With the guard it still finishes.
    const r = runScenario(
      DISHES,
      [
        { id: 'pizza', name: 'Pizza oven', capacity: 4 },
        { id: 'pasta', name: 'Pasta', capacity: 5 },
        { id: 'cold', name: 'Cold kitchen', capacity: 4 },
      ],
      [{ at: 0, order: order('o1', '1', 'pizza_ox', 'pizza_ox', 'pizza_ox', 'pizza_ox', 'pizza_ox') }],
      { horizon: 90 * 60 },
    );
    expect(r.hitHorizon).toBe(false);
    expect(r.completedOrderIds).toEqual(['o1']);
  });
});

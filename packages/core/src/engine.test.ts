import { describe, it, expect } from 'vitest';
import { runScenario } from './testkit.js';
import type { Dish, NewOrder, Station } from './types.js';

// The scenario catalog from reference/kitchen-engine.js (names in English).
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

describe('KitchenEngine', () => {
  it('calls out a single-dish order and runs it to completion', () => {
    const r = runScenario(DISHES, STATIONS, [{ at: 0, order: order('o1', '1', 'salad') }]);
    expect(r.completedOrderIds).toEqual(['o1']);
    expect(r.callouts.length).toBeGreaterThanOrEqual(1);
    expect(r.hitHorizon).toBe(false);
  });

  it('backward-plans a table so a slow + fast dish finish together', () => {
    // pizza (480s) is the bottleneck -> called at t=0; salad (180s) is HELD and
    // called ~5 min later so both land at once.
    const r = runScenario(DISHES, STATIONS, [
      {
        at: 0,
        order: {
          id: 'o1',
          tableNumber: '1',
          receivedAt: 0,
          items: [
            { id: 'pz', orderId: 'o1', dishId: 'pizza_ox' },
            { id: 'sl', orderId: 'o1', dishId: 'salad' },
          ],
        },
      },
    ]);
    expect(r.calloutAt.get('pz')).toBe(0); // slowest dish fires immediately
    expect(r.calloutAt.get('sl')!).toBeGreaterThan(0); // fast dish is held
    expect(r.completedOrderIds).toEqual(['o1']);
    // Both dishes belong to one table -> one wait bucket.
    expect(r.waits.get('o1')!).toBeGreaterThanOrEqual(480);
  });

  it('batches the same dish across tables within the window', () => {
    // Each table also has a pizza (480s), which HOLDS the carbonara (360s) back
    // to start ~120s. That keeps the carbonaras WAITING long enough for both
    // tables' carbonaras to batch together across the table boundary.
    const r = runScenario(
      DISHES,
      STATIONS,
      [
        { at: 0, order: order('o1', '1', 'pizza_ox', 'carbonara', 'carbonara') },
        { at: 0, order: order('o2', '2', 'pizza_ox', 'carbonara') },
      ],
      { horizon: 30 * 60 },
    );
    const pastaCall = r.callouts.find((c) => c.stationId === 'pasta');
    expect(pastaCall?.batchId).toBeTruthy();
    // Three carbonaras across two tables cooked as one batch, one call-out.
    expect(pastaCall?.items.length).toBe(3);
    const tables = new Set(pastaCall!.items.map((i) => r.engine.getOrder(i.orderId)!.tableNumber));
    expect(tables).toEqual(new Set(['1', '2']));
    expect(r.completedOrderIds.sort()).toEqual(['o1', 'o2']);
  });

  it('does not batch a non-batchable dish', () => {
    const r = runScenario(
      DISHES,
      STATIONS,
      [
        { at: 0, order: order('o1', '1', 'pizza_ox') },
        { at: 0, order: order('o2', '2', 'pizza_ox') },
      ],
      { horizon: 30 * 60 },
    );
    for (const c of r.callouts) expect(c.batchId).toBeNull();
    expect(r.completedOrderIds.length).toBe(2);
  });
});

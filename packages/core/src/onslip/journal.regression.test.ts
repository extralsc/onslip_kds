import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseJournalTickets } from './journal.js';
import { runScenario } from '../testkit.js';
import type { Dish, NewOrder, Station } from '../types.js';

/**
 * Regression: run the real Hamnmagasinet Friday journal (2026-07-03, both cash
 * registers) through the ported engine and assert the reference outcome from
 * reference/kitchen-real.js: every ticket completes, avg wait ≈ 9:30, max ≈ 21
 * min, 0 livelocks.
 *
 * This deliberately reproduces kitchen-real.js's own coarse dish buckets (a regex
 * classifier over product names, not the config's per-product resolver) and its
 * catalog/stations/timings — those are what produce the reference numbers.
 */

// kitchen-real.js catalog, English ids (values identical -> same numbers).
const DISHES: Dish[] = [
  { id: 'pizza', name: 'Pizza', stationId: 'stoneoven', prepSeconds: 300, canBatch: false, maxBatch: 5 },
  { id: 'burger', name: 'Burger', stationId: 'grill', prepSeconds: 420, canBatch: true, maxBatch: 6 },
  { id: 'fillet', name: 'Fillet', stationId: 'grill', prepSeconds: 600, canBatch: true, maxBatch: 4 },
  { id: 'pasta', name: 'Pasta', stationId: 'pasta', prepSeconds: 360, canBatch: true, maxBatch: 4 },
  { id: 'salmon', name: 'Seared salmon', stationId: 'grill', prepSeconds: 480, canBatch: true, maxBatch: 4 },
  { id: 'bruschetta', name: 'Bruschetta', stationId: 'stoneoven', prepSeconds: 240, canBatch: true, maxBatch: 4 },
  { id: 'cold', name: 'Cold dish', stationId: 'cold', prepSeconds: 240, canBatch: true, maxBatch: 6 },
  { id: 'dessert', name: 'Dessert', stationId: 'cold', prepSeconds: 180, canBatch: true, maxBatch: 6 },
];
const STATIONS: Station[] = [
  { id: 'stoneoven', name: 'Stone oven', capacity: 4 },
  { id: 'grill', name: 'Grill', capacity: 5 },
  { id: 'pasta', name: 'Pasta station', capacity: 3 },
  { id: 'cold', name: 'Cold kitchen', capacity: 4 },
];

/** kitchen-real.js's classifier (regex over product-name → coarse dish bucket). */
function classify(name: string): string | null {
  const n = name.toLowerCase();
  if (/bruschetta/.test(n)) return 'bruschetta';
  if (/(burgare|hot bacon)/.test(n)) return 'burger';
  if (/(pizza|bianca|calzone|classico|italiano|salami|capricciosa|margarita|margherita|vesuvio|halloumi|vitlöksbröd)/.test(n)) return 'pizza';
  if (/fillet di manzo/.test(n)) return 'fillet';
  if (/halstrad lax/.test(n)) return 'salmon';
  if (/(carbonara|pollo|ravioli|scampi|frutti di mare|bolognese|pasta)/.test(n)) return 'pasta';
  if (/(carpaccio|sallad|skagen|chevre|ost & chark)/.test(n)) return 'cold';
  if (/(brookie|dadlar|brulée|pannacotta|sorbet|nötter|oliver)/.test(n)) return 'dessert';
  return null; // drink / unknown -> the bar
}

const DATA_DIR = fileURLToPath(new URL('../../../../data', import.meta.url));
const T0 = Date.parse('2026-07-03T12:00:00Z'); // 14:00 local

function loadOrders(): { at: number; order: NewOrder }[] {
  const files = readdirSync(DATA_DIR).filter((f) => f.endsWith('.json'));
  const records: unknown[] = [];
  for (const f of files) records.push(...(JSON.parse(readFileSync(`${DATA_DIR}/${f}`, 'utf8')) as unknown[]));

  const tickets = parseJournalTickets(records);
  let itemId = 0;
  const orders: { at: number; order: NewOrder }[] = [];

  for (const t of tickets) {
    const items = [];
    for (const it of t.items) {
      if (it.quantity <= 0) continue; // void
      const dishId = classify(it.productName);
      if (!dishId) continue; // drink / unknown
      for (let i = 0; i < it.quantity; i++)
        items.push({ id: `i${++itemId}`, orderId: `o${t.recordId}`, dishId });
    }
    if (!items.length) continue;
    let at = Math.round((t.createdMs - T0) / 1000);
    // Preorder: a big ticket rung in long before service is held to ~19:00.
    if (items.length > 10 && at < 3 * 3600) at = 5 * 3600;
    orders.push({ at, order: { id: `o${t.recordId}`, tableNumber: t.tableName, receivedAt: at, items } });
  }
  orders.sort((a, b) => a.at - b.at);
  return orders;
}

describe('kitchen-real regression (real Friday journal)', () => {
  it('has the journal data present', () => {
    expect(existsSync(DATA_DIR)).toBe(true);
  });

  it('runs the real data through the engine and hits the reference targets', () => {
    const orders = loadOrders();
    const totalDishes = orders.reduce((s, o) => s + o.order.items.length, 0);
    const r = runScenario(DISHES, STATIONS, orders, { horizon: 10 * 3600 });

    // Reference (reference/kitchen-real.js): 59 tickets / 201 dishes.
    expect(orders.length).toBe(59);
    expect(totalDishes).toBe(201);

    // Every ticket completes — 0 livelocks.
    expect(r.completedOrderIds.length).toBe(orders.length);
    expect(r.hitHorizon).toBe(false);

    // Avg ≈ 9:30 (ref 09:28 = 568s), max ≈ 21 min (ref 21:19 = 1279s).
    expect(r.avgWait).toBeGreaterThanOrEqual(540);
    expect(r.avgWait).toBeLessThanOrEqual(600);
    expect(r.maxWait).toBeGreaterThanOrEqual(1200);
    expect(r.maxWait).toBeLessThanOrEqual(1360);
  });
});

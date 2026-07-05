import { describe, it, expect } from 'vitest';
import { parseConfig, type KdsConfig } from './schema.js';
import {
  resolveDish,
  kitchenStations,
  isKitchenStation,
  engineTuningFromConfig,
} from './resolve.js';

const CONFIG: KdsConfig = parseConfig({
  restaurant: 'Test',
  rules: {
    maxWaitMinutes: 20,
    batchWindowMinutes: 4,
    maxGapMinutes: 3,
    tableWatch: { softAlarmMinutes: 25, hardAlarmMinutes: 40 },
  },
  stations: [
    { id: 'stoneoven', name: 'Stone oven', capacity: 4 },
    { id: 'grill', name: 'Grill', capacity: 5 },
    { id: 'cold', name: 'Cold kitchen', capacity: 4 },
    { id: 'bar', name: 'Bar', outsideKitchenPlanning: true },
  ],
  categories: {
    '11': { name: 'Pizzas', station: 'stoneoven', prepMinutes: 5, batch: false, holdWarmMinutes: 5 },
    '28': { name: 'Burgers', station: 'grill', prepMinutes: 7, batch: true, maxBatch: 5, holdWarmMinutes: 3 },
    '15': { name: 'Beer', station: 'bar' },
  },
  productOverrides: {
    'Fillet di manzo': { station: 'grill', prepMinutes: 10, holdWarmMinutes: 2 },
  },
  unmapped: { fallbackStation: 'grill', prepMinutes: 8, holdWarmMinutes: 2 },
});

describe('resolveDish', () => {
  it('layer 1: a product override wins over its category', () => {
    const d = resolveDish(CONFIG, { productName: 'Fillet di manzo', productGroup: 28 });
    expect(d.source).toBe('override');
    expect(d.stationId).toBe('grill');
    expect(d.prepSeconds).toBe(600);
    expect(d.canBatch).toBe(false); // overrides default to no-batch
    expect(d.unmapped).toBe(false);
  });

  it('layer 2: resolves by POS product group (number or string)', () => {
    const a = resolveDish(CONFIG, { productName: 'Margherita', productGroup: 11 });
    const b = resolveDish(CONFIG, { productName: 'Margherita', productGroup: '11' });
    expect(a).toEqual(b);
    expect(a.source).toBe('category');
    expect(a.stationId).toBe('stoneoven');
    expect(a.prepSeconds).toBe(300);
  });

  it('layer 2: a batchable category carries its batch settings', () => {
    const d = resolveDish(CONFIG, { productName: 'Cheeseburger', productGroup: 28 });
    expect(d.canBatch).toBe(true);
    expect(d.maxBatch).toBe(5);
    expect(d.holdWarmSeconds).toBe(180);
  });

  it('layer 3: an unknown product is routed to the fallback, never batched, flagged', () => {
    const d = resolveDish(CONFIG, { productName: 'Mystery special', productGroup: 999 });
    expect(d.source).toBe('unmapped');
    expect(d.unmapped).toBe(true);
    expect(d.stationId).toBe('grill');
    expect(d.prepSeconds).toBe(480);
    expect(d.canBatch).toBe(false);
  });

  it('layer 3: a product with no group also falls through to unmapped', () => {
    const d = resolveDish(CONFIG, { productName: 'Weird', productGroup: null });
    expect(d.unmapped).toBe(true);
  });

  it('identical product names share a dishId (so they batch together)', () => {
    const a = resolveDish(CONFIG, { productName: 'Cheeseburger', productGroup: 28 });
    const b = resolveDish(CONFIG, { productName: 'cheeseburger ', productGroup: 28 });
    expect(a.dishId).toBe(b.dishId);
  });

  it('drinks resolve to the bar (outside kitchen planning)', () => {
    const d = resolveDish(CONFIG, { productName: 'Lager', productGroup: 15 });
    expect(d.stationId).toBe('bar');
    expect(isKitchenStation(CONFIG, 'bar')).toBe(false);
  });
});

describe('kitchenStations / engineTuningFromConfig', () => {
  it('excludes non-kitchen stations', () => {
    const ids = kitchenStations(CONFIG).map((s) => s.id);
    expect(ids).toEqual(['stoneoven', 'grill', 'cold']);
    expect(ids).not.toContain('bar');
  });

  it('derives engine tuning in seconds', () => {
    expect(engineTuningFromConfig(CONFIG)).toEqual({
      maxWaitSeconds: 1200,
      batchWindowSeconds: 240,
      maxGapSeconds: 180,
    });
  });
});

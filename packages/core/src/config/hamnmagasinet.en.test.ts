import { describe, it, expect } from 'vitest';
import pilot from './hamnmagasinet.en.json' with { type: 'json' };
import { parseConfig } from './schema.js';
import { resolveDish, kitchenStations } from './resolve.js';

describe('hamnmagasinet.en.json (pilot config)', () => {
  const config = parseConfig(pilot);

  it('validates against the schema', () => {
    expect(config.restaurant).toBe('Hamnmagasinet');
    expect(Object.keys(config.categories).length).toBe(13);
    expect(config.unmapped.fallbackStation).toBe('grill');
  });

  it('routes the four kitchen stations, keeping the bar out of planning', () => {
    expect(kitchenStations(config).map((s) => s.id)).toEqual([
      'stoneoven',
      'grill',
      'pasta',
      'cold',
    ]);
  });

  it('routes real pilot products correctly', () => {
    // Override (real Onslip product name)
    expect(resolveDish(config, { productName: 'Fillet di manzo', productGroup: 10 })).toMatchObject({
      source: 'override',
      stationId: 'grill',
      prepSeconds: 600,
    });
    // Category by product group
    expect(resolveDish(config, { productName: 'Margarita', productGroup: 11 })).toMatchObject({
      source: 'category',
      stationId: 'stoneoven',
    });
    // Drinks → bar
    expect(resolveDish(config, { productName: 'Stor stark', productGroup: 15 }).stationId).toBe('bar');
    // Unknown → fail-safe
    expect(resolveDish(config, { productName: '??', productGroup: 4242 }).unmapped).toBe(true);
  });
});

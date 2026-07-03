import { describe, it, expect } from 'vitest';
import { parseConfig, type KdsConfig } from '../config/schema.js';
import { orderToKitchenTicket, ticketToNewOrder, resolvedToDish } from './order.js';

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
    { id: 'bar', name: 'Bar', outsideKitchenPlanning: true },
  ],
  categories: {
    '11': { name: 'Pizzas', station: 'stoneoven', prepMinutes: 5 },
    '15': { name: 'Beer', station: 'bar' },
  },
  productOverrides: {},
  unmapped: { fallbackStation: 'grill', prepMinutes: 8, holdWarmMinutes: 2 },
});

describe('orderToKitchenTicket', () => {
  it('reads the table from name and top-level items only', () => {
    const t = orderToKitchenTicket({
      id: 42,
      name: '12',
      created: '2026-07-03T18:00:00Z',
      items: [
        {
          'product-name': 'Margherita',
          'product-group': 11,
          quantity: 2,
          'sub-items': [{ 'product-name': 'Extra cheese', quantity: 1 }],
        },
      ],
    });
    expect(t.tableName).toBe('12');
    expect(t.recordId).toBe('42');
    expect(t.items).toHaveLength(1); // sub-items ignored
    expect(t.items[0]!.quantity).toBe(2);
    expect(t.createdMs).toBe(Date.parse('2026-07-03T18:00:00Z'));
  });

  it('falls back to a table:N tag when name is absent', () => {
    const t = orderToKitchenTicket({ id: 1, tags: ['dine-in', 'table:7'], items: [] });
    expect(t.tableName).toBe('7');
  });
});

describe('ticketToNewOrder', () => {
  const ticket = (items: { name: string; group?: number; qty?: number }[]) =>
    orderToKitchenTicket({
      id: 100,
      name: '5',
      created: '2026-07-03T18:00:00Z',
      items: items.map((i) => ({ 'product-name': i.name, 'product-group': i.group, quantity: i.qty ?? 1 })),
    });

  it('resolves + expands kitchen items and drops the bar', () => {
    const { order, dishes } = ticketToNewOrder(CONFIG, ticket([
      { name: 'Margherita', group: 11, qty: 2 },
      { name: 'Lager', group: 15 }, // bar -> dropped
    ]));
    expect(order).not.toBeNull();
    expect(order!.items).toHaveLength(2); // 2 pizzas, no beer
    expect(order!.items.every((i) => i.dishId === 'margherita')).toBe(true);
    expect(dishes.map((d) => d.stationId)).toEqual(['stoneoven']);
    expect(order!.receivedAt).toBe(Math.round(Date.parse('2026-07-03T18:00:00Z') / 1000));
  });

  it('skips voids (quantity <= 0)', () => {
    const { order } = ticketToNewOrder(CONFIG, ticket([{ name: 'Margherita', group: 11, qty: -1 }]));
    expect(order).toBeNull();
  });

  it('reports unmapped products but still routes them (fail-safe)', () => {
    const { order, unmappedProducts, dishes } = ticketToNewOrder(CONFIG, ticket([
      { name: 'Mystery plate', group: 999 },
    ]));
    expect(order).not.toBeNull();
    expect(unmappedProducts).toEqual(['Mystery plate']);
    expect(dishes[0]!.unmapped).toBe(true);
    expect(dishes[0]!.stationId).toBe('grill'); // fallback
  });

  it('returns null for a drinks-only ticket', () => {
    const { order } = ticketToNewOrder(CONFIG, ticket([{ name: 'Lager', group: 15 }]));
    expect(order).toBeNull();
  });

  it('resolvedToDish drops UI-only fields for the engine catalog', () => {
    const { dishes } = ticketToNewOrder(CONFIG, ticket([{ name: 'Margherita', group: 11 }]));
    expect(resolvedToDish(dishes[0]!)).toEqual({
      id: 'margherita',
      name: 'Margherita',
      stationId: 'stoneoven',
      prepSeconds: 300,
      canBatch: false,
      maxBatch: 1,
    });
  });
});

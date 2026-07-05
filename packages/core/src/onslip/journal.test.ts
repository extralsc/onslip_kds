import { describe, it, expect } from 'vitest';
import { parseJournalTickets } from './journal.js';

const ticket = (
  id: number,
  name: string,
  created: string,
  printer: string,
  items: { name: string; group?: number; qty?: number }[],
) => ({
  type: 'order-ticket',
  id,
  created,
  'order-ticket': {
    name,
    'kitchen-printer': printer,
    items: items.map((i) => ({
      'product-name': i.name,
      'product-group': i.group,
      quantity: i.qty ?? 1,
    })),
  },
});

describe('parseJournalTickets', () => {
  it('de-dupes a double-print (same table + items within 15s)', () => {
    const records = [
      ticket(1, '12', '2026-07-03T18:00:00.100Z', 'kitchen-printer-1', [{ name: 'Margherita', group: 11 }]),
      ticket(2, '12', '2026-07-03T18:00:00.900Z', 'kitchen-printer-2', [{ name: 'Margherita', group: 11 }]),
    ];
    const out = parseJournalTickets(records);
    expect(out.length).toBe(1);
    expect(out[0]!.recordId).toBe('1'); // first wins
  });

  it('keeps two genuinely separate tickets for the same table > 15s apart', () => {
    const records = [
      ticket(1, '12', '2026-07-03T18:00:00.000Z', 'kitchen-printer-1', [{ name: 'Margherita', group: 11 }]),
      ticket(2, '12', '2026-07-03T18:00:30.000Z', 'kitchen-printer-1', [{ name: 'Margherita', group: 11 }]),
    ];
    expect(parseJournalTickets(records).length).toBe(2);
  });

  it('drops bar tickets (kitchen-printer-3)', () => {
    const records = [
      ticket(1, '12', '2026-07-03T18:00:00Z', 'kitchen-printer-3', [{ name: 'Lager', group: 15 }]),
    ];
    expect(parseJournalTickets(records)).toEqual([]);
  });

  it('ignores non order-ticket records', () => {
    const records = [{ type: 'receipt', id: 9 }, { type: 'tab', id: 10 }];
    expect(parseJournalTickets(records)).toEqual([]);
  });

  it('preserves negative quantities (voids) for the caller to handle', () => {
    const records = [
      ticket(1, '7', '2026-07-03T18:00:00Z', 'kitchen-printer-1', [{ name: 'Carbonara', group: 10, qty: -1 }]),
    ];
    const out = parseJournalTickets(records);
    expect(out[0]!.items[0]!.quantity).toBe(-1);
    expect(out[0]!.items[0]!.productGroup).toBe(10);
  });
});

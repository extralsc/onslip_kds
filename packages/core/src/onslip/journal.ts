/**
 * Onslip journal adapter. Parses raw journal records (the `*.json` exports) into
 * kitchen tickets, applying the two lessons from real journal data (PROJECT.md
 * "Integration"):
 *
 *  - **Double-print dedupe:** the same order can appear as TWO journal records
 *    printed to different kitchen printers (kitchen + copy) with a few ms between
 *    their `created` timestamps. We de-dupe on (table + items + created within a
 *    15s bucket).
 *  - **Bar tickets excluded:** `kitchen-printer-3` is the bar (drinks) — outside
 *    kitchen planning.
 *
 * Voids (quantity <= 0) are preserved here; the caller decides how to apply them.
 * In live operation we consume orders via the REST API, not the journal — this
 * adapter powers the regression test and the fixture-replay ingest path.
 */

export interface JournalItem {
  productName: string;
  /** POS product group (numeric) or null if absent. */
  productGroup: number | null;
  /** Can be negative — a void. */
  quantity: number;
  comment?: string;
}

export interface KitchenTicket {
  recordId: string;
  /** order-ticket.name — the table number. */
  tableName: string;
  /** Parsed `created` timestamp in epoch milliseconds. */
  createdMs: number;
  kitchenPrinter: string | null;
  items: JournalItem[];
}

export interface ParseJournalOptions {
  /** Printer id treated as the bar (excluded). Default `kitchen-printer-3`. */
  barPrinter?: string;
  /** Double-print dedupe bucket in ms. Default 15000. */
  dedupeWindowMs?: number;
}

interface RawItem {
  'product-name'?: string;
  'product-group'?: number;
  quantity?: number;
  comment?: string;
}
interface RawOrderTicket {
  name?: string;
  'kitchen-printer'?: string;
  items?: RawItem[];
}
interface RawRecord {
  type?: string;
  id?: number | string;
  created?: string;
  'order-ticket'?: RawOrderTicket;
}

/** Parse + de-dupe kitchen tickets from raw journal records (any register mix). */
export function parseJournalTickets(
  records: readonly unknown[],
  opts: ParseJournalOptions = {},
): KitchenTicket[] {
  const barPrinter = opts.barPrinter ?? 'kitchen-printer-3';
  const dedupeWindowMs = opts.dedupeWindowMs ?? 15000;
  const seen = new Set<string>();
  const out: KitchenTicket[] = [];

  for (const record of records as RawRecord[]) {
    if (!record || record.type !== 'order-ticket') continue;
    const ticket = record['order-ticket'];
    if (!ticket) continue;
    if (ticket['kitchen-printer'] === barPrinter) continue; // the bar

    const createdMs = record.created ? Date.parse(record.created) : Number.NaN;
    if (Number.isNaN(createdMs)) continue;

    const tableName = ticket.name ?? '?';
    const rawItems = ticket.items ?? [];

    // Same table + same items within a 15s bucket = a double-print copy.
    const signature =
      tableName +
      '|' +
      rawItems
        .map((i) => `${i['product-name'] ?? '?'}:${i.quantity ?? 0}`)
        .sort()
        .join(',') +
      '|' +
      Math.floor(createdMs / dedupeWindowMs);
    if (seen.has(signature)) continue;
    seen.add(signature);

    out.push({
      recordId: String(record.id ?? signature),
      tableName,
      createdMs,
      kitchenPrinter: ticket['kitchen-printer'] ?? null,
      items: rawItems.map((i) => ({
        productName: i['product-name'] ?? '',
        productGroup: typeof i['product-group'] === 'number' ? i['product-group'] : null,
        quantity: i.quantity ?? 0,
        comment: i.comment,
      })),
    });
  }

  return out;
}

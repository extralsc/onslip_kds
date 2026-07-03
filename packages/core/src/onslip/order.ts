/**
 * Live Onslip order mapping. The REST/event-stream path yields Onslip `Order`
 * objects; this normalizes one into the same {@link KitchenTicket} intermediate
 * the journal produces, then converts a ticket into a domain {@link NewOrder}
 * using the config resolver (the production routing — per-product, not the
 * regression's coarse buckets).
 *
 * An Onslip order carries no dedicated table field: the table is in `name` (e.g.
 * "12") or a `table:N` tag. Only top-level items are considered; `sub-items`
 * (modifiers) ride along on their parent and never route on their own.
 */
import type { Dish, NewOrder, NewOrderItem } from '../types.js';
import type { KdsConfig } from '../config/schema.js';
import { isKitchenStation, resolveDish, type ResolvedDish } from '../config/resolve.js';
import type { KitchenTicket } from './journal.js';

export interface OnslipOrderItem {
  'product-name'?: string;
  'product-group'?: number;
  quantity?: number;
  comment?: string;
  'sub-items'?: OnslipOrderItem[];
}

export interface OnslipOrder {
  id?: number | string;
  name?: string;
  state?: string;
  /** ISO timestamp, when present. */
  created?: string;
  tags?: string[];
  items?: OnslipOrderItem[];
}

function tableFromOrder(order: OnslipOrder): string {
  const name = order.name?.trim();
  if (name) return name;
  const tag = order.tags?.find((t) => t.startsWith('table:'));
  if (tag) return tag.slice('table:'.length);
  return '?';
}

/** Normalize a live Onslip order into a KitchenTicket. */
export function orderToKitchenTicket(
  order: OnslipOrder,
  opts: { receivedMs?: number } = {},
): KitchenTicket {
  const createdMs = order.created ? Date.parse(order.created) : (opts.receivedMs ?? Number.NaN);
  return {
    recordId: String(order.id ?? tableFromOrder(order)),
    tableName: tableFromOrder(order),
    createdMs,
    kitchenPrinter: null,
    items: (order.items ?? []).map((i) => ({
      productName: i['product-name'] ?? '',
      productGroup: typeof i['product-group'] === 'number' ? i['product-group'] : null,
      quantity: i.quantity ?? 0,
      comment: i.comment,
    })),
  };
}

export interface TicketToOrderResult {
  /** Null when the ticket has no kitchen items (e.g. drinks only). */
  order: NewOrder | null;
  /** Distinct resolved dishes to upsert into the engine catalog. */
  dishes: ResolvedDish[];
  /** Product names that fell through to the unmapped fail-safe. */
  unmappedProducts: string[];
}

/**
 * Convert a KitchenTicket into a domain order via the config resolver. Voids
 * (qty <= 0) and bar/outside-kitchen items are dropped from kitchen planning;
 * unknown products still route (to the fallback) and are reported so the config
 * to-do list can surface them. Quantities are expanded into individual items.
 */
export function ticketToNewOrder(
  config: KdsConfig,
  ticket: KitchenTicket,
  opts: { nowSeconds?: number } = {},
): TicketToOrderResult {
  const orderId = `onslip:${ticket.recordId}`;
  const items: NewOrderItem[] = [];
  const dishes = new Map<string, ResolvedDish>();
  const unmappedProducts: string[] = [];
  let seq = 0;

  for (const it of ticket.items) {
    if (it.quantity <= 0) continue; // void — handled elsewhere
    if (!it.productName.trim()) continue;
    const resolved = resolveDish(config, {
      productName: it.productName,
      productGroup: it.productGroup,
    });
    if (!isKitchenStation(config, resolved.stationId)) continue; // bar/drinks
    dishes.set(resolved.dishId, resolved);
    if (resolved.unmapped) unmappedProducts.push(resolved.name);
    for (let i = 0; i < it.quantity; i++) {
      items.push({ id: `${orderId}:${++seq}`, orderId, dishId: resolved.dishId, comment: it.comment });
    }
  }

  const receivedAt = Number.isFinite(ticket.createdMs)
    ? Math.round(ticket.createdMs / 1000)
    : (opts.nowSeconds ?? 0);

  const order: NewOrder | null = items.length
    ? { id: orderId, tableNumber: ticket.tableName, receivedAt, items }
    : null;

  return { order, dishes: [...dishes.values()], unmappedProducts };
}

/** Convert a ResolvedDish into the engine's Dish (drops UI-only fields). */
export function resolvedToDish(resolved: ResolvedDish): Dish {
  return {
    id: resolved.dishId,
    name: resolved.name,
    stationId: resolved.stationId,
    prepSeconds: resolved.prepSeconds,
    canBatch: resolved.canBatch,
    maxBatch: resolved.maxBatch,
  };
}

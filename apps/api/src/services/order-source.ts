import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { API } from '@onslip/onslip-360-node-api';
import { orderToKitchenTicket, parseJournalTickets } from '@kds/core';
import type { KitchenTicket, OnslipOrder } from '@kds/core';
import { hasOnslipCredentials, type Env } from '../env.js';
import { createOnslipApi } from '../onslip/client.js';

/** A source of kitchen tickets to (re)ingest on each poll. */
export interface OrderSource {
  poll(): Promise<KitchenTicket[]>;
}

/** Repo-root `data/` directory, resolved relative to this module. */
export function defaultFixtureDataDir(): string {
  return fileURLToPath(new URL('../../../../data', import.meta.url));
}

/** Fixture source: replays the journal exports in a directory. */
export class FixtureOrderSource implements OrderSource {
  constructor(private readonly dataDir: string) {}

  poll(): Promise<KitchenTicket[]> {
    if (!existsSync(this.dataDir)) return Promise.resolve([]);
    const records: unknown[] = [];
    for (const file of readdirSync(this.dataDir).filter((f) => f.endsWith('.json'))) {
      records.push(...(JSON.parse(readFileSync(`${this.dataDir}/${file}`, 'utf8')) as unknown[]));
    }
    return Promise.resolve(parseJournalTickets(records));
  }
}

/** Onslip states whose orders have been fired to the kitchen. */
const KITCHEN_STATES = new Set(['active', 'shipped']);

/** Live source: polls the Onslip REST API for kitchen-fired orders. */
export class OnslipOrderSource implements OrderSource {
  constructor(
    private readonly api: API,
    private readonly count = 100,
  ) {}

  async poll(): Promise<KitchenTicket[]> {
    const orders = await this.api.listOrders('', 'created', 0, this.count, false, '');
    return orders
      .filter((o) => KITCHEN_STATES.has(o.state))
      .map((o) => orderToKitchenTicket(toOnslipOrder(o)));
  }
}

function toOnslipOrder(o: API.Stored_Order): OnslipOrder {
  return {
    id: o.id,
    name: o.name,
    state: o.state,
    created: String(o.created),
    tags: o.tags,
    items: (o.items ?? []).map((it) => ({
      'product-name': it['product-name'],
      'product-group': it['product-group'],
      quantity: it.quantity,
      comment: it.comment,
    })),
  };
}

/** Pick the live source when Onslip creds are set, else fixture mode. */
export function createOrderSource(env: Env): { source: OrderSource; mode: 'live' | 'fixture' } {
  if (hasOnslipCredentials(env)) {
    return { source: new OnslipOrderSource(createOnslipApi(env)), mode: 'live' };
  }
  return {
    source: new FixtureOrderSource(env.FIXTURE_DATA_DIR ?? defaultFixtureDataDir()),
    mode: 'fixture',
  };
}

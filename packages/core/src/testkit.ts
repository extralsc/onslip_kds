import { KitchenEngine } from './engine.js';
import type { Callout, Dish, NewOrder, Station } from './types.js';

/**
 * A tiny discrete-event simulator used by the engine tests (and the Onslip
 * regression). It plays orders into the engine at their arrival time, simulates
 * cooks (Start 30s after a call-out, Ready `prepSeconds` after Start), ticks the
 * clock every 30s, and stops when every order is served. This mirrors the
 * reference kitchen-engine.js / kitchen-real.js demo loop.
 */

export interface ScenarioOrder {
  at: number;
  order: NewOrder;
}

export interface ScenarioOptions {
  batchWindowSeconds?: number;
  maxGapSeconds?: number;
  maxWaitSeconds?: number;
  /** Simulation horizon in seconds (default 1h). */
  horizon?: number;
  /** Seconds between a call-out and the cook pressing Start (default 30). */
  cookLatency?: number;
}

export interface ScenarioResult {
  engine: KitchenEngine;
  callouts: Callout[];
  /** itemId -> the clock time it was first called out. */
  calloutAt: Map<string, number>;
  /** Orders that reached completedAt. */
  completedOrderIds: string[];
  /** orderId -> wait (completedAt - receivedAt). */
  waits: Map<string, number>;
  maxWait: number;
  avgWait: number;
  /** The clock value when the sim stopped. */
  finalClock: number;
  /** True if the horizon was hit with work still outstanding (a livelock). */
  hitHorizon: boolean;
  warnings: number;
}

export function runScenario(
  dishes: Dish[],
  stations: Station[],
  orders: ScenarioOrder[],
  opts: ScenarioOptions = {},
): ScenarioResult {
  const cookLatency = opts.cookLatency ?? 30;
  const horizon = opts.horizon ?? 60 * 60;
  const cookQueue: { at: number; run: () => void }[] = [];
  const callouts: Callout[] = [];
  const calloutAt = new Map<string, number>();
  let warnings = 0;
  let clock = 0;

  const engine = new KitchenEngine(dishes, stations, {
    maxWaitSeconds: opts.maxWaitSeconds ?? 20 * 60,
    batchWindowSeconds: opts.batchWindowSeconds ?? 240,
    maxGapSeconds: opts.maxGapSeconds ?? 180,
    log: (line) => {
      if (line.includes('WARNING')) warnings++;
    },
    onCallout: (c, now) => {
      callouts.push(c);
      for (const it of c.items) {
        if (!calloutAt.has(it.id)) calloutAt.set(it.id, now);
        cookQueue.push({ at: now + cookLatency, run: () => engine.markStarted(it.id, clock) });
        cookQueue.push({
          at: now + cookLatency + engine.dish(it.dishId).prepSeconds,
          run: () => engine.markReady(it.id, clock),
        });
      }
    },
  });

  const arrivals = [...orders].sort((a, b) => a.at - b.at);
  let ai = 0;
  let hitHorizon = true;
  for (clock = 0; clock <= horizon; clock += 30) {
    while (ai < arrivals.length && arrivals[ai]!.at <= clock) {
      engine.ingestOrder(arrivals[ai]!.order, clock);
      ai++;
    }
    for (let i = cookQueue.length - 1; i >= 0; i--) {
      if (cookQueue[i]!.at <= clock) cookQueue.splice(i, 1)[0]!.run();
    }
    engine.tick(clock);
    const remaining = engine.getOrders().some((o) => o.items.some((it) => it.status !== 'SERVED'));
    if (!remaining && ai >= arrivals.length && clock > 60) {
      hitHorizon = false;
      break;
    }
  }

  const completed = engine.getOrders().filter((o) => o.completedAt != null);
  const waits = new Map(completed.map((o) => [o.id, o.completedAt! - o.receivedAt]));
  const waitValues = [...waits.values()];
  const maxWait = waitValues.length ? Math.max(...waitValues) : 0;
  const avgWait = waitValues.length
    ? Math.round(waitValues.reduce((a, b) => a + b, 0) / waitValues.length)
    : 0;

  return {
    engine,
    callouts,
    calloutAt,
    completedOrderIds: completed.map((o) => o.id),
    waits,
    maxWait,
    avgWait,
    finalClock: clock,
    hitHorizon,
    warnings,
  };
}

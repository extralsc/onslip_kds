/**
 * Domain types for the kitchen engine. Deliberately minimal and framework-free:
 * the engine is a pure `state + event -> new state + call-outs` core and knows
 * nothing domain-specific — every dish/station fact comes from config.
 *
 * The engine clock is a number of SECONDS. In production the API passes wall-clock
 * epoch-seconds; in tests it passes a synthetic clock starting at 0.
 */

/** Per-item state machine (PROJECT.md). */
export type ItemStatus =
  | 'WAITING' // planned, not yet shown on a station screen
  | 'CALLED' // announced to the station screen (the "utrop")
  | 'STARTED' // a cook pressed Start
  | 'READY' // a cook pressed Ready
  | 'SERVED' // handed out at the pass
  | 'HELD' // HOLD command — held out of scheduling (Step 4)
  | 'VOIDED'; // cancelled (negative qty / expo void)

/** A dish in the catalog. All values are resolved from config. */
export interface Dish {
  id: string;
  name: string;
  stationId: string;
  /** Cook time in seconds. */
  prepSeconds: number;
  canBatch: boolean;
  maxBatch: number;
}

/** A kitchen station with a finite number of concurrent cooking slots. */
export interface Station {
  id: string;
  name: string;
  /** How many dishes can cook here at once. */
  capacity: number;
}

/** One dish instance on an order. */
export interface OrderItem {
  id: string;
  orderId: string;
  dishId: string;
  status: ItemStatus;
  /** When the engine wants this to start cooking (engine-clock seconds). */
  plannedStart: number | null;
  actualStart: number | null;
  actualReady: number | null;
  /** Set when this item is cooked together with others as a batch. */
  batchId: string | null;
  comment?: string;
}

/** An order (a "bong") — the sacred unit; everything on a table lands together. */
export interface Order {
  id: string;
  tableNumber: string;
  /** When the order arrived (engine-clock seconds). */
  receivedAt: number;
  /** Latest acceptable completion; filled in by ingestOrder. */
  deadline: number;
  items: OrderItem[];
  /** Set when every item is READY/SERVED. */
  completedAt?: number;
}

/** Input shape for a new order — the engine fills in the scheduling fields. */
export interface NewOrderItem {
  id: string;
  orderId: string;
  dishId: string;
  comment?: string;
}
export interface NewOrder {
  id: string;
  tableNumber: string;
  receivedAt: number;
  items: NewOrderItem[];
}

/** A call-out pushed to a station screen (one dish, or one batch across tables). */
export interface Callout {
  stationId: string;
  batchId: string | null;
  items: OrderItem[];
}

/** Engine tuning + side-effect hooks. */
export interface EngineOptions {
  /** No order may take longer than this (deadline budget). */
  maxWaitSeconds: number;
  /** Batch items whose start times fall within this window. */
  batchWindowSeconds: number;
  /** Max slack a batch may add against an already-cooking sibling. */
  maxGapSeconds: number;
  /** Called when items are announced to a station (WebSocket push in prod). */
  onCallout: (callout: Callout, now: number) => void;
  /** Optional structured log sink. */
  log?: (line: string) => void;
}

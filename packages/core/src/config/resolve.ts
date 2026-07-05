import type { EngineOptions, Station } from '../types.js';
import type { KdsConfig } from './schema.js';

/** A product as it arrives from the POS (Onslip order-ticket item). */
export interface ProductRef {
  productName: string;
  /** POS product group; may be a number, numeric string, or missing. */
  productGroup?: number | string | null;
}

/** The result of resolving a product against the config's three layers. */
export interface ResolvedDish {
  /** Stable engine catalog id (identical products share one, so they batch). */
  dishId: string;
  name: string;
  stationId: string;
  prepSeconds: number;
  canBatch: boolean;
  maxBatch: number;
  holdWarmSeconds: number;
  source: 'override' | 'category' | 'unmapped';
  /** True only for the fail-safe layer — drives the yellow UNMAPPED flag. */
  unmapped: boolean;
}

const minutesToSeconds = (m: number): number => Math.round(m * 60);

/**
 * Resolve a product to a dish via the three-layer lookup (PROJECT.md):
 *  1. productOverrides[productName] — individual dishes that deviate
 *  2. categories[productGroup]      — the POS product group (inherited)
 *  3. unmapped fail-safe            — unknown products NEVER disappear
 */
export function resolveDish(config: KdsConfig, product: ProductRef): ResolvedDish {
  const name = product.productName.trim();
  const dishId = name.toLowerCase();

  // Layer 1 — product override, matched by exact product name.
  const override = config.productOverrides[name];
  if (override) {
    return {
      dishId,
      name,
      stationId: override.station,
      prepSeconds: minutesToSeconds(override.prepMinutes ?? config.unmapped.prepMinutes),
      canBatch: override.batch ?? false,
      maxBatch: override.maxBatch ?? 1,
      holdWarmSeconds: minutesToSeconds(override.holdWarmMinutes ?? 0),
      source: 'override',
      unmapped: false,
    };
  }

  // Layer 2 — category, matched by POS product group.
  const groupKey = product.productGroup == null ? '' : String(product.productGroup);
  const category = groupKey ? config.categories[groupKey] : undefined;
  if (category) {
    return {
      dishId,
      name,
      stationId: category.station,
      prepSeconds: minutesToSeconds(category.prepMinutes ?? config.unmapped.prepMinutes),
      canBatch: category.batch ?? false,
      maxBatch: category.maxBatch ?? 1,
      holdWarmSeconds: minutesToSeconds(category.holdWarmMinutes ?? 0),
      source: 'category',
      unmapped: false,
    };
  }

  // Layer 3 — unmapped fail-safe: route to fallback, never batch, flag it.
  return {
    dishId,
    name,
    stationId: config.unmapped.fallbackStation,
    prepSeconds: minutesToSeconds(config.unmapped.prepMinutes),
    canBatch: false,
    maxBatch: 1,
    holdWarmSeconds: minutesToSeconds(config.unmapped.holdWarmMinutes),
    source: 'unmapped',
    unmapped: true,
  };
}

/** Stations the engine schedules (everything except outsideKitchenPlanning). */
export function kitchenStations(config: KdsConfig): Station[] {
  return config.stations
    .filter((s) => !s.outsideKitchenPlanning)
    .map((s) => ({ id: s.id, name: s.name, capacity: s.capacity ?? 1 }));
}

/** Whether a station id belongs to the kitchen (vs. the bar/drinks). */
export function isKitchenStation(config: KdsConfig, stationId: string): boolean {
  const s = config.stations.find((st) => st.id === stationId);
  return s != null && !s.outsideKitchenPlanning;
}

/** Derive the engine's numeric tuning from the config rules. */
export function engineTuningFromConfig(
  config: KdsConfig,
): Pick<EngineOptions, 'maxWaitSeconds' | 'batchWindowSeconds' | 'maxGapSeconds'> {
  return {
    maxWaitSeconds: minutesToSeconds(config.rules.maxWaitMinutes),
    batchWindowSeconds: minutesToSeconds(config.rules.batchWindowMinutes),
    maxGapSeconds: minutesToSeconds(config.rules.maxGapMinutes),
  };
}

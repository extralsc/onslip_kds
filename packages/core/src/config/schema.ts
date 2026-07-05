import { z } from 'zod';

/**
 * The KDS configuration model (PROJECT.md "Konfigurationsmodell"): three layers,
 * looked up in order — productOverrides (by product name) → categories (by POS
 * product group) → the unmapped fail-safe. All domain knowledge lives here; the
 * engine knows nothing about pizza.
 *
 * Note on language: display fields (`name`, `note`) are English, but the KEYS of
 * `productOverrides` are real Onslip product names and the KEYS of `categories`
 * are real POS product-group ids — those are match keys against live data, not UI
 * strings, so they are kept verbatim.
 */

export const StationConfigSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Concurrent cooking slots. Omitted for non-kitchen stations (e.g. the bar). */
  capacity: z.number().int().positive().optional(),
  /** Which physical screen/pad this station shows on. */
  screen: z.string().optional(),
  /** Bar/drinks etc. — routed but excluded from kitchen scheduling. */
  outsideKitchenPlanning: z.boolean().optional(),
});

const TimingFields = {
  station: z.string(),
  prepMinutes: z.number().nonnegative().optional(),
  batch: z.boolean().optional(),
  maxBatch: z.number().int().positive().optional(),
  holdWarmMinutes: z.number().nonnegative().optional(),
};

/** A POS product group → routing + timing. New products inherit their group. */
export const CategoryConfigSchema = z.object({ name: z.string(), ...TimingFields });

/** A single product that deviates from its category. */
export const ProductOverrideConfigSchema = z.object(TimingFields);

/** Fail-safe for unknown products: never disappears, never batches, flagged. */
export const UnmappedConfigSchema = z.object({
  fallbackStation: z.string(),
  prepMinutes: z.number().nonnegative().default(8),
  holdWarmMinutes: z.number().nonnegative().default(2),
});

export const RulesConfigSchema = z.object({
  maxWaitMinutes: z.number().positive(),
  batchWindowMinutes: z.number().positive(),
  maxGapMinutes: z.number().nonnegative(),
  tableWatch: z.object({
    softAlarmMinutes: z.number().nonnegative(),
    hardAlarmMinutes: z.number().nonnegative(),
  }),
  rushMode: z
    .object({
      activateAtQueuedDishes: z.number().int().positive(),
      raiseBatchWindowToMinutes: z.number().positive(),
    })
    .optional(),
});

export const KdsConfigSchema = z.object({
  restaurant: z.string(),
  pos: z
    .object({
      provider: z.string(),
      orgNumber: z.string().optional(),
      clients: z.array(z.string()).optional(),
    })
    .optional(),
  rules: RulesConfigSchema,
  stations: z.array(StationConfigSchema).min(1),
  categories: z.record(z.string(), CategoryConfigSchema),
  productOverrides: z.record(z.string(), ProductOverrideConfigSchema).default({}),
  unmapped: UnmappedConfigSchema,
  learningTimes: z.object({ active: z.boolean(), note: z.string().optional() }).optional(),
});

export type StationConfig = z.infer<typeof StationConfigSchema>;
export type CategoryConfig = z.infer<typeof CategoryConfigSchema>;
export type ProductOverrideConfig = z.infer<typeof ProductOverrideConfigSchema>;
export type UnmappedConfig = z.infer<typeof UnmappedConfigSchema>;
export type RulesConfig = z.infer<typeof RulesConfigSchema>;
export type KdsConfig = z.infer<typeof KdsConfigSchema>;

/** Parse + validate raw config (throws a ZodError on a bad shape). */
export function parseConfig(raw: unknown): KdsConfig {
  return KdsConfigSchema.parse(raw);
}

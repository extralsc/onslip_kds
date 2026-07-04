import { z } from 'zod';

/**
 * Process-wide server config. Per-tenant/live secrets are optional in dev — with
 * no Onslip key set, the API runs in FIXTURE mode (replaying journal data)
 * instead of polling the live REST API.
 */
const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(8080),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().default('postgresql://kds:kds@localhost:5433/kds'),
  /**
   * Comma-separated allowed origins for the kiosk screens. Defaults to the local
   * dev screen origin; set explicitly to the LAN origins in deployment. Setting
   * it to `*` reflects any origin — only do that on a trusted local network.
   */
  CORS_ORIGINS: z.string().default('http://localhost:3000'),

  // --- Onslip 360 REST polling (leave unset for fixture mode) ---
  ONSLIP_API_BASE: z.string().default('https://api.onslip360.com/v1/'),
  ONSLIP_REALM: z.string().optional(),
  ONSLIP_KEY_ID: z.string().optional(),
  ONSLIP_KEY_SECRET: z.string().optional(),
  ONSLIP_POLL_SECONDS: z.coerce.number().int().positive().default(5),
  /** Journal directory for fixture mode; defaults to the repo `data/`. */
  FIXTURE_DATA_DIR: z.string().optional(),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  return EnvSchema.parse(source);
}

/** Whether live Onslip polling is configured (else: fixture mode). */
export function hasOnslipCredentials(env: Env): boolean {
  return Boolean(env.ONSLIP_REALM && env.ONSLIP_KEY_ID && env.ONSLIP_KEY_SECRET);
}

/** CORS origin config for HTTP + Socket.IO (`*` reflects any origin). */
export function corsOrigin(env: Env): true | string[] {
  return env.CORS_ORIGINS === '*' ? true : env.CORS_ORIGINS.split(',').map((s) => s.trim());
}

export const env = loadEnv();

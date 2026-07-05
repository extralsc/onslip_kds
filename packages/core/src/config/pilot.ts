import raw from './hamnmagasinet.en.json' with { type: 'json' };
import { parseConfig, type KdsConfig } from './schema.js';

/** The raw pilot config JSON — stored verbatim when seeding a config version. */
export const pilotConfigRaw: unknown = raw;

/** The validated pilot config (Hamnmagasinet). */
export const pilotConfig: KdsConfig = parseConfig(raw);

import { parseConfig, pilotConfigRaw, type KdsConfig } from '@kds/core';
import type { Prisma } from '@prisma/client';
import * as repo from '../db/repositories.js';

/**
 * Holds the live KDS config. On first load it seeds the pilot config as version
 * 1; thereafter it always reflects the latest version in the DB. Config is
 * versioned and re-read live (PROJECT.md) — the kitchen chef can remap mid-service
 * and the next replan uses the new mapping. `reload()` picks up a newer version
 * and notifies subscribers; the station catalog is synced on every (re)load.
 */
export class ConfigService {
  private current: KdsConfig | null = null;
  private version = 0;
  private readonly listeners = new Set<(config: KdsConfig) => void>();

  /** Load the active config, seeding the pilot config if the DB is empty. */
  async load(): Promise<KdsConfig> {
    let row = await repo.getActiveConfig();
    if (!row) {
      row = await repo.insertConfigVersion(pilotConfigRaw as Prisma.InputJsonValue, 'seed');
    }
    await this.apply(parseConfig(row.json), row.version);
    return this.current!;
  }

  get(): KdsConfig {
    if (!this.current) throw new Error('config not loaded — call load() first');
    return this.current;
  }

  getVersion(): number {
    return this.version;
  }

  /** Re-fetch the latest config; returns true (and notifies) if it changed. */
  async reload(): Promise<boolean> {
    const row = await repo.getActiveConfig();
    if (!row || row.version === this.version) return false;
    await this.apply(parseConfig(row.json), row.version);
    for (const listener of this.listeners) listener(this.current!);
    return true;
  }

  /** Subscribe to config changes; returns an unsubscribe function. */
  onReload(listener: (config: KdsConfig) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private async apply(config: KdsConfig, version: number): Promise<void> {
    this.current = config;
    this.version = version;
    // Keep the station catalog in sync with config (dishes are created on ingest).
    for (const s of config.stations) {
      await repo.upsertStation({
        id: s.id,
        name: s.name,
        capacity: s.capacity ?? null,
        screen: s.screen ?? null,
        outsideKitchenPlanning: s.outsideKitchenPlanning ?? false,
      });
    }
  }
}

/**
 * Seed script. Ensures the pilot config (+ stations) is in the DB, and — with
 * `--demo` — replays the journal fixtures as a demo order feed so the screens
 * have something to show without live Onslip credentials.
 *
 *   pnpm --filter @kds/api db:seed          # config only
 *   pnpm --filter @kds/api db:seed:demo     # config + replay data/
 */
import { prisma } from '../src/db/client.js';
import { loadEnv } from '../src/env.js';
import { ConfigService } from '../src/config/config-service.js';
import { IngestionService } from '../src/services/ingestion-service.js';
import { NullBroadcaster } from '../src/realtime/broadcaster.js';
import { FixtureOrderSource, defaultFixtureDataDir } from '../src/services/order-source.js';

async function main(): Promise<void> {
  const demo = process.argv.includes('--demo');
  const env = loadEnv();

  const config = new ConfigService();
  const loaded = await config.load();
  console.log(
    `✓ Config v${config.getVersion()} — ${loaded.restaurant} (${loaded.stations.length} stations)`,
  );

  if (demo) {
    const ingestion = new IngestionService(config, new NullBroadcaster());
    const source = new FixtureOrderSource(env.FIXTURE_DATA_DIR ?? defaultFixtureDataDir());
    const tickets = await source.poll();
    let ingested = 0;
    let duplicate = 0;
    let skipped = 0;
    for (const ticket of tickets) {
      const res = await ingestion.ingestTicket(ticket);
      if (res.status === 'ingested') ingested++;
      else if (res.status === 'duplicate') duplicate++;
      else skipped++;
    }
    console.log(
      `✓ Demo feed from ${tickets.length} tickets: ${ingested} ingested, ${duplicate} duplicate, ${skipped} skipped`,
    );
  }

  await prisma.$disconnect();
}

main().catch(async (err: unknown) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});

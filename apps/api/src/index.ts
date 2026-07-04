import { env } from './env.js';
import { buildServer } from './server.js';
import { prisma } from './db/client.js';
import { ConfigService } from './config/config-service.js';
import { IngestionService } from './services/ingestion-service.js';
import { StatusService } from './services/status-service.js';
import { createOrderSource } from './services/order-source.js';
import { Poller } from './services/poller.js';
import { attachRealtime } from './realtime/socket.js';
import { registerApiRoutes } from './http/routes.js';

const app = buildServer(env);
const broadcaster = attachRealtime(app, env);
const config = new ConfigService();
const ingestion = new IngestionService(config, broadcaster);
const status = new StatusService(broadcaster);
registerApiRoutes(app, { ingestion, status });
const { source, mode } = createOrderSource(env);
const poller = new Poller(source, ingestion, env.ONSLIP_POLL_SECONDS * 1000, (result) => {
  if (result.ingested) app.log.info({ ...result, mode }, 'polled orders');
});

async function main(): Promise<void> {
  try {
    await config.load();
    await app.listen({ port: env.PORT, host: env.HOST });
    app.log.info(`KDS API up — ingest mode: ${mode}`);
    poller.start();
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

async function shutdown(signal: string): Promise<void> {
  app.log.info(`${signal} received, shutting down`);
  poller.stop();
  await broadcaster.close();
  await app.close();
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

void main();

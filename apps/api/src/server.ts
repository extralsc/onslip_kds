import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import type { Env } from './env.js';

/**
 * Build the Fastify app (routes + plugins), without binding a port. Kept
 * separate from boot so tests can drive it via `app.inject()`.
 */
export function buildServer(env: Env): FastifyInstance {
  const app = Fastify({
    logger: env.NODE_ENV === 'test' ? false : { level: 'info' },
  });

  app.register(cors, {
    origin: env.CORS_ORIGINS === '*' ? true : env.CORS_ORIGINS.split(',').map((s) => s.trim()),
  });

  app.get('/health', async () => ({ status: 'ok' }));

  app.setNotFoundHandler((_req, reply) => {
    reply.code(404).send({ error: 'not_found' });
  });

  app.setErrorHandler((err: FastifyError, _req, reply) => {
    const status = err.statusCode ?? 500;
    if (status >= 500) app.log.error(err);
    reply.code(status).send({ error: err.code ?? 'internal_error', message: err.message });
  });

  return app;
}

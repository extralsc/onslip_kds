import { describe, it, expect } from 'vitest';
import { buildServer } from './server.js';
import { loadEnv } from './env.js';

describe('server', () => {
  it('responds to /health', async () => {
    const app = buildServer(loadEnv({ NODE_ENV: 'test' } as NodeJS.ProcessEnv));
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    await app.close();
  });
});

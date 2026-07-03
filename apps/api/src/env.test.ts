import { describe, it, expect } from 'vitest';
import { loadEnv, hasOnslipCredentials } from './env.js';

describe('loadEnv', () => {
  it('applies dev defaults', () => {
    const env = loadEnv({} as NodeJS.ProcessEnv);
    expect(env.PORT).toBe(8080);
    expect(env.HOST).toBe('0.0.0.0');
    expect(env.DATABASE_URL).toContain('postgresql://');
    expect(env.ONSLIP_POLL_SECONDS).toBe(5);
  });

  it('coerces numeric env and reads Onslip creds', () => {
    const env = loadEnv({
      PORT: '9000',
      ONSLIP_REALM: 'r',
      ONSLIP_KEY_ID: 'k',
      ONSLIP_KEY_SECRET: 's',
    } as unknown as NodeJS.ProcessEnv);
    expect(env.PORT).toBe(9000);
    expect(hasOnslipCredentials(env)).toBe(true);
  });

  it('reports fixture mode when Onslip creds are missing', () => {
    expect(hasOnslipCredentials(loadEnv({} as NodeJS.ProcessEnv))).toBe(false);
  });
});

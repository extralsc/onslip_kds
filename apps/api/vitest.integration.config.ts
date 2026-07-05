import { defineConfig } from 'vitest/config';

// Integration run: hits a real Postgres (pnpm db:up first). Serial to keep the
// shared database deterministic.
export default defineConfig({
  test: {
    include: ['src/**/*.integration.test.ts'],
    exclude: ['**/node_modules/**'],
    fileParallelism: false,
  },
});

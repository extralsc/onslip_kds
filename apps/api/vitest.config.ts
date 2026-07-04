import { defineConfig } from 'vitest/config';

// Default unit run: excludes *.integration.test.ts (those need a live Postgres).
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/*.integration.test.ts'],
  },
});

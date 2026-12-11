import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    environment: 'node',
    testTimeout: 20_000,
    coverage: { reporter: ['text-summary'], include: ['apps/api/src/**', 'packages/shared/src/**'] },
  },
});

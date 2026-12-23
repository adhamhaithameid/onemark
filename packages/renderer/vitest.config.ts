import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // 5 s is too short on a busy machine (onemark-7et.4.1).
    testTimeout: 30_000,
    hookTimeout: 60_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      thresholds: { lines: 60, branches: 55, functions: 60, statements: 60 },
    },
  },
});

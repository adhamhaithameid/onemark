import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    exclude: ['**/node_modules/**', 'e2e/**'],
    // 5 s is too short for a cold start on a busy machine (onemark-7et.4.1).
    // An absolute path: the mutation tests run from another folder.
    setupFiles: [fileURLToPath(new URL('test/setup.ts', import.meta.url))],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // More workers than half the cores only wait for each other.
    maxWorkers: '50%',
    coverage: { provider: 'v8', include: ['src/**/*.ts'], reporter: ['text-summary', 'json'], thresholds: { lines: 85, branches: 80, functions: 80, statements: 85 } },
  },
});

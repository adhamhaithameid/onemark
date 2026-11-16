// Runs only the spike tests: `node_modules/.bin/vitest run -c apps/web/spikes/live-view/vitest.spike.config.ts`
// Kept out of the default suite on purpose (spike code does not gate CI).
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['**/*.spike.ts'], environment: 'jsdom' },
});

// Spike-scoped Playwright config (onemark-76u.10). Run from apps/web:
//   node_modules/.bin/playwright test -c spikes/live-view/playwright.spike.config.ts
// Deliberately separate from apps/web/playwright.config.ts (that one drives
// the built app on Chromium only). This config drives the SPIKE demo page
// through the vite dev server (the spike is not part of the app build) on
// Chromium AND WebKit. The default `pnpm test` and `test:e2e` never touch it;
// the spec is named *.pw.ts so no vitest glob picks it up either.
import path from 'node:path';
import { defineConfig } from '@playwright/test';

// The demo is served by the vite dev server rooted at apps/web, where the
// node_modules with vite lives.
const WEB_ROOT = path.resolve(import.meta.dirname, '../..');

export default defineConfig({
  testDir: '.',
  testMatch: '*.pw.ts',
  timeout: 30_000,
  use: {
    baseURL: 'http://localhost:5200/',
    viewport: { width: 1280, height: 2000 }, // tall: the demo doc must sit fully inside the viewport
  },
  webServer: {
    command: 'node_modules/.bin/vite --port 5200 --strictPort',
    cwd: WEB_ROOT,
    url: 'http://localhost:5200/',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
});

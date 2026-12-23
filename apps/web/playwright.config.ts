import { defineConfig, devices } from '@playwright/test';

/** Another project on this machine can use 4173: then set `OM_E2E_PORT`. */
const port = process.env.OM_E2E_PORT ?? '4173';
const url = `http://localhost:${port}/`;

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  // WebKit shares file storage between profiles: its tests, on the desktop and
  // the phone, must not run at the same time. CI runs everything in turn.
  ...(process.env.CI ? { workers: 1 } : {}),
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: url, trace: 'retain-on-failure' },
  // The three engines behind every platform: Chromium (Windows, Android),
  // WebKit (macOS, iOS, Linux) and Gecko (Firefox on the web).
  projects: [
    { name: 'chromium', use: devices['Desktop Chrome'] },
    { name: 'webkit', use: devices['Desktop Safari'], workers: 1 },
    { name: 'firefox', use: devices['Desktop Firefox'] },
    { name: 'iphone', use: devices['iPhone 15'], testMatch: /phone|accessibility/, workers: 1 },
    { name: 'android', use: devices['Pixel 7'], testMatch: /phone|accessibility/ },
  ],
  webServer: {
    command: `pnpm exec vite preview --port ${port} --strictPort`,
    url,
    // The gate script starts the server itself and says so.
    reuseExistingServer: process.env.OM_E2E_SERVER === 'external' || !process.env.CI,
    timeout: 60_000,
  },
});

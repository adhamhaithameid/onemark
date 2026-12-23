import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: 'http://localhost:4173/', trace: 'retain-on-failure' },
  // The three engines behind every platform: Chromium (Windows, Android),
  // WebKit (macOS, iOS, Linux) and Gecko (Firefox on the web).
  projects: [
    { name: 'chromium', use: devices['Desktop Chrome'] },
    { name: 'webkit', use: devices['Desktop Safari'] },
    { name: 'firefox', use: devices['Desktop Firefox'] },
    { name: 'iphone', use: devices['iPhone 15'], testMatch: /phone|accessibility/ },
    { name: 'android', use: devices['Pixel 7'], testMatch: /phone|accessibility/ },
  ],
  webServer: {
    command: 'pnpm dev:preview',
    url: 'http://localhost:4173/',
    // The gate script starts the server itself and says so.
    reuseExistingServer: process.env.OM_E2E_SERVER === 'external' || !process.env.CI,
    timeout: 60_000,
  },
});

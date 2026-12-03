import { defineConfig, devices } from '@playwright/test';

/**
 * Boots `vite dev` (SPA + Worker + Durable Object in workerd) and drives the
 * real UI. Online tests use separate browser contexts per player, so each has
 * its own localStorage/session token — like separate phones.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5180',
    trace: 'retain-on-failure',
    ...devices['Pixel 7'],
  },
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:5180',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});

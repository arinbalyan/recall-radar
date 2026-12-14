import { defineConfig, devices } from '@playwright/test';

/**
 * Real-browser checks for the PWA. Kept out of CI by default: CI is offline and
 * has no browser binaries. Run locally with `pnpm --filter @recallradar/web
 * test:e2e` after `pnpm exec playwright install chromium`.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env['CI']),
  retries: process.env['CI'] ? 2 : 0,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:5199',
    trace: 'on-first-retry',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'pnpm exec vite --port 5199 --strictPort',
    url: 'http://localhost:5199',
    reuseExistingServer: !process.env['CI'],
    timeout: 120_000,
  },
});

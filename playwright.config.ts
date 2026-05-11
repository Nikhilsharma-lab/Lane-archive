import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  // 60s per-test timeout (Playwright default is 30s). Auth Arc Group A
  // composition (2026-05-08) surfaced that several D-arc tests run at
  // the 30s edge under Turbopack cold-start + parallel-worker pressure
  // (d1 happy-remove, d2 transfer success). 60s gives breathing room
  // without masking real perf regressions; individual slow test paths
  // can still self-flag via `test.setTimeout()`.
  timeout: 60000,
  globalSetup: './e2e/global-setup.ts',
  globalTeardown: './e2e/global-teardown.ts',
  // 'list' first so per-test pass/fail streams to terminal during the run;
  // 'html' second so the full report is written to disk for CI artifact upload.
  reporter: [['list'], ['html']],
  use: {
    baseURL: process.env.BASE_URL || 'http://localhost:3000',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:3000',
    reuseExistingServer: !process.env.CI,
  },
})

import { defineConfig, devices } from "@playwright/test";

// Slim Playwright config for the post-deploy preview smoke check (issue #86).
//
// Differences from playwright.config.ts:
// - No webServer block — we point at a remote Vercel preview URL via BASE_URL.
// - No globalSetup — preview smoke is unauthenticated; nothing to seed.
// - Only loads e2e/preview-smoke.spec.ts; the full e2e suite stays on the
//   local-dev config.
//
// BASE_URL is required at runtime (set by the workflow from the
// deployment_status payload). Failing fast if it's missing surfaces
// configuration errors clearly instead of silently smoke-testing localhost.

const BASE_URL = process.env.BASE_URL;

if (!BASE_URL) {
  throw new Error(
    "[playwright.preview] BASE_URL is required. Set it to the Vercel preview URL."
  );
}

export default defineConfig({
  testDir: "./e2e",
  testMatch: /preview-smoke\.spec\.ts$/,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: [["list"], ["html"]],
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});

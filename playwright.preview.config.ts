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

// Vercel Deployment Protection bypass for CI. When the project has
// "Vercel Authentication" turned on for previews (default for paid teams),
// requests to the preview URL get redirected to Vercel's SSO. The bypass
// secret is the documented escape hatch for CI bots:
// https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation
//
// Generate via: Vercel project → Settings → Deployment Protection →
// "Protection Bypass for Automation" → "Generate Secret". Copy to GitHub
// Actions secret VERCEL_AUTOMATION_BYPASS_SECRET. Without it, preview-smoke
// will fail every run with a Vercel SSO page instead of Lane content.
//
// We always send the header (no-op when protection is off, required when on).
const BYPASS_SECRET = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;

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
    extraHTTPHeaders: BYPASS_SECRET
      ? { "x-vercel-protection-bypass": BYPASS_SECRET }
      : undefined,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});

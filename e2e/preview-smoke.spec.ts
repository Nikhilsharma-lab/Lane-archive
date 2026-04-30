// Post-deploy smoke check against a Vercel preview URL (issue #86).
//
// Runs from .github/workflows/preview-smoke.yml when Vercel reports a
// successful preview deployment via the `deployment_status` event. The
// workflow sets BASE_URL to deployment_status.target_url (the preview's
// vercel.app domain) before invoking Playwright with
// playwright.preview.config.ts.
//
// Scope is deliberately narrow:
// - homepage responds (server up, middleware running)
// - /login renders the distinctive sign-in copy (route + components wired)
//
// This complements — does not duplicate — the local-dev e2e/smoke.spec.ts.
// The local smoke proves the build + dev server work; this preview smoke
// proves the actual deployed preview can serve traffic with its real env.

import { test, expect } from "@playwright/test";

test("preview homepage responds without server error", async ({ page }) => {
  const response = await page.goto("/");
  expect(response, "page.goto returned no response").not.toBeNull();
  expect(
    response!.status(),
    "preview homepage server-side response"
  ).toBeLessThan(500);
});

test("preview /login renders the sign-in card", async ({ page }) => {
  await page.goto("/login");

  await expect(
    page.getByText("Sign in to your workspace"),
    "preview login page card description"
  ).toBeVisible();

  await expect(
    page.locator("input#email"),
    "preview login form email input"
  ).toBeVisible();
});

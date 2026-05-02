/**
 * D5 — /signup spec compliance + recovery Playwright spec.
 *
 * Three states per D5 Commit 1 + fix-forward scope (spec §5):
 *   A — new email signup: form submit → /dashboard redirect →
 *       auth.signup.succeeded audit event recorded
 *   B — email already registered (Q-D5-1 strict alignment): spec
 *       error "An account with this email already exists." + Sign in
 *       link visible, no redirect (NOT auto-sign-in)
 *   C — recovery pre-fill (Q-D5-5 B + latent C1 middleware fix):
 *       ghost user with metadata stash → /signup?recovery=needs_setup
 *       → form pre-filled with pending_full_name + pending_org_name
 *
 * State C is architecturally interesting: it exercises the full
 * ensureBootstrapped flow + the latent C1 middleware redirect-loop
 * fix from D5 Commit 1. If State C passes, the spec §5.6 recovery
 * story is validated end-to-end in CI.
 *
 * Architecture: per-test fresh state. Each test creates its own
 * users + cleans up via cleanupTestUser. State A's user is created
 * via the actual signup flow (admin.listUsers + filter to find them
 * for cleanup). State B's user is pre-created via createTestUser.
 * State C's user is a "ghost" — created with metadata stash but no
 * profile (lets ensureBootstrapped's recovery path engage).
 */

import { test, expect } from "@playwright/test";
import { db } from "@/db";
import { auditLog, profiles } from "@/db/schema";
import { desc, eq } from "drizzle-orm";
import { randomBytes } from "crypto";
import {
  createTestUser,
  createTestWorkspace,
  cleanupTestUser,
  signIn,
} from "./helpers/test-fixtures";
import { waitForEmail } from "./helpers/email";

function suffixedEmail(state: string): string {
  return `e2e-d5-${state}-${randomBytes(4).toString("hex")}@e2e.lane.test`;
}

test.describe("D5 — /signup spec compliance + recovery", () => {
  test("State A — new email signup creates user + workspace + audit event", async ({ page }) => {
    const email = suffixedEmail("stateA");
    const password = randomBytes(16).toString("hex");
    const fullName = "D5 State A User";
    const orgName = "D5 State A Workspace";

    let createdUserId: string | null = null;

    try {
      await page.goto("/signup");
      await page.fill('input[name="fullName"]', fullName);
      await page.fill('input[name="orgName"]', orgName);
      await page.fill('input[name="email"]', email);
      await page.fill('input[name="password"]', password);
      await page.click('button[type="submit"]');

      // Action redirects to /dashboard on success after bootstrap
      await page.waitForURL(/\/dashboard/, { timeout: 15000 });

      // Find the created user via Drizzle profile lookup (more reliable
      // than admin.listUsers which paginates and might miss the just-
      // created user if Lane Dev has > 50 accumulated users). The action's
      // bootstrap RPC inserts a profile row at id = user_id, so we can
      // recover the auth.users.id via profiles.email lookup.
      const [createdProfile] = await db
        .select({ id: profiles.id })
        .from(profiles)
        .where(eq(profiles.email, email));
      expect(createdProfile, `created profile for ${email} should exist`).toBeDefined();
      createdUserId = createdProfile!.id;

      // auth.signup.succeeded audit event recorded with email_domain
      const auditRows = await db
        .select()
        .from(auditLog)
        .where(eq(auditLog.eventType, "auth.signup.succeeded"))
        .orderBy(desc(auditLog.createdAt))
        .limit(10);
      const ourAudit = auditRows.find(
        (r) =>
          (r.eventData as { user_id?: string })?.user_id === createdUserId,
      );
      expect(ourAudit, "auth.signup.succeeded audit row").toBeDefined();
      const eventData = ourAudit!.eventData as Record<string, unknown>;
      expect(eventData.email_domain).toBe("e2e.lane.test");
      expect(eventData.workspace_id).toBeDefined();

      // E1: signup_notification email captured (gated on
      // ENABLE_TEST_EMAIL_CAPTURE + LANE_FOUNDER_EMAIL — same pattern as
      // d2-ownership test#3 for ownership_transferred capture).
      // If LANE_FOUNDER_EMAIL is unset, the wrapper no-ops with a
      // console.log on the dev server side; nothing to assert here.
      const founderEmail = process.env.LANE_FOUNDER_EMAIL;
      if (
        process.env.ENABLE_TEST_EMAIL_CAPTURE !== "true" ||
        !founderEmail
      ) {
        console.warn(
          "[d5 State A] ENABLE_TEST_EMAIL_CAPTURE or LANE_FOUNDER_EMAIL not set. " +
            "Skipping signup_notification email assertion. " +
            "Local: add both to .env.local. CI: verify e2e job env block.",
        );
      } else {
        const captured = await waitForEmail(founderEmail, { timeoutMs: 10000 });
        expect(captured.template_name).toBe("signup_notification");
        expect(captured.subject).toContain(email);
        expect(captured.subject).toContain(orgName);
        expect(captured.body_html).toContain(fullName);
        expect(captured.body_html).toContain(email);
        expect(captured.body_html).toContain(orgName);
      }
    } finally {
      if (createdUserId) await cleanupTestUser(createdUserId);
    }
  });

  test("State B — email already registered: spec error + Sign in link, no redirect (Q-D5-1)", async ({ page }) => {
    const existing = await createTestUser({ fullName: "D5 State B Existing" });
    await createTestWorkspace(existing.user.id, {
      orgName: "D5 State B Existing Workspace",
      fullName: "D5 State B Existing",
      email: existing.user.email,
    });

    try {
      await page.goto("/signup");
      await page.fill('input[name="fullName"]', "Different Name");
      await page.fill('input[name="orgName"]', "Different Workspace");
      await page.fill('input[name="email"]', existing.user.email);
      await page.fill(
        'input[name="password"]',
        randomBytes(16).toString("hex"),
      );
      await page.click('button[type="submit"]');

      // Spec error visible (verbatim §5.5 row 1)
      await expect(
        page.getByText("An account with this email already exists."),
      ).toBeVisible({ timeout: 15000 });

      // Sign in link inline within the error alert (errorCode-driven render)
      const signInLink = page
        .getByRole("link", { name: "Sign in" })
        .first();
      await expect(signInLink).toBeVisible();
      await expect(signInLink).toHaveAttribute("href", "/login");

      // Stayed on /signup (no redirect; NOT auto-sign-in per Q-D5-1)
      await expect(page).toHaveURL(/\/signup/);
    } finally {
      await cleanupTestUser(existing.user.id);
    }
  });

  test("State C — recovery pre-fill from raw_user_meta_data (Q-D5-5 B + C1 middleware fix)", async ({ page }) => {
    // Ghost user: auth.users + metadata stash, NO profile/workspace_members.
    // This is the state ensureBootstrapped recovers (or, in edge cases,
    // surfaces the recovery banner with metadata still readable).
    const stashFullName = "D5 State C Pending Name";
    const stashOrgName = "D5 State C Pending Workspace";
    const ghost = await createTestUser({
      fullName: stashFullName,
      metadata: {
        pending_full_name: stashFullName,
        pending_org_name: stashOrgName,
      },
    });

    try {
      // Sign in via /login. Dashboard layout calls ensureBootstrapped:
      //   - Fast path: workspace_members empty (this user has none)
      //   - Slow path: read metadata → re-run bootstrap → success
      // User lands on /dashboard with auto-bootstrapped workspace.
      await signIn(page, ghost.user.email, ghost.password);

      // Navigate directly to /signup?recovery=needs_setup. This URL is
      // reachable for authenticated users per the latent-C1 middleware
      // fix shipped in D5 Commit 1 (without the fix, middleware would
      // bounce to /dashboard, breaking this test).
      await page.goto("/signup?recovery=needs_setup");

      // Server component reads user.user_metadata and pre-fills inputs
      const fullNameInput = page.locator('input[name="fullName"]');
      const orgNameInput = page.locator('input[name="orgName"]');
      await expect(fullNameInput).toHaveValue(stashFullName);
      await expect(orgNameInput).toHaveValue(stashOrgName);

      // Recovery banner — copy varies based on whether prefill present.
      // With both fields prefilled, banner shows "We saved your details
      // from earlier. Confirm or edit before completing setup."
      await expect(
        page.getByText(/saved your details from earlier/i),
      ).toBeVisible();
    } finally {
      await cleanupTestUser(ghost.user.id);
    }
  });
});

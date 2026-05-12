/**
 * Auth Arc Group C — Forgot/reset password full-chain e2e.
 *
 * Three tests per spec §5.6 + Step 6 brief:
 *   Test 1 — Happy chain: /login → "Forgot password?" → /forgot-password
 *     → submit email → waitForEmail captures recovery email → extract
 *     action_link → navigate (Supabase /verify → /auth/callback →
 *     /reset-password) → submit new password → /login?recovery=success
 *     → sign in with new password → /dashboard or /onboarding (either
 *     fine; Group A's needs_completion redirect handles bootstrap state).
 *   Test 2 — Invalid token error state: navigate directly to
 *     /reset-password without a recovery session → Q-AUTH-10 server-side
 *     pre-validation renders InvalidResetTokenState with link back.
 *   Test 3 — Weak password rejection (server-side): drive recovery flow
 *     to /reset-password, then submit < 8-char password (bypassing
 *     HTML5 minLength to exercise Lane's server-side validation).
 *
 * Architecture: per-test fresh state. Uses createTestUser fixture
 * (admin.createUser path) + waitForEmail + ENABLE_TEST_EMAIL_CAPTURE
 * env (CI sets per e2e job; .env.local locally).
 */

import { test, expect } from "@playwright/test";
import { randomBytes } from "crypto";
import { createTestUser, cleanupTestUser } from "./helpers/test-fixtures";
import { waitForEmail } from "./helpers/email";

function extractActionLink(bodyHtml: string): string | null {
  // forgotPasswordEmail uses the button() helper which emits
  // <a href="${href}" ...>. The href is the action_link from
  // admin.generateLink — a Supabase /auth/v1/verify URL.
  const match = bodyHtml.match(/href="([^"]*\/verify[^"]*)"/);
  return match ? match[1] : null;
}

test.describe("Auth Arc Group C — forgot/reset password full chain", () => {
  test("Test 1 — Happy chain: /login → /forgot-password → email → /reset-password → /login?recovery=success → sign in", async ({
    page,
  }) => {
    const user = await createTestUser({ fullName: "Auth Recovery Test 1" });
    const newPassword = randomBytes(16).toString("hex");

    try {
      // ─── /login → click "Forgot password?" ───────────────────────
      await page.goto("/login");
      await page.click('a:has-text("Forgot password?")');
      await page.waitForURL(/\/forgot-password/, { timeout: 30000 });

      // ─── Submit email + verify always-redirect to ?sent=1 ────────
      await page.fill('input[name="email"]', user.user.email);
      await page.click('button[type="submit"]');
      await page.waitForURL(/\/forgot-password\?sent=1/, { timeout: 30000 });
      await expect(
        page.getByText(/we sent you a reset email/i),
      ).toBeVisible();

      // ─── Capture recovery email via sent_emails ──────────────────
      const recoveryEmail = await waitForEmail(user.user.email, {
        timeoutMs: 15000,
      });
      expect(recoveryEmail.template_name).toBe("forgot_password");
      expect(recoveryEmail.subject).toBe("Reset your Lane password");

      // ─── Extract action_link + navigate (Supabase /verify →
      //     /auth/callback → /reset-password) ─────────────────────────
      const actionLink = extractActionLink(recoveryEmail.body_html);
      expect(actionLink, "recovery email contains verify action_link").not.toBeNull();
      await page.goto(actionLink!);
      await page.waitForURL(/\/reset-password/, { timeout: 30000 });

      // ─── Submit new password ─────────────────────────────────────
      await page.fill('input[name="newPassword"]', newPassword);
      await page.fill('input[name="confirmPassword"]', newPassword);
      await page.click('button[type="submit"]');
      await page.waitForURL(/\/login\?recovery=success/, { timeout: 30000 });
      await expect(
        page.getByText(/Password reset complete/i),
      ).toBeVisible();

      // ─── Sign in with new password ───────────────────────────────
      await page.fill('input[name="email"]', user.user.email);
      await page.fill('input[name="password"]', newPassword);
      await page.click('button[type="submit"]');
      // Group A's needs_completion redirect may bounce /dashboard →
      // /onboarding; either is fine — both indicate sign-in succeeded
      // with the new password.
      await page.waitForURL(/\/(dashboard|onboarding)/, { timeout: 30000 });
      expect(page.url()).toMatch(/\/(dashboard|onboarding)/);
    } finally {
      await cleanupTestUser(user.user.id);
    }
  });

  test("Test 2 — Invalid token error state: navigate to /reset-password without recovery session", async ({
    page,
  }) => {
    // No session setup — direct navigation. Q-AUTH-10's server-side
    // pre-validation (supabase.auth.getUser → null) renders the
    // InvalidResetTokenState fallback.
    await page.goto("/reset-password");
    await expect(
      page.getByText(/Reset link invalid or expired/i),
    ).toBeVisible({ timeout: 15000 });
    await expect(
      page.getByRole("link", { name: /Request new reset email/i }),
    ).toBeVisible();
    // Form should NOT render
    await expect(page.locator('input[name="newPassword"]')).toHaveCount(0);
  });

  test("Test 3 — Weak password rejection: server-side validation catches < 8 chars (HTML5 bypass)", async ({
    page,
  }) => {
    const user = await createTestUser({ fullName: "Auth Recovery Test 3" });

    try {
      // Setup: drive recovery flow to land on /reset-password with session
      await page.goto("/forgot-password");
      await page.fill('input[name="email"]', user.user.email);
      await page.click('button[type="submit"]');
      await page.waitForURL(/\/forgot-password\?sent=1/, { timeout: 30000 });

      const recoveryEmail = await waitForEmail(user.user.email, {
        timeoutMs: 15000,
      });
      const actionLink = extractActionLink(recoveryEmail.body_html);
      expect(actionLink).not.toBeNull();
      await page.goto(actionLink!);
      await page.waitForURL(/\/reset-password/, { timeout: 30000 });

      // Fill with 7-char password (server-side validation should catch).
      // HTML5 minLength=8 normally blocks form submission entirely; bypass
      // by removing the attribute so the action layer's check fires.
      await page.fill('input[name="newPassword"]', "short7c");
      await page.fill('input[name="confirmPassword"]', "short7c");
      await page.evaluate(() => {
        document
          .querySelectorAll('input[minlength]')
          .forEach((el) => el.removeAttribute("minlength"));
      });
      await page.click('button[type="submit"]');

      // Server returns error shape → form re-renders with inline error.
      // URL should NOT have changed (no redirect on validation error).
      await expect(
        page.getByText(/at least 8 characters/i),
      ).toBeVisible({ timeout: 15000 });
      expect(page.url()).toContain("/reset-password");
    } finally {
      await cleanupTestUser(user.user.id);
    }
  });
});

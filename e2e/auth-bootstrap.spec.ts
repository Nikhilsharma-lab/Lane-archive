/**
 * Auth Arc Group A — onboarding bootstrap e2e regression.
 *
 * Two tests per Auth Arc spec §4.5 + Step 10 brief:
 *   Test 1 — Happy path: signup with fresh email → workspace_members
 *     row created (onboarded_at NULL post-bootstrap) → manual UPDATE
 *     onboarded_at = NOW() (simulates markOnboardingComplete) →
 *     /dashboard reachable. Verifies the full FK chain works post-
 *     Group-A: signup → bootstrap → ensureBootstrapped "ok" branch.
 *   Test 2 — needs_completion regression: createTestWorkspace with
 *     skipOnboarded:true (workspace_members exists + onboarded_at
 *     NULL) → sign in → assert layout redirects to /onboarding (with
 *     ?recovery=needs_completion search param). Verifies Step 6's
 *     ensureBootstrapped extension surfaces stuck-account state via
 *     visible redirect rather than infinite-loop.
 *
 * Architecture: per-test fresh state. Test 1 drives the actual
 * signup form (mirrors d5-signup.spec.ts State A pattern); Test 2
 * uses the test-fixture helpers with the new skipOnboarded:true
 * opt-out (Auth Arc Group A Step 10 Path C).
 */

import { test, expect } from "@playwright/test";
import { db } from "@/db";
import { profiles, workspaceMembers } from "@/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { randomBytes } from "crypto";
import {
  createTestUser,
  createTestWorkspace,
  cleanupTestUser,
  signIn,
} from "./helpers/test-fixtures";

function suffixedEmail(slot: string): string {
  return `e2e-auth-bootstrap-${slot}-${randomBytes(4).toString("hex")}@e2e.lane.test`;
}

test.describe("Auth Arc Group A — onboarding bootstrap", () => {
  test("Test 1 — Happy path: signup → bootstrap → markOnboardingComplete simulation → /dashboard reachable", async ({
    page,
  }) => {
    const email = suffixedEmail("test1");
    const password = randomBytes(16).toString("hex");
    const fullName = "Auth Bootstrap Test 1";
    const orgName = "Auth Bootstrap Test 1 Workspace";

    let createdUserId: string | null = null;

    try {
      // ─── Drive signup form ───────────────────────────────────────
      await page.goto("/signup");
      await page.fill('input[name="fullName"]', fullName);
      await page.fill('input[name="orgName"]', orgName);
      await page.fill('input[name="email"]', email);
      await page.fill('input[name="password"]', password);
      await page.click('button[type="submit"]');

      // Auth Arc Group A flow: action redirects to /dashboard;
      // layout's ensureBootstrapped sees workspace_members row +
      // onboarded_at NULL → re-routes to /onboarding via
      // needs_completion. Final settled URL: /onboarding.
      // 30s timeout (vs 15s) tolerates Turbopack cold-start when
      // running in parallel with other specs (compiles /signup +
      // /dashboard + /onboarding routes on first hit; total > 15s
      // observed at ~15.1s in isolation, more under parallel load).
      await page.waitForURL(/\/onboarding/, { timeout: 30000 });

      // ─── Verify workspace_members row created (post-bootstrap) ───
      const [createdProfile] = await db
        .select({ id: profiles.id })
        .from(profiles)
        .where(eq(profiles.email, email));
      expect(
        createdProfile,
        `created profile for ${email} should exist`,
      ).toBeDefined();
      createdUserId = createdProfile!.id;

      const [membership] = await db
        .select({
          workspaceId: workspaceMembers.workspaceId,
          onboardedAt: workspaceMembers.onboardedAt,
        })
        .from(workspaceMembers)
        .where(eq(workspaceMembers.userId, createdUserId));

      expect(
        membership,
        "workspace_members row created for new signup",
      ).toBeDefined();
      // onboarded_at NULL is the expected post-bootstrap state —
      // markOnboardingComplete sets it at the end of the /onboarding
      // flow. Pre-Group-A this state was unread; post-Group-A
      // ensureBootstrapped surfaces it via needs_completion (which
      // produced the /onboarding redirect we just observed above).
      expect(membership!.onboardedAt).toBeNull();

      // ─── Simulate markOnboardingComplete ─────────────────────────
      // The actual /onboarding flow drives persona selection + sample
      // team seed + markOnboardingComplete. For this regression we
      // exercise the post-completion state directly so the test
      // stays focused on the bootstrap + ensureBootstrapped contract
      // rather than the full /onboarding UI flow (covered by other
      // tests + manual QA).
      await db
        .update(workspaceMembers)
        .set({ onboardedAt: sql`now()` })
        .where(
          and(
            eq(workspaceMembers.userId, createdUserId),
            eq(workspaceMembers.workspaceId, membership!.workspaceId),
          ),
        );

      // ─── Verify /dashboard reachable after onboarding ────────────
      await page.goto("/dashboard");
      await page.waitForURL(/\/dashboard/, { timeout: 15000 });
      // Sanity: dashboard rendered (not a redirect bounce). The page
      // body should contain something dashboard-y; at minimum the
      // URL should NOT have bounced back to /onboarding.
      expect(page.url()).toContain("/dashboard");
      expect(page.url()).not.toContain("/onboarding");
    } finally {
      if (createdUserId) await cleanupTestUser(createdUserId);
    }
  });

  test("Test 2 — needs_completion regression: workspace_members exists + onboarded_at NULL → /onboarding redirect", async ({
    page,
  }) => {
    // Setup: real auth user + workspace fixture with skipOnboarded:true
    // so workspace_members.onboarded_at stays NULL. Mirrors the
    // post-Group-A "stuck account" state (F1+F2 loop pre-Group-A;
    // visible redirect post-Group-A per Step 6).
    const user = await createTestUser({
      fullName: "Auth Bootstrap Test 2",
    });
    const workspace = await createTestWorkspace(user.user.id, {
      orgName: "Auth Bootstrap Test 2 Workspace",
      fullName: "Auth Bootstrap Test 2",
      email: user.user.email,
      skipOnboarded: true, // Path C opt-out — explicit needs_completion state
    });

    try {
      // Verify pre-condition: workspace_members.onboarded_at IS NULL
      // (canon-16 sub-class A guard — if helper's skipOnboarded
      // semantics ever change, this test surfaces it).
      const [pre] = await db
        .select({ onboardedAt: workspaceMembers.onboardedAt })
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.userId, user.user.id),
            eq(workspaceMembers.workspaceId, workspace.orgId),
          ),
        );
      expect(pre.onboardedAt).toBeNull();

      // Sign in — signIn helper navigates to /dashboard by default,
      // which is exactly the path we want to observe being intercepted.
      // The default expectedUrl in signIn is /dashboard, but
      // post-Group-A the layout redirects to /onboarding for
      // needs_completion. Override the expected URL to /onboarding so
      // signIn's waitForURL observes the actual settled URL.
      await signIn(
        page,
        user.user.email,
        user.password,
        /\/onboarding/,
      );

      // Verify the redirect carried the recovery search param so the
      // /onboarding page (or future banner) can render appropriate UX.
      expect(page.url()).toContain("/onboarding");
      expect(page.url()).toContain("recovery=needs_completion");
    } finally {
      await cleanupTestUser(user.user.id);
    }
  });
});

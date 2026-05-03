/**
 * D4 — /invite/[token] page-level pre-detection Playwright spec.
 *
 * Four paths per D4 Commit 1 scope (spec §7):
 *   A — new user (signed-out + invite to fresh email): InviteSignupForm
 *       renders with email pre-filled and readOnly, helper text visible
 *   B — existing Lane user (signed-in user with their own workspace +
 *       invite to that user's email): InviteBlockedExistingAccount
 *       renders with spec §7.3 body verbatim, both workspace names
 *       visible, 3 resolution options enumerated
 *   C — email mismatch (signed-in user A + invite to email B):
 *       InviteEmailMismatch renders with both emails visible + Sign
 *       out CTA
 *   D — expired invite (any state): expired Alert + "Sign in instead"
 *       fallback link
 *
 * Path A doesn't actually submit the form (would create real auth user
 * needing extra cleanup; D5's State A covers full submit + redirect).
 * Path A here verifies render only.
 *
 * Architecture: per-test fresh users via createTestUser. Inviter +
 * inviting workspace shared in beforeEach. Path B + C create extra
 * users (existing/session) that get cleaned up per-test.
 */

import { test, expect } from "@playwright/test";
import { db } from "@/db";
import {
  auditLog,
  invites,
  profiles,
  workspaceMembers,
} from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { randomBytes } from "crypto";
import {
  createTestUser,
  createTestWorkspace,
  createTestInvite,
  cleanupTestUser,
  signIn,
  type TestUser,
  type TestWorkspace,
} from "./helpers/test-fixtures";

function inviteEmail(suffix: string): string {
  return `e2e-d4-${suffix}-${randomBytes(4).toString("hex")}@e2e.lane.test`;
}

test.describe("D4 — /invite/[token] page-level pre-detection", () => {
  let inviter: TestUser;
  let inviterWorkspace: TestWorkspace;

  test.beforeEach(async () => {
    inviter = await createTestUser({ fullName: "D4 Inviter" });
    inviterWorkspace = await createTestWorkspace(inviter.user.id, {
      orgName: "D4 Inviter Workspace",
      fullName: "D4 Inviter",
      email: inviter.user.email,
      structuralRole: "owner",
      functionalRole: "lead",
    });
  });

  test.afterEach(async () => {
    await cleanupTestUser(inviter.user.id);
  });

  test("Path A — new user (signed-out): InviteSignupForm renders with readOnly email", async ({ page }) => {
    const email = inviteEmail("pathA");
    const { token } = await createTestInvite({
      workspaceId: inviterWorkspace.orgId,
      email,
      role: "designer",
      invitedById: inviter.user.id,
    });

    // Sign-out is the default state for a fresh browser context
    await page.goto(`/invite/${token}`);

    // InviteSignupForm renders (form fields visible)
    await expect(page.getByLabel("Full name")).toBeVisible();
    await expect(page.getByLabel("Password")).toBeVisible();

    // Email Input pre-filled with invite email and readOnly per §7.2
    const emailInput = page.getByLabel("Email");
    await expect(emailInput).toHaveValue(email);
    await expect(emailInput).toHaveAttribute("readonly", "");

    // Helper text "Email is locked to the invited address." visible
    await expect(
      page.getByText("Email is locked to the invited address."),
    ).toBeVisible();
  });

  test("Path A FULL — new user submits invite-accept form, lands on /dashboard, audit fires (G7+G8)", async ({ page }) => {
    // F1 d4-batch G7+G8: §7.2 full submit flow + invite.accept.succeeded
    // audit. Replaces deferred D4 close note ("D5 State A covers full
    // submit + redirect"); §7.2's specific submit-via-invite-token flow
    // is materially different from D5's signup-from-scratch and warrants
    // independent end-to-end verification.
    const email = inviteEmail("pathA-full");
    const password = `Pa${randomBytes(8).toString("hex")}1!`; // 8+ chars + uppercase + number + special
    const { id: inviteId, token } = await createTestInvite({
      workspaceId: inviterWorkspace.orgId,
      email,
      role: "designer",
      invitedById: inviter.user.id,
    });

    let createdUserId: string | null = null;
    try {
      // Sign-out is the default state for a fresh browser context
      await page.goto(`/invite/${token}`);

      // G7: form renders (preserved from Path A render-only test)
      await expect(page.getByLabel("Full name")).toBeVisible();
      await expect(page.getByLabel("Email")).toHaveValue(email);

      // G7: full submit flow.
      // Submit button text interpolates orgName: "Join {orgName}".
      // Per beforeEach orgName = "D4 Inviter Workspace".
      await page.fill("input#invite-fullName", "D4 Path A Full Invitee");
      await page.fill("input#invite-password", password);
      await page.click('button[type="submit"]:has-text("Join")');

      // G7: post-submit redirect to /dashboard. acceptInvite does:
      // signUp → signInWithPassword → acceptInviteMembership RPC →
      // audit insert → revalidatePath → redirect. Total round-trip
      // can take 5-10s; 20s timeout for CI headroom (D5 State A uses
      // 15s; this path has more DB writes).
      await page.waitForURL(/\/dashboard/, { timeout: 20000 });

      // G7 Write 1: profiles row exists for new email
      const newProfiles = await db
        .select()
        .from(profiles)
        .where(eq(profiles.email, email));
      expect(newProfiles).toHaveLength(1);
      const newProfile = newProfiles[0];
      createdUserId = newProfile.id;

      // G7 Write 2: workspace_members row created with invited role
      const memberships = await db
        .select()
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.userId, newProfile.id),
            eq(workspaceMembers.workspaceId, inviterWorkspace.orgId),
          ),
        );
      expect(memberships).toHaveLength(1);
      // accept_invite_membership RPC writes role='member' on workspace_
      // members per migration 0011 § 4.1.2; the functional role
      // ('designer') is stored on profiles.role, not workspace_members.
      expect(memberships[0].role).toBe("member");
      expect(newProfile.role).toBe("designer");

      // G7 Write 3: invites row updated with acceptedAt
      const acceptedInvites = await db
        .select()
        .from(invites)
        .where(eq(invites.id, inviteId));
      expect(acceptedInvites).toHaveLength(1);
      expect(acceptedInvites[0].acceptedAt).not.toBeNull();

      // G8 Write 4: invite.accept.succeeded audit event (G7-A path —
      // emission added in this batch at app/actions/invites.ts).
      // Single-event-per-call policy (C2/C3/C4 codification); .attempted
      // variant intentionally omitted per documented spec drift.
      const auditRows = await db
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.workspaceId, inviterWorkspace.orgId),
            eq(auditLog.eventType, "invite.accept.succeeded"),
            eq(auditLog.actorUserId, newProfile.id),
          ),
        );
      expect(auditRows).toHaveLength(1);
      expect(auditRows[0].eventData).toMatchObject({
        invite_email: email,
        functional_role: "designer",
      });
    } finally {
      // Cleanup ordering: audit_log rows reference workspace; cleanupTest
      // User cascades workspace_members + project_members via profile
      // delete, but does NOT cascade audit_log. Drop audit rows first to
      // avoid leaving orphaned audit referencing the cleaned-up workspace.
      // (FK isn't enforced ON DELETE CASCADE on audit_log; explicit
      // cleanup for hygiene + future-proofing if FK is tightened.)
      if (createdUserId) {
        await db
          .delete(auditLog)
          .where(eq(auditLog.actorUserId, createdUserId));
        await cleanupTestUser(createdUserId);
      }
    }
  });

  // F1 d4-batch G16 deferral note: §7.3 invite.accept.blocked_duplicate_user
  // audit event NOT asserted here. Sub-path B detection is page-render-time
  // (not action-call-time); audit emission would require either page-level
  // emission (unusual pattern — Lane's audit emissions live in server actions,
  // not server components) or a different scenario covering action-level
  // duplicate detection (signed-out user submits form with already-registered
  // email → acceptInvite hits "already registered" BLOCK path). Deferred to
  // pre-launch triage where the architectural choice can be made with full
  // context. Path B test below verifies the blocked-render UI only.
  test("Path B — existing Lane user blocked (spec §7.3 Philosophy A)", async ({ page }) => {
    const existing = await createTestUser({ fullName: "D4 Existing" });
    const existingWorkspace = await createTestWorkspace(existing.user.id, {
      orgName: "D4 Existing Workspace",
      fullName: "D4 Existing",
      email: existing.user.email,
      structuralRole: "owner",
      functionalRole: "lead",
    });

    // Invite the existing user's email from the inviter's (different) workspace
    const { token } = await createTestInvite({
      workspaceId: inviterWorkspace.orgId,
      email: existing.user.email,
      role: "designer",
      invitedById: inviter.user.id,
    });

    try {
      await signIn(page, existing.user.email, existing.password);
      await page.goto(`/invite/${token}`);

      // InviteBlockedExistingAccount renders (spec §7.3 verbatim).
      // Use .first() because "You already have a Lane account" appears
      // in both AlertTitle AND body paragraph (Playwright strict mode
      // requires single-element matches).
      await expect(
        page.getByText("You already have a Lane account").first(),
      ).toBeVisible();

      // Existing workspace name visible (in body paragraph).
      // Note: existingWorkspace var is unused in render; accept-cleanup
      // happens via cleanupTestUser. Workspace name comes from the
      // user's profile.orgId → organizations.name lookup in page.tsx.
      void existingWorkspace;
      await expect(
        page.getByText("D4 Existing Workspace").first(),
      ).toBeVisible();

      // New (inviting) workspace name visible (page.tsx interpolates
      // invite.orgName, which D4 InviteBlockedExistingAccount renders
      // in body and the Card header above it shows separately)
      await expect(
        page.getByText("D4 Inviter Workspace").first(),
      ).toBeVisible();

      // 3 resolution options enumerated
      await expect(
        page.getByText(/Leave your current workspace/i),
      ).toBeVisible();
      await expect(
        page.getByText(/different email address/i),
      ).toBeVisible();
      await expect(
        page.getByText(/invite you at a different email/i),
      ).toBeVisible();

      // Support email link
      await expect(page.getByText(/support@lane\.app/i)).toBeVisible();
    } finally {
      await cleanupTestUser(existing.user.id);
    }
  });

  test("Path C — email mismatch with sign-out CTA (spec §7.4)", async ({ page }) => {
    const sessionUser = await createTestUser({ fullName: "D4 Session" });
    await createTestWorkspace(sessionUser.user.id, {
      orgName: "D4 Session Workspace",
      fullName: "D4 Session",
      email: sessionUser.user.email,
    });

    // Invite a DIFFERENT email (not sessionUser.email) — that's the mismatch
    const inviteTargetEmail = inviteEmail("pathC");
    const { token } = await createTestInvite({
      workspaceId: inviterWorkspace.orgId,
      email: inviteTargetEmail,
      role: "designer",
      invitedById: inviter.user.id,
    });

    try {
      await signIn(page, sessionUser.user.email, sessionUser.password);
      await page.goto(`/invite/${token}`);

      // InviteEmailMismatch renders (spec §7.4 verbatim)
      await expect(page.getByText("Wrong email signed in")).toBeVisible();

      // Both emails visible. Use .first() — invite email appears in two
      // <strong> tags in the InviteEmailMismatch component body
      // ("This invite was for X" + "sign up with X to accept").
      await expect(page.getByText(inviteTargetEmail).first()).toBeVisible();
      await expect(page.getByText(sessionUser.user.email).first()).toBeVisible();

      // Sign out button (CTA per spec §7.4)
      await expect(
        page.getByRole("button", { name: "Sign out" }),
      ).toBeVisible();

      // Spec §7.4 prompt phrasing
      await expect(page.getByText(/sign up with/i)).toBeVisible();

      // F1 d4-batch G14: §7.4 Sign-out click + post-render verification.
      // InviteEmailMismatch.handleSignOut calls supabase.auth.signOut()
      // then router.refresh() — does NOT redirect to /login. After refresh
      // the server component re-renders /invite/[token] with no session
      // and falls through to InviteSignupForm (Sub-path A). G14 verifies
      // (a) the sign-out completes (button transitions out of pending) +
      // (b) the page transitions to InviteSignupForm + (c) session is
      // genuinely cleared (protected route bounces to /login).
      await page.getByRole("button", { name: "Sign out" }).click();

      // After router.refresh, InviteSignupForm renders. The Email input
      // is the canonical Sub-path A signal — it's pre-filled with the
      // invite email and readonly per §7.2.
      const inviteSignupEmail = page.getByLabel("Email");
      await expect(inviteSignupEmail).toBeVisible({ timeout: 10000 });
      await expect(inviteSignupEmail).toHaveValue(inviteTargetEmail);
      await expect(inviteSignupEmail).toHaveAttribute("readonly", "");

      // Verify session is genuinely cleared by attempting a protected
      // route. Without a session, /dashboard middleware redirects to
      // /login (the standard Lane auth gate behavior).
      await page.goto("/dashboard");
      await page.waitForURL(/\/login/, { timeout: 10000 });
    } finally {
      await cleanupTestUser(sessionUser.user.id);
    }
  });

  test("Path D — expired invite shows error + Sign in fallback", async ({ page }) => {
    const email = inviteEmail("pathD");
    // Insert the invite already expired via negative expiresInDays.
    // (Initial implementation inserted-then-updated-to-expired; that
    // shape exposed a connection visibility issue between Drizzle's
    // update and systemSql's read in the page render — page rendered
    // mode='signup' with stale expires_at. Single-shot insert at
    // expired state avoids the cross-connection visibility window.)
    const { token } = await createTestInvite({
      workspaceId: inviterWorkspace.orgId,
      email,
      role: "designer",
      invitedById: inviter.user.id,
      expiresInDays: -1,
    });

    await page.goto(`/invite/${token}`);

    // Expired Alert visible (page.tsx renders Alert with title "Invite
    // expired" when isExpired check fires).
    await expect(page.getByText("Invite expired").first()).toBeVisible();
    await expect(
      page.getByText(/expired.*team lead.*new one/i).first(),
    ).toBeVisible();

    // "Sign in instead" fallback link (CardFooter on accepted/expired branches)
    const signInLink = page.getByRole("link", { name: "Sign in instead" });
    await expect(signInLink).toBeVisible();
    await expect(signInLink).toHaveAttribute("href", "/login");
  });
});

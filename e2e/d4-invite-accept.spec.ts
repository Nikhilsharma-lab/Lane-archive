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
import { invites } from "@/db/schema";
import { eq } from "drizzle-orm";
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

/**
 * D1 — /settings/members Playwright spec.
 *
 * Productionizes the deferred D1 Commit 3 scope. Per CHANGELOG (2026-05-01
 * D1 partial close): "Commit 3 (Playwright tests) deferred to 'D-Playwright
 * infrastructure' arc post-D5. Two recon-debt class catches surfaced..."
 *
 * Three scenarios per the deferred scope:
 *   1. Happy invite: admin user → /settings/members → fill invite form →
 *      verify invite row in DB
 *   2. Happy remove: admin removes a member → verify soft-delete
 *      (profiles.left_at set, workspace_members row deleted)
 *   3. Owner-removal blocked: owner can't remove themselves; "Remove"
 *      button hidden on own row (members-list.tsx:89 condition
 *      `m.id !== currentUserId`)
 *
 * Architecture: per-test fresh user via createTestUser + workspace via
 * createTestWorkspace. afterEach cleanup. global-teardown sweeps any
 * leftover @e2e.lane.test users at session end (defense-in-depth).
 */

import { test, expect } from "@playwright/test";
import { db } from "@/db";
import { auditLog, invites, profiles, workspaceMembers } from "@/db/schema";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import {
  createTestUser,
  createTestWorkspace,
  cleanupTestUser,
  signIn,
  type TestUser,
  type TestWorkspace,
} from "./helpers/test-fixtures";
import { waitForEmail } from "./helpers/email";

test.describe("D1 — /settings/members", () => {
  let owner: TestUser;
  let workspace: TestWorkspace;

  test.beforeEach(async () => {
    owner = await createTestUser({ fullName: "D1 Owner" });
    workspace = await createTestWorkspace(owner.user.id, {
      orgName: "D1 Test Workspace",
      fullName: "D1 Owner",
      email: owner.user.email,
      structuralRole: "owner",
      functionalRole: "lead",
    });
  });

  test.afterEach(async () => {
    await cleanupTestUser(owner.user.id);
  });

  test("happy invite: owner creates invite, row appears in DB", async ({ page }) => {
    await signIn(page, owner.user.email, owner.password);
    await page.goto("/settings/members");

    // The Invite-member Card is visible to admins (workspace_members.role
    // IN owner|admin per D2 Commit 1's structural-role gating).
    await expect(page.getByText("Invite member")).toBeVisible();

    const inviteEmail = `e2e-d1-invitee-${Date.now()}@e2e.lane.test`;
    await page.fill('input#invite-email', inviteEmail);
    await page.selectOption('select#invite-role', "designer");
    await page.click('button[type="submit"]:has-text("Generate invite link")');

    // Success state: the invite link card appears
    await expect(page.getByText("Copy")).toBeVisible({ timeout: 5000 });

    // Verify DB state: invite row exists
    const [inviteRow] = await db
      .select()
      .from(invites)
      .where(
        and(
          eq(invites.orgId, workspace.orgId),
          eq(invites.email, inviteEmail),
        ),
      );
    expect(inviteRow, "invite row should exist in DB").toBeDefined();
    expect(inviteRow.role).toBe("designer");
    expect(inviteRow.acceptedAt).toBeNull();

    // F1 d1-batch G6: §6.7 invite.created audit event verification.
    // createInvite emits this on success per single-event-per-call policy
    // (codified at C2/C3/C4; the spec's .attempted variant is intentionally
    // omitted). Filter by workspace + event_type + actor to disambiguate
    // from rate_limit.exceeded events that share workspace/actor scope.
    const inviteAuditRows = await db
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.workspaceId, workspace.orgId),
          eq(auditLog.eventType, "invite.created"),
          eq(auditLog.actorUserId, owner.user.id),
        ),
      )
      .orderBy(desc(auditLog.createdAt))
      .limit(1);
    expect(inviteAuditRows).toHaveLength(1);
    expect(inviteAuditRows[0].eventData).toMatchObject({
      invited_email_domain: "e2e.lane.test",
      functional_role: "designer",
      team_scoped: false,
    });

    // F1 d1-batch G4: §6.4 invite email content verification (gated on
    // ENABLE_TEST_EMAIL_CAPTURE — same pattern as d2-ownership test#3 +
    // d5-signup State A's signup_notification capture). When the flag isn't
    // set, the dev server's sendEmail() falls through to Resend (or no-ops
    // if RESEND_API_KEY is unset locally), and sent_emails won't have a row.
    if (process.env.ENABLE_TEST_EMAIL_CAPTURE === "true") {
      const email = await waitForEmail(inviteEmail, { timeoutMs: 10000 });
      expect(email).toBeDefined();
      // Subject = `You've been invited to ${orgName}` (invites.ts:138)
      expect(email.subject).toContain("D1 Test Workspace");
      // Body HTML interpolates the invite token URL
      expect(email.body_html).toContain(inviteRow.token);
    }

    // Cleanup the invite (afterEach cleanupTestUser handles owner-related
    // cleanup, but this invite has invitedBy=owner.id and gets cleaned then)
  });

  test("happy remove: admin soft-deletes member (left_at set, workspace_members removed)", async ({ page }) => {
    // Create second user as a member of the same workspace
    const member = await createTestUser({ fullName: "D1 Member" });
    await db.insert(profiles).values({
      id: member.user.id,
      orgId: workspace.orgId,
      fullName: "D1 Member",
      email: member.user.email,
      role: "designer",
    });
    await db.insert(workspaceMembers).values({
      workspaceId: workspace.orgId,
      userId: member.user.id,
      role: "member",
    });

    try {
      await signIn(page, owner.user.email, owner.password);
      await page.goto("/settings/members");

      // Find the member row by data-member-id selector (set in members-list.tsx:70)
      const memberRow = page.locator(`[data-member-id="${member.user.id}"]`);
      await expect(memberRow).toBeVisible();

      // Click Remove → confirm with Yes
      await memberRow.locator('button:has-text("Remove")').click();
      await memberRow.locator('button:has-text("Yes")').click();

      // Wait for the action to complete and the row to disappear.
      // 15s timeout matches D2's waitForURL pattern: CI is ~2.5x slower
      // than local for full server-action + revalidatePath + re-render
      // round-trip. 5s was too tight under CI's parallel-worker constraint
      // (CI uses workers: 1 per playwright.config; effective sequential).
      // D-Playwright Commit 1 fix-forward: caught at first CI verification
      // milestone (3c7c3c8); local 7/7 didn't catch it because local
      // round-trips average ~3-4s.
      await expect(memberRow).not.toBeVisible({ timeout: 15000 });

      // Verify DB state: workspace_members row removed, profile.left_at set
      const wmRows = await db
        .select()
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, workspace.orgId),
            eq(workspaceMembers.userId, member.user.id),
          ),
        );
      expect(wmRows.length, "workspace_members row should be deleted").toBe(0);

      const [profileRow] = await db
        .select()
        .from(profiles)
        .where(eq(profiles.id, member.user.id));
      expect(profileRow, "profile row should still exist (soft-delete)").toBeDefined();
      expect(profileRow.leftAt, "profiles.left_at should be set").not.toBeNull();

      // F1 d1-batch G11: §11.6 admin-initiated removal audit event.
      // members.ts:263 emits member.admin_remove.succeeded on success;
      // documented spec drift from the spec's full triplet pattern (only
      // .succeeded + .blocked_owner ship; .attempted intentionally omitted
      // per Lane's single-event-per-call policy codified at C4).
      const removeAuditRows = await db
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.workspaceId, workspace.orgId),
            eq(auditLog.eventType, "member.admin_remove.succeeded"),
            eq(auditLog.actorUserId, owner.user.id),
          ),
        )
        .orderBy(desc(auditLog.createdAt))
        .limit(1);
      expect(removeAuditRows).toHaveLength(1);
      expect(removeAuditRows[0].eventData).toMatchObject({
        actor_user_id: owner.user.id,
        target_user_id: member.user.id,
        target_email: member.user.email,
      });

      // F1 d1-batch G9: §11.4 notification email content (gated on capture
      // flag — same pattern as G4 above + d2-ownership test#3 + d5 State A).
      if (process.env.ENABLE_TEST_EMAIL_CAPTURE === "true") {
        const email = await waitForEmail(member.user.email, {
          timeoutMs: 10000,
        });
        expect(email).toBeDefined();
        // Subject = `You've been removed from ${workspace.name}` (members.ts:290)
        expect(email.subject).toContain("removed");
        expect(email.subject).toContain("D1 Test Workspace");
        // Body HTML interpolates workspace name + recipient name
        expect(email.body_html).toContain("D1 Test Workspace");
        expect(email.body_html).toContain("D1 Member");
      }
    } finally {
      // Member cleanup — profile already has left_at; explicit cleanup for auth.users
      await cleanupTestUser(member.user.id);
    }
  });

  test("invite-create rejects blank email submission (no DB row)", async ({ page }) => {
    // F1 d1-batch G15: §6.6 invite-create error path coverage.
    // Scope adjustment vs original composition (PART 0 addendum Step 4 G15):
    // ships blank-email case only. Invalid-role is UI-unreachable because
    // the form uses a <select> with enumerated values; verifying it would
    // require a direct-action-call helper which no other test in this batch
    // needs — deferred to parking-lot per Q-F1-8 inline-helper-with-first-
    // using-test convention.
    await signIn(page, owner.user.email, owner.password);
    await page.goto("/settings/members");

    // Form is inline (not modal); input always present
    await expect(page.locator("input#invite-email")).toBeVisible();

    // Submit with blank email. HTML5 `required` attribute may prevent
    // submission client-side; if not, app/actions/invites.ts:68 returns
    // {error: "Email is required"} server-side. Either path means no
    // invite row should be created.
    await page.fill("input#invite-email", "");
    await page.click(
      'button[type="submit"]:has-text("Generate invite link")',
    );

    // DB invariant: no invite created with blank email under this workspace
    const blankInvites = await db
      .select()
      .from(invites)
      .where(
        and(
          eq(invites.orgId, workspace.orgId),
          eq(invites.email, ""),
        ),
      );
    expect(blankInvites).toHaveLength(0);

    // Defense-in-depth: this fresh workspace has no invites at all
    // (beforeEach creates owner + workspace; nothing else creates invites).
    const allInvites = await db
      .select()
      .from(invites)
      .where(eq(invites.orgId, workspace.orgId));
    expect(allInvites).toHaveLength(0);
  });

  test("owner-removal blocked: Remove button hidden on own row", async ({ page }) => {
    await signIn(page, owner.user.email, owner.password);
    await page.goto("/settings/members");

    // Find the owner's own row by data-member-id
    const ownRow = page.locator(`[data-member-id="${owner.user.id}"]`);
    await expect(ownRow).toBeVisible();

    // Verify "(you)" marker is shown (members-list.tsx:80)
    await expect(ownRow.getByText("(you)")).toBeVisible();

    // Verify Remove button is NOT present on own row
    // (members-list.tsx:89 — `m.id !== currentUserId` gate)
    await expect(ownRow.locator('button:has-text("Remove")')).toHaveCount(0);
  });
});

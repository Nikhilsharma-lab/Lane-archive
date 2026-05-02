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
import { invites, profiles, workspaceMembers } from "@/db/schema";
import { and, eq, isNotNull } from "drizzle-orm";
import {
  createTestUser,
  createTestWorkspace,
  cleanupTestUser,
  signIn,
  type TestUser,
  type TestWorkspace,
} from "./helpers/test-fixtures";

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
    } finally {
      // Member cleanup — profile already has left_at; explicit cleanup for auth.users
      await cleanupTestUser(member.user.id);
    }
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

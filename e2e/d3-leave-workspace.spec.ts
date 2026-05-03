/**
 * D3 — /settings/profile leave workspace Playwright spec.
 *
 * Two scenarios per D3 Commit 1 scope:
 *   1. Owner sees inline-blocked message (spec §10.5) + "Transfer
 *      ownership" link to /settings/workspace; NO Leave button
 *   2. Member sees Leave button → modal opens with spec §10.4 body
 *      verbatim → click Leave → redirect to /signup; DB state shows
 *      soft-delete (workspace_members deleted, profiles.left_at set)
 *
 * Architecture: per-test fresh users via createTestUser. Owner +
 * member created in beforeEach; member added to owner's workspace via
 * direct DB insert (matches D2 pattern). afterEach cleanup for both
 * users.
 */

import { test, expect } from "@playwright/test";
import { db } from "@/db";
import { auditLog, profiles, workspaceMembers } from "@/db/schema";
import { and, desc, eq } from "drizzle-orm";
import {
  createTestUser,
  createTestWorkspace,
  cleanupTestUser,
  signIn,
  type TestUser,
  type TestWorkspace,
} from "./helpers/test-fixtures";

test.describe("D3 — /settings/profile leave workspace", () => {
  let owner: TestUser;
  let member: TestUser;
  let workspace: TestWorkspace;

  test.beforeEach(async () => {
    owner = await createTestUser({ fullName: "D3 Owner" });
    member = await createTestUser({ fullName: "D3 Member" });

    workspace = await createTestWorkspace(owner.user.id, {
      orgName: "D3 Test Workspace",
      fullName: "D3 Owner",
      email: owner.user.email,
      structuralRole: "owner",
      functionalRole: "lead",
    });

    await db.insert(profiles).values({
      id: member.user.id,
      orgId: workspace.orgId,
      fullName: "D3 Member",
      email: member.user.email,
      role: "designer",
    });
    await db.insert(workspaceMembers).values({
      workspaceId: workspace.orgId,
      userId: member.user.id,
      role: "member",
    });
  });

  test.afterEach(async () => {
    await cleanupTestUser(owner.user.id);
    await cleanupTestUser(member.user.id);
  });

  test("owner sees inline-blocked message + Transfer link, no Leave button (spec §10.5)", async ({ page }) => {
    await signIn(page, owner.user.email, owner.password);
    await page.goto("/settings/profile");

    // Spec §10.5 inline message: "You're the workspace owner. [Transfer
    // ownership] before leaving."
    await expect(page.getByText("You're the workspace owner.")).toBeVisible();

    // Transfer ownership link points to /settings/workspace (per
    // leave-workspace.tsx component)
    const transferLink = page.getByRole("link", { name: "Transfer ownership" });
    await expect(transferLink).toBeVisible();
    await expect(transferLink).toHaveAttribute("href", "/settings/workspace");

    // No Leave workspace button on owner-blocked branch
    await expect(
      page.getByRole("button", { name: "Leave workspace" }),
    ).toHaveCount(0);
  });

  test("member opens modal → confirms → redirect to /signup + soft-delete state", async ({ page }) => {
    await signIn(page, member.user.email, member.password);
    await page.goto("/settings/profile");

    // Trigger modal — destructive Leave workspace button
    const triggerBtn = page.getByRole("button", { name: "Leave workspace" });
    await expect(triggerBtn).toBeVisible();
    await triggerBtn.click();

    // Modal title interpolates workspace name (spec §10.4 step 2)
    await expect(
      page.getByText(`Leave ${"D3 Test Workspace"}?`),
    ).toBeVisible();

    // Modal body — verbatim spec §10.4 phrasing (escaped apostrophes
    // render as plain apostrophes in DOM; matching by partial text)
    await expect(
      page.getByText(/lose access to all Requests, ideas, and comments/i),
    ).toBeVisible();

    // Confirm via the modal's Leave workspace button (different from
    // trigger button which is outside dialog)
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Leave workspace" }).click();

    // Action redirects to /signup on success (per app/actions/members.ts)
    await page.waitForURL(/\/signup/, { timeout: 15000 });

    // DB state: workspace_members row deleted, profiles.left_at set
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
    expect(profileRow, "profile should still exist (soft-delete)").toBeDefined();
    expect(profileRow.leftAt, "profiles.left_at should be set").not.toBeNull();

    // F1 d1-batch G13: §10.6 self-removal audit event.
    // members.ts:128 emits member.self_remove.succeeded on success.
    // Documented spec drift from spec's full triplet (.attempted intentionally
    // omitted per Lane's single-event-per-call policy codified at C4).
    const leaveAuditRows = await db
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.workspaceId, workspace.orgId),
          eq(auditLog.eventType, "member.self_remove.succeeded"),
          eq(auditLog.actorUserId, member.user.id),
        ),
      )
      .orderBy(desc(auditLog.createdAt))
      .limit(1);
    expect(leaveAuditRows).toHaveLength(1);
    expect(leaveAuditRows[0].eventData).toMatchObject({
      workspace_name: "D3 Test Workspace",
    });
  });
});

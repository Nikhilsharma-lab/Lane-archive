/**
 * D2 — /settings/workspace ownership transfer Playwright spec.
 *
 * Productionizes the D2 Commit 2 modal smoke (Path A only verified at
 * D2 close) plus the deferred Flow B (full transfer + email verification)
 * and Flow D (non-owner read-only Card) per Q-C3-1 lock.
 *
 * Four scenarios:
 *   1. Owner-vs-member visibility (two-context test): owner sees
 *      "Transfer ownership" button; member sees read-only "Someone is
 *      the current owner" copy
 *   2. Transfer modal flow: open modal → select new owner → confirm
 *      checkbox → submit → redirect to /dashboard
 *   3. Transfer success: both emails captured (ownership_transferred to
 *      new owner, ownership_transfer_confirmation to old owner) +
 *      ownership.transfer.notification.sent audit event recorded
 *   4. Spec §9.5 case 4 — sole-owner blocked: when no other workspace
 *      members exist, inline "Invite someone first" message instead of
 *      Transfer button
 *
 * Email capture requires ENABLE_TEST_EMAIL_CAPTURE=true on the dev
 * server's env. CI sets this in the e2e job env block; local devs need
 * .env.local to include it for test #3 to pass. Test #3 skips the
 * email assertion (with a console.warn) if the flag isn't set, so the
 * audit event check still validates.
 */

import { test, expect } from "@playwright/test";
import { db } from "@/db";
import {
  profiles,
  workspaceMembers,
  organizations,
  auditLog,
} from "@/db/schema";
import { and, desc, eq } from "drizzle-orm";
import {
  createTestUser,
  createTestWorkspace,
  cleanupTestUser,
  signIn,
  type TestUser,
  type TestWorkspace,
} from "./helpers/test-fixtures";
import { waitForEmail } from "./helpers/email";

test.describe("D2 — /settings/workspace ownership transfer", () => {
  let owner: TestUser;
  let member: TestUser;
  let workspace: TestWorkspace;

  test.beforeEach(async () => {
    owner = await createTestUser({ fullName: "D2 Owner" });
    member = await createTestUser({ fullName: "D2 Member" });

    workspace = await createTestWorkspace(owner.user.id, {
      orgName: "D2 Test Workspace",
      fullName: "D2 Owner",
      email: owner.user.email,
      structuralRole: "owner",
      functionalRole: "lead",
    });

    // Add member to the workspace (profile + workspace_members)
    await db.insert(profiles).values({
      id: member.user.id,
      orgId: workspace.orgId,
      fullName: "D2 Member",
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

  test("owner sees Transfer button; member sees read-only owner display", async ({ browser }) => {
    // Owner context — sees Transfer button
    const ownerCtx = await browser.newContext();
    const ownerPage = await ownerCtx.newPage();
    try {
      await signIn(ownerPage, owner.user.email, owner.password);
      await ownerPage.goto("/settings/workspace");

      // Owner-only Description copy + Transfer button
      await expect(ownerPage.getByText("You're the owner.")).toBeVisible();
      await expect(
        ownerPage.locator('button:has-text("Transfer ownership")'),
      ).toBeVisible();
    } finally {
      await ownerCtx.close();
    }

    // Member context — sees read-only display, NO Transfer button
    const memberCtx = await browser.newContext();
    const memberPage = await memberCtx.newPage();
    try {
      await signIn(memberPage, member.user.email, member.password);
      await memberPage.goto("/settings/workspace");

      // Non-owner sees the inline "{ownerName} is the current owner." copy
      await expect(memberPage.getByText(/is the current owner/i)).toBeVisible();
      // No Transfer button (Card's CardContent only renders for isOwner)
      await expect(
        memberPage.locator('button:has-text("Transfer ownership")'),
      ).toHaveCount(0);
    } finally {
      await memberCtx.close();
    }
  });

  test("transfer modal flow: open → select → confirm → submit → /dashboard redirect", async ({ page }) => {
    await signIn(page, owner.user.email, owner.password);
    await page.goto("/settings/workspace");

    await page.click('button:has-text("Transfer ownership")');

    // Modal opens — dropdown labeled "New owner"
    await expect(page.getByText("Transfer workspace ownership")).toBeVisible();

    // Submit button disabled before selection + checkbox
    const submitBtn = page.locator('button[type="submit"]:has-text("Transfer ownership")');
    await expect(submitBtn).toBeDisabled();

    // Select the member as new owner
    await page.selectOption('select[name="newOwnerUserId"]', member.user.id);

    // Still disabled until checkbox
    await expect(submitBtn).toBeDisabled();

    // Check the comprehension checkbox (Lane Base UI Checkbox uses data-state)
    await page.getByRole("checkbox").click();

    // Now enabled
    await expect(submitBtn).toBeEnabled();

    // Submit and wait for redirect
    await submitBtn.click();
    await page.waitForURL(/\/dashboard/, { timeout: 15000 });

    // Verify DB state: workspace_members.role swap
    const [newOwnerRow] = await db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspace.orgId),
          eq(workspaceMembers.userId, member.user.id),
        ),
      );
    expect(newOwnerRow.role).toBe("owner");

    const [oldOwnerRow] = await db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspace.orgId),
          eq(workspaceMembers.userId, owner.user.id),
        ),
      );
    expect(oldOwnerRow.role).toBe("admin");

    // Verify organizations.owner_id mirror
    const [org] = await db
      .select({ ownerUserId: organizations.ownerUserId })
      .from(organizations)
      .where(eq(organizations.id, workspace.orgId));
    expect(org.ownerUserId).toBe(member.user.id);
  });

  test("transfer success: both emails sent + audit event recorded", async ({ page }) => {
    // Drive the transfer
    await signIn(page, owner.user.email, owner.password);
    await page.goto("/settings/workspace");
    await page.click('button:has-text("Transfer ownership")');
    await page.selectOption('select[name="newOwnerUserId"]', member.user.id);
    await page.getByRole("checkbox").click();
    await page.locator('button[type="submit"]:has-text("Transfer ownership")').click();
    await page.waitForURL(/\/dashboard/, { timeout: 15000 });

    // Audit event check (always works — Drizzle insert from action)
    const auditRows = await db
      .select()
      .from(auditLog)
      .where(eq(auditLog.eventType, "ownership.transfer.notification.sent"))
      .orderBy(desc(auditLog.createdAt))
      .limit(5);
    const ourAuditRow = auditRows.find(
      (r) =>
        r.workspaceId === workspace.orgId &&
        r.actorUserId === owner.user.id,
    );
    expect(ourAuditRow, "ownership.transfer.notification.sent audit row").toBeDefined();

    // Email capture check (skipped if ENABLE_TEST_EMAIL_CAPTURE not set)
    if (process.env.ENABLE_TEST_EMAIL_CAPTURE !== "true") {
      console.warn(
        "[d2-spec test#3] ENABLE_TEST_EMAIL_CAPTURE not set on Playwright runner. " +
          "Skipping email assertions. Local: add to .env.local. CI: verify e2e job env block.",
      );
      return;
    }

    // Both emails should be captured in sent_emails
    const newOwnerEmail = await waitForEmail(member.user.email, { timeoutMs: 10000 });
    expect(newOwnerEmail.template_name).toBe("ownership_transferred");
    expect(newOwnerEmail.subject).toContain("now the owner");

    const oldOwnerEmail = await waitForEmail(owner.user.email, { timeoutMs: 10000 });
    expect(oldOwnerEmail.template_name).toBe("ownership_transfer_confirmation");
    expect(oldOwnerEmail.subject).toContain("transferred ownership");
  });

  test("§9.5 case 4 — sole-owner blocked: inline message, no Transfer button", async ({ page }) => {
    // Remove the member to leave owner as sole workspace_members row
    await db
      .delete(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspace.orgId),
          eq(workspaceMembers.userId, member.user.id),
        ),
      );

    await signIn(page, owner.user.email, owner.password);
    await page.goto("/settings/workspace");

    // Owner Card description still shows
    await expect(page.getByText("You're the owner.")).toBeVisible();

    // Inline "Invite someone first" message visible (component's
    // otherMembers.length === 0 branch)
    await expect(
      page.getByText(/at least one other workspace member/i),
    ).toBeVisible();

    // No Transfer button (early-return path before the modal trigger)
    await expect(
      page.locator('button:has-text("Transfer ownership")'),
    ).toHaveCount(0);
  });
});

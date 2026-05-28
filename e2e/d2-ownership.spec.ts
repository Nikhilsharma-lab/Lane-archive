/**
 * D2 — /settings/workspace Billing Contact transfer Playwright spec.
 *
 * Retargeted in Phase A.4 (org/roles architecture, spec 768fdc1, migration
 * 0024). Replaces the old ownership-transfer flow. Under the new model the
 * Owner permission tier is gone — all elevated permissions are Admin. The
 * single "Billing Contact" designation determines invoice + org-deletion
 * email routing. The caller stays Admin after transfer; only the BC flag
 * moves.
 *
 * Four scenarios:
 *   1. BC-vs-non-BC visibility (two-context test): current BC sees
 *      "Transfer Billing Contact" button; non-BC admin sees read-only
 *      "Someone is the current Billing Contact" copy
 *   2. Transfer modal flow: open modal → select new admin → confirm
 *      checkbox → submit → modal closes, BC flag updated in DB
 *   3. Transfer success: billing_contact.transferred audit event recorded
 *      (transferBillingContact does not send notification emails today;
 *      email plumbing is a separate Phase A.5+ surface)
 *   4. Sole-admin blocked: when no other workspace admins exist, inline
 *      "Invite someone first" message instead of Transfer button
 */

import { test, expect } from "@playwright/test";
import { db } from "@/db";
import {
  profiles,
  workspaceMembers,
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

test.describe("D2 — /settings/workspace Billing Contact transfer", () => {
  let currentBC: TestUser;
  let otherAdmin: TestUser;
  let workspace: TestWorkspace;

  test.beforeEach(async () => {
    currentBC = await createTestUser({ fullName: "D2 Current BC" });
    otherAdmin = await createTestUser({ fullName: "D2 Other Admin" });

    // createTestWorkspace seeds the creating user as admin; BC flag defaults
    // to false. Flip it on so currentBC is the workspace's Billing Contact.
    workspace = await createTestWorkspace(currentBC.user.id, {
      orgName: "D2 Test Workspace",
      fullName: "D2 Current BC",
      email: currentBC.user.email,
      structuralRole: "admin",
      functionalRole: "pm",
    });
    await db
      .update(workspaceMembers)
      .set({ isBillingContact: true })
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspace.orgId),
          eq(workspaceMembers.userId, currentBC.user.id),
        ),
      );

    // Add second admin to the workspace (profile + workspace_members).
    // No BC flag — only the creator has it.
    await db.insert(profiles).values({
      id: otherAdmin.user.id,
      orgId: workspace.orgId,
      fullName: "D2 Other Admin",
      email: otherAdmin.user.email,
      role: "designer",
    });
    await db.insert(workspaceMembers).values({
      workspaceId: workspace.orgId,
      userId: otherAdmin.user.id,
      role: "admin",
    });
  });

  test.afterEach(async () => {
    await cleanupTestUser(currentBC.user.id);
    await cleanupTestUser(otherAdmin.user.id);
  });

  test("current BC sees Transfer button; non-BC admin sees read-only BC display", async ({ browser }) => {
    // BC context — sees Transfer button
    const bcCtx = await browser.newContext();
    const bcPage = await bcCtx.newPage();
    try {
      await signIn(bcPage, currentBC.user.email, currentBC.password);
      await bcPage.goto("/settings/workspace");

      // BC-only Description copy + Transfer button
      await expect(bcPage.getByText("You're the Billing Contact.")).toBeVisible();
      await expect(
        bcPage.locator('button:has-text("Transfer Billing Contact")'),
      ).toBeVisible();
    } finally {
      await bcCtx.close();
    }

    // Non-BC admin context — sees read-only display, NO Transfer button
    const otherCtx = await browser.newContext();
    const otherPage = await otherCtx.newPage();
    try {
      await signIn(otherPage, otherAdmin.user.email, otherAdmin.password);
      await otherPage.goto("/settings/workspace");

      // Non-BC sees the inline "{name} is the current Billing Contact." copy
      await expect(
        otherPage.getByText(/is the current Billing Contact/i),
      ).toBeVisible();
      // No Transfer button (Card's CardContent only renders for canTransferBC)
      await expect(
        otherPage.locator('button:has-text("Transfer Billing Contact")'),
      ).toHaveCount(0);
    } finally {
      await otherCtx.close();
    }
  });

  test("transfer modal flow: open → select → confirm → submit → BC flag swap", async ({ page }) => {
    await signIn(page, currentBC.user.email, currentBC.password);
    await page.goto("/settings/workspace");

    await page.click('button:has-text("Transfer Billing Contact")');

    // Modal opens — title visible
    await expect(
      page.getByRole("heading", { name: /Transfer Billing Contact/i }),
    ).toBeVisible();

    // Submit button disabled before selection + checkbox
    const submitBtn = page.locator(
      'button[type="submit"]:has-text("Transfer Billing Contact")',
    );
    await expect(submitBtn).toBeDisabled();

    // Select the other admin as new BC
    await page.selectOption(
      'select[name="newBillingContactUserId"]',
      otherAdmin.user.id,
    );

    // Still disabled until checkbox
    await expect(submitBtn).toBeDisabled();

    // Check the comprehension checkbox (Lane Base UI Checkbox)
    await page.getByRole("checkbox").click();

    // Now enabled
    await expect(submitBtn).toBeEnabled();

    // Submit and wait for modal to close (component clears state on success)
    await submitBtn.click();
    await expect(
      page.getByRole("heading", { name: /Transfer Billing Contact/i }),
    ).not.toBeVisible({ timeout: 15000 });

    // Verify DB state: BC flag moved from currentBC to otherAdmin
    const [previousBCRow] = await db
      .select({ isBillingContact: workspaceMembers.isBillingContact })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspace.orgId),
          eq(workspaceMembers.userId, currentBC.user.id),
        ),
      );
    expect(previousBCRow.isBillingContact).toBe(false);

    const [newBCRow] = await db
      .select({ isBillingContact: workspaceMembers.isBillingContact })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspace.orgId),
          eq(workspaceMembers.userId, otherAdmin.user.id),
        ),
      );
    expect(newBCRow.isBillingContact).toBe(true);

    // Roles unchanged — both stay admin under the new model
    const [previousRoleRow] = await db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspace.orgId),
          eq(workspaceMembers.userId, currentBC.user.id),
        ),
      );
    expect(previousRoleRow.role).toBe("admin");

    const [newRoleRow] = await db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspace.orgId),
          eq(workspaceMembers.userId, otherAdmin.user.id),
        ),
      );
    expect(newRoleRow.role).toBe("admin");
  });

  test("transfer success: billing_contact.transferred audit event recorded", async ({ page }) => {
    // Drive the transfer
    await signIn(page, currentBC.user.email, currentBC.password);
    await page.goto("/settings/workspace");
    await page.click('button:has-text("Transfer Billing Contact")');
    await page.selectOption(
      'select[name="newBillingContactUserId"]',
      otherAdmin.user.id,
    );
    await page.getByRole("checkbox").click();
    await page
      .locator('button[type="submit"]:has-text("Transfer Billing Contact")')
      .click();
    // Wait for modal to close as the success signal
    await expect(
      page.getByRole("heading", { name: /Transfer Billing Contact/i }),
    ).not.toBeVisible({ timeout: 15000 });

    // Audit event check
    const auditRows = await db
      .select()
      .from(auditLog)
      .where(eq(auditLog.eventType, "billing_contact.transferred"))
      .orderBy(desc(auditLog.createdAt))
      .limit(5);
    const ourAuditRow = auditRows.find(
      (r) =>
        r.workspaceId === workspace.orgId &&
        r.actorUserId === currentBC.user.id,
    );
    expect(
      ourAuditRow,
      "billing_contact.transferred audit row",
    ).toBeDefined();
  });

  test("sole-admin blocked: inline message, no Transfer button", async ({ page }) => {
    // Remove the other admin to leave currentBC as sole workspace_members row
    await db
      .delete(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspace.orgId),
          eq(workspaceMembers.userId, otherAdmin.user.id),
        ),
      );

    await signIn(page, currentBC.user.email, currentBC.password);
    await page.goto("/settings/workspace");

    // BC Card description still shows
    await expect(page.getByText("You're the Billing Contact.")).toBeVisible();

    // Inline "Invite someone first" message visible (component's
    // otherMembers.length === 0 branch)
    await expect(
      page.getByText(/at least one other workspace admin/i),
    ).toBeVisible();

    // No Transfer button (early-return path before the modal trigger)
    await expect(
      page.locator('button:has-text("Transfer Billing Contact")'),
    ).toHaveCount(0);
  });
});

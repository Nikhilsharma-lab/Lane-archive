/**
 * B.3 — Create-another-workspace flow e2e spec.
 *
 * Spec: 2026-05-27-org-roles-architecture-design.md (Multi-org model, line 203)
 * Plan: 2026-05-28-phase-b-multi-org.md (Task 3.5)
 *
 * Three scenarios:
 *   1. First-time create flow: solo user opens the switcher → "+ Create
 *      another workspace" → one-time explainer modal → "Got it" → form →
 *      submit → action mints a new org (create_additional_workspace RPC,
 *      migration 0027), flips the active-org cookie, and redirects to
 *      /onboarding scoped to the NEW workspace. Asserts: lands on
 *      /onboarding, new workspace_members row is admin + is_billing_contact,
 *      profiles.org_id UNCHANGED (legacy primary preserved), cookie flipped.
 *   2. Explainer cookie persistence: a user who already saw the explainer
 *      (lane_seen_multi_org_explainer cookie pre-set) clicks "+ Create
 *      another workspace" → form appears DIRECTLY, no explainer modal.
 *   3. Short-name guard: the create form's submit button is disabled until
 *      the name is ≥2 chars (client-side guard mirroring the server check).
 *
 * REQUIRES migration 0027 applied to Lane Dev (create_additional_workspace
 * RPC). Run after applying 0027 via Studio paste-and-run.
 */

import { test, expect, type BrowserContext } from "@playwright/test";
import { db } from "@/db";
import { workspaceMembers, organizations, profiles } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import {
  createTestUser,
  createTestWorkspace,
  cleanupTestUser,
  cleanupTestWorkspace,
  signIn,
} from "./helpers/test-fixtures";

const ACTIVE_ORG_COOKIE = "lane_active_workspace";
const SEEN_EXPLAINER_COOKIE = "lane_seen_multi_org_explainer";

async function getCookie(
  ctx: BrowserContext,
  name: string,
): Promise<string | undefined> {
  const cookies = await ctx.cookies();
  return cookies.find((c) => c.name === name)?.value;
}

test.describe("B.3 — Create another workspace", () => {
  test("first-time flow: explainer → form → mints org, flips active org, redirects to onboarding", async ({
    page,
    context,
  }) => {
    const user = await createTestUser({ fullName: "B3 Creator" });
    const primary = await createTestWorkspace(user.user.id, {
      orgName: "B3 Primary Workspace",
      fullName: "B3 Creator",
      email: user.user.email,
      structuralRole: "admin",
      functionalRole: "pm",
    });

    let newOrgId: string | undefined;
    try {
      await signIn(page, user.user.email, user.password);

      // Open the switcher dropdown, click "+ Create another workspace".
      await page.locator('[data-testid="workspace-switcher-trigger"]').click();
      await page
        .locator('[data-testid="workspace-switcher-create-another"]')
        .click();

      // First time → explainer modal appears.
      await expect(
        page.locator('[data-testid="multi-org-explainer-modal"]'),
      ).toBeVisible();
      await page
        .locator('[data-testid="multi-org-explainer-continue"]')
        .click();

      // Form appears; fill + submit.
      await expect(
        page.locator('[data-testid="create-workspace-form-modal"]'),
      ).toBeVisible();
      await page
        .locator('[data-testid="create-workspace-name-input"]')
        .fill("B3 Client Workspace");
      await page.locator('[data-testid="create-workspace-submit"]').click();

      // Action redirects to onboarding for the NEW workspace.
      await page.waitForURL(/\/onboarding/, { timeout: 15000 });

      // DB assertions: a new workspace_members row exists for this user
      // that is NOT the primary, with role=admin + is_billing_contact.
      const memberships = await db
        .select({
          workspaceId: workspaceMembers.workspaceId,
          role: workspaceMembers.role,
          isBillingContact: workspaceMembers.isBillingContact,
        })
        .from(workspaceMembers)
        .where(eq(workspaceMembers.userId, user.user.id));

      const newMembership = memberships.find(
        (m) => m.workspaceId !== primary.orgId,
      );
      expect(newMembership).toBeTruthy();
      expect(newMembership?.role).toBe("admin");
      expect(newMembership?.isBillingContact).toBe(true);
      newOrgId = newMembership?.workspaceId;

      // profiles.org_id is UNCHANGED — new workspace did not repoint primary.
      const [profileRow] = await db
        .select({ orgId: profiles.orgId })
        .from(profiles)
        .where(eq(profiles.id, user.user.id));
      expect(profileRow.orgId).toBe(primary.orgId);

      // Active-org cookie flipped to the new workspace.
      const cookieVal = await getCookie(context, ACTIVE_ORG_COOKIE);
      expect(cookieVal).toBe(newOrgId);
    } finally {
      await cleanupTestUser(user.user.id);
      await cleanupTestWorkspace(primary.orgId);
      if (newOrgId) {
        // Clean up the workspace the action created.
        await db
          .delete(workspaceMembers)
          .where(eq(workspaceMembers.workspaceId, newOrgId));
        await db.delete(organizations).where(eq(organizations.id, newOrgId));
      }
    }
  });

  test("explainer cookie persistence: returning user skips the modal, sees form directly", async ({
    page,
    context,
  }) => {
    const user = await createTestUser({ fullName: "B3 Returning" });
    const primary = await createTestWorkspace(user.user.id, {
      orgName: "B3 Returning Workspace",
      fullName: "B3 Returning",
      email: user.user.email,
      structuralRole: "admin",
      functionalRole: "pm",
    });

    try {
      await signIn(page, user.user.email, user.password);

      // Pre-set the seen-explainer cookie (simulates a prior create attempt).
      await context.addCookies([
        {
          name: SEEN_EXPLAINER_COOKIE,
          value: "true",
          domain: new URL(
            process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
          ).hostname,
          path: "/",
          sameSite: "Lax",
        },
      ]);
      await page.reload();

      await page.locator('[data-testid="workspace-switcher-trigger"]').click();
      await page
        .locator('[data-testid="workspace-switcher-create-another"]')
        .click();

      // Explainer modal must NOT appear; form opens directly.
      await expect(
        page.locator('[data-testid="create-workspace-form-modal"]'),
      ).toBeVisible();
      await expect(
        page.locator('[data-testid="multi-org-explainer-modal"]'),
      ).toHaveCount(0);
    } finally {
      await cleanupTestUser(user.user.id);
      await cleanupTestWorkspace(primary.orgId);
    }
  });

  test("short-name guard: submit disabled until the name is ≥2 chars", async ({
    page,
    context,
  }) => {
    const user = await createTestUser({ fullName: "B3 Validator" });
    const primary = await createTestWorkspace(user.user.id, {
      orgName: "B3 Validator Workspace",
      fullName: "B3 Validator",
      email: user.user.email,
      structuralRole: "admin",
      functionalRole: "pm",
    });

    try {
      await signIn(page, user.user.email, user.password);

      // Skip the explainer to land on the form directly.
      await context.addCookies([
        {
          name: SEEN_EXPLAINER_COOKIE,
          value: "true",
          domain: new URL(
            process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
          ).hostname,
          path: "/",
          sameSite: "Lax",
        },
      ]);
      await page.reload();

      await page.locator('[data-testid="workspace-switcher-trigger"]').click();
      await page
        .locator('[data-testid="workspace-switcher-create-another"]')
        .click();

      const submit = page.locator('[data-testid="create-workspace-submit"]');
      const input = page.locator('[data-testid="create-workspace-name-input"]');

      // Empty → disabled.
      await expect(submit).toBeDisabled();

      // 1 char → still disabled.
      await input.fill("a");
      await expect(submit).toBeDisabled();

      // ≥2 chars → enabled.
      await input.fill("Ab");
      await expect(submit).toBeEnabled();
    } finally {
      await cleanupTestUser(user.user.id);
      await cleanupTestWorkspace(primary.orgId);
    }
  });
});

/**
 * B.2 — Workspace switcher e2e spec.
 *
 * Spec: 2026-05-27-org-roles-architecture-design.md (Multi-org model)
 * Plan: 2026-05-28-phase-b-multi-org.md (Task 2.4)
 *
 * Three scenarios:
 *   1. Solo-workspace user: sees the static label (no dropdown trigger,
 *      no chevron). Sidebar renders normally.
 *   2. Multi-workspace user: sees the dropdown, both workspace names
 *      listed, clicking the non-current one fires setActiveOrg →
 *      lane_active_workspace cookie value flips → URL stays on /dashboard.
 *   3. Stale-cookie self-heal: cookie points at a workspace the user
 *      was removed from; resolveActiveOrgId priority-1 fails the
 *      membership check and falls through to priority-2 (the persisted
 *      last_active_workspace_id column). User sees a coherent workspace,
 *      no error page.
 */

import { test, expect, type BrowserContext } from "@playwright/test";
import { db } from "@/db";
import { workspaceMembers, profiles } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import {
  createTestUser,
  createTestWorkspace,
  createSecondTestWorkspace,
  // addUserToWorkspace lives in test-fixtures (added at B.2 for reuse).
  // Not consumed by this spec; B.3's create-another-workspace e2e is the
  // first caller. Keeping the helper in fixtures even though imports here
  // would lint as unused — drop from this spec's imports until B.3.
  cleanupTestUser,
  cleanupTestWorkspace,
  signIn,
  type TestUser,
  type TestWorkspace,
} from "./helpers/test-fixtures";

// Cookie name matches lib/active-org.ts ACTIVE_ORG_COOKIE constant.
const ACTIVE_ORG_COOKIE = "lane_active_workspace";

async function getActiveOrgCookieValue(
  ctx: BrowserContext,
): Promise<string | undefined> {
  const cookies = await ctx.cookies();
  return cookies.find((c) => c.name === ACTIVE_ORG_COOKIE)?.value;
}

test.describe("B.2 — Workspace switcher", () => {
  test("solo-workspace user: trigger opens dropdown with static label + no switch items", async ({
    page,
  }) => {
    // B.3 merge changed solo behavior: solo users now get the dropdown
    // trigger too (the legacy Settings/Members/Logout items moved into the
    // switcher dropdown per Q-B-4). The distinguishing solo trait is no
    // longer "no trigger" — it's "the dropdown shows a static workspace
    // label (no switch items) plus the create-another + legacy actions".
    const user = await createTestUser({ fullName: "B2 Solo User" });
    const workspace = await createTestWorkspace(user.user.id, {
      orgName: "B2 Solo Workspace",
      fullName: "B2 Solo User",
      email: user.user.email,
      structuralRole: "admin",
      functionalRole: "pm",
    });

    try {
      await signIn(page, user.user.email, user.password);

      // Solo users DO have a trigger now (B.3). Open it.
      const trigger = page.locator('[data-testid="workspace-switcher-trigger"]');
      await expect(trigger).toBeVisible();
      await trigger.click();

      // Dropdown shows the current workspace as a static label (no switch
      // affordance) — NOT a clickable workspace-switcher-item.
      await expect(
        page.locator('[data-testid="workspace-switcher-solo-label"]'),
      ).toBeVisible();
      await expect(
        page.locator('[data-testid="workspace-switcher-solo-label"]'),
      ).toContainText("B2 Solo Workspace");

      // No switchable workspace items render in solo mode.
      await expect(
        page.locator('[data-testid^="workspace-switcher-item-"]'),
      ).toHaveCount(0);

      // Create-another CTA is present for everyone.
      await expect(
        page.locator('[data-testid="workspace-switcher-create-another"]'),
      ).toBeVisible();

      // Sidebar renders normally — Home nav item still present.
      await expect(
        page.getByRole("link", { name: /^Home$/ }),
      ).toBeVisible();
    } finally {
      await cleanupTestUser(user.user.id);
      await cleanupTestWorkspace(workspace.orgId);
    }
  });

  test("multi-workspace user: dropdown lists both, switch flips cookie + stays on /dashboard", async ({
    page,
    context,
  }) => {
    const user = await createTestUser({ fullName: "B2 Multi User" });
    const primary = await createTestWorkspace(user.user.id, {
      orgName: "B2 Primary Workspace",
      fullName: "B2 Multi User",
      email: user.user.email,
      structuralRole: "admin",
      functionalRole: "pm",
    });
    const secondary = await createSecondTestWorkspace({
      ownerUserId: user.user.id,
      orgName: "B2 Secondary Workspace",
      structuralRole: "admin",
    });

    try {
      await signIn(page, user.user.email, user.password);

      // Trigger present (multi-workspace mode).
      const trigger = page.locator(
        '[data-testid="workspace-switcher-trigger"]',
      );
      await expect(trigger).toBeVisible();

      // Open dropdown.
      await trigger.click();

      // Both workspaces listed.
      await expect(page.getByText("B2 Primary Workspace")).toBeVisible();
      await expect(page.getByText("B2 Secondary Workspace")).toBeVisible();

      // Click the secondary (non-current).
      // The dropdown item testid uses the org slug; secondary's slug starts
      // with "b2-secondary-workspace-" (createSecondTestWorkspace appends a
      // random suffix). Match by visible text to avoid suffix coupling.
      await page.getByRole("menuitem", { name: /B2 Secondary Workspace/ }).click();

      // Wait for the action to settle (revalidatePath drives a re-render).
      // The trigger label updates to the secondary's name.
      await expect(trigger).toContainText("B2 Secondary Workspace", {
        timeout: 5000,
      });

      // URL stayed flat on /dashboard (Q-B-1 lock: no org id in URL).
      expect(page.url()).toMatch(/\/dashboard(\?|$|\/)/);

      // Cookie value flipped to the secondary workspace id.
      const cookieValue = await getActiveOrgCookieValue(context);
      expect(cookieValue).toBe(secondary.orgId);
    } finally {
      await cleanupTestUser(user.user.id);
      await cleanupTestWorkspace(primary.orgId);
      await cleanupTestWorkspace(secondary.orgId);
    }
  });

  test("stale-cookie self-heal: removed-from-workspace cookie falls through to priority-2", async ({
    page,
    context,
  }) => {
    // Two workspaces; user starts as admin in both, then admin is
    // removed from `stale`. The cookie still points at `stale`, but
    // resolveActiveOrgId's priority-1 membership check catches the
    // mismatch and falls through to priority-2 (lastActiveWorkspaceId).
    const user = await createTestUser({ fullName: "B2 Stale User" });
    const primary = await createTestWorkspace(user.user.id, {
      orgName: "B2 Primary",
      fullName: "B2 Stale User",
      email: user.user.email,
      structuralRole: "admin",
      functionalRole: "pm",
    });
    const stale = await createSecondTestWorkspace({
      ownerUserId: user.user.id,
      orgName: "B2 Stale Target",
      structuralRole: "admin",
    });

    // Persist lastActiveWorkspaceId pointing at primary (this is what
    // priority-2 will return after priority-1 fails).
    await db
      .update(profiles)
      .set({ lastActiveWorkspaceId: primary.orgId })
      .where(eq(profiles.id, user.user.id));

    try {
      // Plant a cookie pointing at `stale` BEFORE sign-in so the
      // resolveActiveOrgId path runs with a non-empty cookie. The
      // domain has to match the dev-server origin; Playwright defaults
      // Cookie domain derived from PLAYWRIGHT_BASE_URL (default localhost)
      // so this spec works against preview-env runs where baseURL differs.
      const cookieDomain = new URL(
        process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
      ).hostname;
      await context.addCookies([
        {
          name: ACTIVE_ORG_COOKIE,
          value: stale.orgId,
          domain: cookieDomain,
          path: "/",
          httpOnly: true,
          sameSite: "Lax",
        },
      ]);

      // Remove the user from the `stale` workspace so the priority-1
      // membership check fails on next render.
      await db
        .delete(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, stale.orgId),
            eq(workspaceMembers.userId, user.user.id),
          ),
        );

      // Sign in — the dashboard layout calls resolveActiveOrgId.
      await signIn(page, user.user.email, user.password);

      // No error page; dashboard rendered with the primary workspace.
      // The switcher renders in solo mode (user now belongs to only
      // `primary` because we removed them from `stale`).
      await expect(
        page.locator('[data-testid="workspace-switcher-solo"]'),
      ).toBeVisible();
      await expect(
        page.locator('[data-testid="workspace-switcher-solo"]'),
      ).toContainText("B2 Primary");
    } finally {
      await cleanupTestUser(user.user.id);
      await cleanupTestWorkspace(primary.orgId);
      await cleanupTestWorkspace(stale.orgId);
    }
  });
});

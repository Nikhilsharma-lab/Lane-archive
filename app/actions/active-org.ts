"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { profiles, workspaceMembers } from "@/db/schema";
import { withAuthContext, isAuthContextError } from "@/lib/auth-context";
import { setActiveOrgCookie } from "@/lib/active-org";

// Phase B.1 — workspace switcher action.
//
// Persists the active-workspace choice in two places:
//   1. profiles.last_active_workspace_id (durable; survives logout /
//      device switch / cookie clear)
//   2. lane_active_workspace cookie (fast-path; read by every server
//      component + server action via resolveActiveOrgId priority 1)
//
// Write order matters: column FIRST, then cookie. If the cookie
// write fails after the column commits, the next resolveActiveOrgId
// call falls through priority 1 (no cookie) → priority 2 (column)
// and self-heals to the same answer. The inverse order (cookie
// first) would leave a divergence window where the cookie points
// at workspace B but the column still says A, with no clean
// self-heal path.
//
// Mirrors the validate-then-mutate shape of transferBillingContact
// (Phase A.3).
//
// Spec: 2026-05-27-org-roles-architecture-design.md (Multi-org model)
// Plan: 2026-05-28-phase-b-multi-org.md (Task 1.4)

export type SetActiveOrgInput = {
  workspaceId: string;
};

export type SetActiveOrgResult =
  | { success: true }
  | { error: string };

export async function setActiveOrg(
  input: SetActiveOrgInput,
): Promise<SetActiveOrgResult> {
  if (!input.workspaceId?.trim()) {
    return { error: "Pick a workspace." };
  }

  const result = await withAuthContext(async ({ user, db }) => {
    // Confirm the caller is a member of the target workspace. The db
    // injected here is the RLS-scoped session (withUserDb wraps the
    // callback), so workspace_members SELECT is already filtered by
    // the caller's identity — a non-member returns zero rows.
    const [membership] = await db
      .select({ workspaceId: workspaceMembers.workspaceId })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.userId, user.id),
          eq(workspaceMembers.workspaceId, input.workspaceId),
        ),
      )
      .limit(1);

    if (!membership) {
      return { error: "You are not a member of this workspace." };
    }

    try {
      // Column first, cookie second (per header comment rationale):
      // if cookie write fails after column commit, priority-2 fallback
      // self-heals on next read. Inverse order has no self-heal path.
      await db
        .update(profiles)
        .set({ lastActiveWorkspaceId: input.workspaceId })
        .where(eq(profiles.id, user.id));
      await setActiveOrgCookie(input.workspaceId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[setActiveOrg] persist failed:", {
        actor_user_id: user.id,
        workspace_id: input.workspaceId,
        error: msg,
        timestamp: new Date().toISOString(),
      });
      return { error: "Something went wrong switching workspaces. Please try again." };
    }

    revalidatePath("/dashboard", "layout");
    return { success: true as const };
  });

  if (isAuthContextError(result)) {
    return { error: result.error };
  }
  return result;
}

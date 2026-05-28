// Phase B.1 — active-org resolution helper.
//
// Spec: 2026-05-27-org-roles-architecture-design.md (Multi-org model)
// Plan: 2026-05-28-phase-b-multi-org.md (Phase B locks Q-B-1 + Q-B-2)
//
// Multi-org users have a single "active workspace" at any moment that
// determines the data scope of every server component and server
// action. The active workspace is tracked by a httpOnly cookie that's
// flipped by the workspace switcher (B.2) + by the setActiveOrg
// server action (Task 1.4). Cookies don't survive logout / device
// switch / clear, so we keep a persisted fallback in
// profiles.last_active_workspace_id (migration 0026).
//
// Resolution priority (resolveActiveOrgId):
//   1. cookie value, IF the user is a member of that workspace
//      (membership check guards against stale cookies pointing at
//      workspaces the user was removed from)
//   2. profile.lastActiveWorkspaceId — the persisted fallback
//      backfilled to profile.orgId at migration 0026 apply time
//   3. earliest workspace_members.workspace_id by created_at asc
//      (handles fresh device + cookie clear + lastActive was deleted)
//   4. profile.orgId — legacy column kept for backward-compat
//   5. null — truly orphaned user; caller is responsible for the
//      shape of the no-active-workspace failure (today
//      withAuthContext returns the existing AuthContextError shape)

import { cookies } from "next/headers";
import { and, asc, eq } from "drizzle-orm";
import { workspaceMembers } from "@/db/schema";
import type { UserDb } from "@/db/user";

export const ACTIVE_ORG_COOKIE = "lane_active_workspace";

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

export async function getActiveOrgFromCookie(): Promise<string | null> {
  const store = await cookies();
  const value = store.get(ACTIVE_ORG_COOKIE)?.value;
  return value && value.trim().length > 0 ? value : null;
}

export async function setActiveOrgCookie(orgId: string): Promise<void> {
  const store = await cookies();
  store.set(ACTIVE_ORG_COOKIE, orgId, {
    httpOnly: true,
    sameSite: "lax",
    secure: true,
    path: "/",
    maxAge: ONE_YEAR_SECONDS,
  });
}

export interface ResolveActiveOrgInput {
  userId: string;
  profile: {
    orgId: string | null;
    lastActiveWorkspaceId: string | null;
  };
  db: UserDb;
}

export async function resolveActiveOrgId(
  input: ResolveActiveOrgInput,
): Promise<string | null> {
  const { userId, profile, db } = input;

  // Priority 1: cookie — but only if the user is still a member.
  const cookieValue = await getActiveOrgFromCookie();
  if (cookieValue) {
    const [membership] = await db
      .select({ workspaceId: workspaceMembers.workspaceId })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.userId, userId),
          eq(workspaceMembers.workspaceId, cookieValue),
        ),
      )
      .limit(1);
    if (membership) {
      return cookieValue;
    }
    // Stale cookie (user was removed from the workspace). Fall through
    // to the next priority rather than returning the stale value.
  }

  // Priority 2: persisted fallback column.
  if (profile.lastActiveWorkspaceId) {
    return profile.lastActiveWorkspaceId;
  }

  // Priority 3: earliest workspace_members row by created_at asc.
  const [earliest] = await db
    .select({ workspaceId: workspaceMembers.workspaceId })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.userId, userId))
    .orderBy(asc(workspaceMembers.createdAt))
    .limit(1);
  if (earliest) {
    return earliest.workspaceId;
  }

  // Priority 4: legacy profile.org_id column. Pre-Phase-B this was
  // the authoritative source; today it's the final fallback before
  // null. Once Phase B + C are fully shipped and all users have at
  // least one workspace_members row + lastActiveWorkspaceId, this
  // branch should become unreachable.
  // TODO(post-B.3): remove this priority-4 branch once the backfill
  // invariant holds across production (every authenticated user has
  // ≥1 workspace_members row AND a non-null lastActiveWorkspaceId).
  // At that point profile.orgId itself can be dropped from the
  // schema and from the AuthContextProfile type.
  if (profile.orgId) {
    return profile.orgId;
  }

  // Truly orphaned (no cookie, no fallback, no membership, no
  // legacy org_id). Caller surfaces the no-org error.
  return null;
}

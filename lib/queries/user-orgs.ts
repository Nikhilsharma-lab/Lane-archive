// lib/queries/user-orgs.ts
//
// Phase B.2 — workspace-membership lookup powering the sidebar switcher.
//
// Spec: 2026-05-27-org-roles-architecture-design.md (Multi-org model)
// Plan: 2026-05-28-phase-b-multi-org.md (Task 2.1)
//
// Returns every workspace the user is a member of, joined with the
// organization row so the switcher can render the name + slug + role
// without a follow-up query. Wired into `withAuthContext` (lib/auth-context.ts)
// to populate `profile.availableWorkspaces`.
//
// The plan text mentions a `profiles.left_at IS NULL` filter, but `left_at`
// is a single boolean per user (global "fully gone" flag), not per-workspace.
// Workspaces the user has left are already absent from `workspace_members`
// because `leaveWorkspace` (app/actions/members.ts) and `removeMember` issue
// a DELETE on the membership row. The INNER JOIN to organizations therefore
// surfaces exactly the set of workspaces the caller currently belongs to.
//
// N+1 risk: this query fires once per `withAuthContext` call (≈ every server
// component + server action). Indexes on `workspace_members.user_id` (PK
// covering: (workspace_id, user_id), so the user_id selectivity uses the
// pkey, not a separate index — see migration 0011 line ~57). Postgres will
// hash-join the small per-user row set against organizations on the indexed
// PK. Sub-millisecond at expected scale (<100 workspaces per user). If a
// future enterprise tenant has thousands of workspaces, we'd add a
// `workspace_members(user_id)` index and revisit; not needed for v1.

import { asc, eq } from "drizzle-orm";
import { workspaceMembers, workspaces } from "@/db/schema";
import type { UserDb } from "@/db/user";
import type { AvailableWorkspace } from "@/lib/auth-context";

/**
 * Returns every workspace the user is a member of, ordered alphabetically
 * by workspace name (stable across renders; matches what users expect from
 * a switcher dropdown).
 *
 * @param userId  Supabase auth user id (UUID string).
 * @param db      RLS-scoped session db from `withUserDb` / `withAuthContext`.
 *                The role-swap-to-authenticated guard (db/user.ts) plus the
 *                workspace_members RLS policy filter ensure non-members
 *                cannot appear in another user's result by accident.
 */
export async function getUserOrgs(
  userId: string,
  db: UserDb,
): Promise<AvailableWorkspace[]> {
  const rows = await db
    .select({
      id: workspaces.id,
      name: workspaces.name,
      slug: workspaces.slug,
      role: workspaceMembers.role,
    })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
    .where(eq(workspaceMembers.userId, userId))
    .orderBy(asc(workspaces.name));

  // Drizzle returns the role column typed via the workspace_role enum, which
  // matches the WorkspaceRole union in AvailableWorkspace. Returning the
  // shape directly (no map) keeps the path allocation-light on hot calls.
  return rows;
}

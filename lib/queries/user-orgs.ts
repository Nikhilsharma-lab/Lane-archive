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
// is a `timestamptz` on the per-USER profile row (set by leaveWorkspace
// when a user exits a workspace they no longer belong to anywhere — it's a
// "user has fully left" timestamp, not a per-workspace marker). Workspaces
// the user has left are already absent from `workspace_members` because
// `leaveWorkspace` and `removeMember` (app/actions/members.ts:103-110 +
// :242-249) issue a hard DELETE on the membership row. The INNER JOIN to
// workspaces therefore surfaces exactly the set the caller belongs to.
//
// Performance note: this query fires once per `withAuthContext` call
// (≈ every server component + server action). The composite PK on
// `workspace_members(workspace_id, user_id)` from migration 0010 has
// workspace_id as the leading column, so `WHERE user_id = ?` does NOT
// use it for an index seek — Postgres falls back to a sequential scan.
// There are no other indexes on the user_id column today. At v1 scale
// (small per-user row count, typically 1-3 workspaces) the seq scan is
// sub-millisecond and acceptable. When workspace_members exceeds ~10k
// rows or any single user exceeds ~50 workspaces, add an explicit
// `CREATE INDEX workspace_members_user_id_idx ON workspace_members(user_id)`
// and revisit. Not needed for v1 / pre-customer.
//
// Caller-db note: this function is typed against `UserDb` (RLS-scoped via
// withUserDb's SET LOCAL ROLE authenticated). One known caller —
// `lib/dashboard/shell-data.ts` — currently passes systemDb (BYPASSRLS)
// because it runs outside withAuthContext. TypeScript treats the two as
// structurally compatible, so the call typechecks. The query's explicit
// `WHERE workspace_members.user_id = ?` predicate is the actual safety
// guarantee for that caller path; the RLS policy is decorative there.
// Pending #71 (RLS role model) and B.4 (org-isolation audit), this is
// the documented trade-off. Don't widen the signature to accept
// `SystemDb` without first migrating shell-data.ts to withUserDb.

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
      isBillingContact: workspaceMembers.isBillingContact,
      joinedAt: workspaceMembers.createdAt,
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

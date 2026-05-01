import "server-only";
import { db } from "@/db";
import { workspaceMembers, type WorkspaceRole } from "@/db/schema";
import { and, eq } from "drizzle-orm";

// Structural role lookup for workspace permission gates.
//
// Functional role (profiles.role: pm/designer/developer/lead/admin) is
// metadata about job function. Structural role (workspace_members.role:
// owner/admin/member/guest) is the source of truth for workspace
// permissions. Reading profile.role for permission gates is an enum-overlap
// bug that breaks the moment a workspace owner has a non-admin functional
// role — and in practice every owner whose job is "designer" or "PM" has
// exactly that mismatch.
//
// Use this helper for: sidebar visibility, page-level redirects, form mode
// gating (read-only vs editable), child component capability props.
export async function getStructuralRole(
  userId: string,
  orgId: string,
): Promise<WorkspaceRole | null> {
  const [row] = await db
    .select({ role: workspaceMembers.role })
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, orgId),
        eq(workspaceMembers.userId, userId),
      ),
    );
  return row?.role ?? null;
}

export function isStructuralAdmin(role: WorkspaceRole | null): boolean {
  return role === "owner" || role === "admin";
}

export function isStructuralOwner(role: WorkspaceRole | null): boolean {
  return role === "owner";
}

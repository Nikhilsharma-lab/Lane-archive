import "server-only";
import { db } from "@/db";
import { workspaceMembers, type WorkspaceRole } from "@/db/schema";
import { and, eq } from "drizzle-orm";

// Structural role lookup for workspace permission gates.
//
// Functional roles (user_functional_tags.tag: pm/designer/developer) describe
// what kind of work a person does — independent of permission. Structural
// roles (workspace_members.role: admin/member/guest) are the source of truth
// for workspace permission gates.
//
// 'owner' is a vestigial enum value retained for backward-compat (Phase A
// of the org/roles architecture, spec 768fdc1, collapsed the Owner tier into
// Admin via migration 0024). No row should have role='owner' after the
// migration; the helpers still tolerate it defensively in case a forgotten
// row exists.
//
// Use these helpers for: sidebar visibility, page-level redirects, form mode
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
  // 'owner' defensively included; no rows should have this value post-migration 0024.
  return role === "owner" || role === "admin";
}

// Replaces the old isStructuralOwner. Billing Contact is a per-user flag on
// workspace_members, not a role tier. Use this for: "Transfer BC" UI gating,
// org-deletion confirmation email routing, Stripe invoice attribution.
export async function isBillingContact(
  userId: string,
  orgId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ flag: workspaceMembers.isBillingContact })
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, orgId),
        eq(workspaceMembers.userId, userId),
      ),
    );
  return row?.flag ?? false;
}

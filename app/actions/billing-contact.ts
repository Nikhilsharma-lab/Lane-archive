"use server";

import { revalidatePath } from "next/cache";
import { eq, and } from "drizzle-orm";
import { workspaceMembers, auditLog } from "@/db/schema";
import { withAuthContext, isAuthContextError } from "@/lib/auth-context";
import { systemDb } from "@/db/system";

// Phase A.3 — Billing Contact transfer action.
//
// Replaces the prior transferOwnership flow (collapsed in Phase A). The
// distinction "Owner vs Admin" is gone; all elevated permissions are Admin.
// What remains is the single "Billing Contact" designation, which determines
// where Stripe invoices go and where org-deletion confirmation emails are
// routed.
//
// Rules per spec (2026-05-27-org-roles-architecture-design.md):
// - Only the current BC can transfer their own BC designation
// - Target must be an existing Admin in the same workspace
// - Exactly one BC per workspace; the swap is atomic (clear-then-set in
//   a single transaction)
//
// Future cleanup: the legacy transferOwnership wrapper in app/actions/
// ownership.ts will be deleted after one release cycle.

export type TransferBillingContactInput = {
  newBillingContactUserId: string;
};

export type TransferBillingContactResult =
  | { success: true }
  | { error: string };

export async function transferBillingContact(
  input: TransferBillingContactInput,
): Promise<TransferBillingContactResult> {
  if (!input.newBillingContactUserId?.trim()) {
    return { error: "Pick the new Billing Contact." };
  }

  const result = await withAuthContext(async ({ user, profile, db }) => {
    if (!profile.orgId) return { error: "Workspace not found." };

    // Caller must be the current BC.
    const [callerRow] = await db
      .select({
        role: workspaceMembers.role,
        isBillingContact: workspaceMembers.isBillingContact,
      })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, profile.orgId),
          eq(workspaceMembers.userId, user.id),
        ),
      );
    if (!callerRow) {
      return { error: "You are not a member of this workspace." };
    }
    if (!callerRow.isBillingContact) {
      return { error: "Only the current Billing Contact can transfer." };
    }

    // Self-transfer is a no-op; reject explicitly with a clear message.
    if (input.newBillingContactUserId === user.id) {
      return { error: "You are already the Billing Contact." };
    }

    // Target must be an existing Admin in the same workspace.
    const [targetRow] = await db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, profile.orgId),
          eq(workspaceMembers.userId, input.newBillingContactUserId),
        ),
      );
    if (!targetRow) {
      return { error: "Target user is not a member of this workspace." };
    }
    // 'owner' is vestigial per migration 0024 (Phase A.1 promoted every
    // former owner to admin + dropped 0 owner rows invariant). Accepted
    // here defensively: if a forgotten/stale 'owner' row exists, treat
    // it as admin for transfer-target purposes rather than blocking the
    // BC handoff on a data-hygiene issue. Real cleanup is a separate
    // migration; this action stays operational.
    if (targetRow.role !== "admin" && targetRow.role !== "owner") {
      return { error: "Billing Contact must be an Admin. Promote them first." };
    }

    // Atomic swap: clear all BCs in this workspace, then set the target,
    // then write the audit row — all three statements committed together.
    //
    // RLS note (migration 0018): workspace_members has SELECT + DELETE
    // policies for the authenticated role but NO UPDATE policy, by design —
    // the table comment expects "INSERT/UPDATE via SECURITY DEFINER RPCs".
    // Per the Phase A plan we don't introduce a new RPC; we route the
    // mutations through systemDb (BYPASSRLS) instead. The action-layer
    // admin + caller-is-BC gates above (which use the RLS-scoped db)
    // remain the security boundary.
    //
    // Atomicity: a single `systemDb.transaction(...)` wraps both UPDATEs
    // AND the audit INSERT, so a failure at any point rolls all three back
    // together. No "0 BCs in workspace" or "BC swapped but audit lost"
    // intermediate states are possible. The outer withAuthContext
    // transaction is unrelated to this commit boundary — it covers only
    // the RLS-scoped reads above.
    try {
      await systemDb.transaction(async (tx) => {
        await tx
          .update(workspaceMembers)
          .set({ isBillingContact: false })
          .where(
            and(
              eq(workspaceMembers.workspaceId, profile.orgId),
              eq(workspaceMembers.isBillingContact, true),
            ),
          );

        await tx
          .update(workspaceMembers)
          .set({ isBillingContact: true })
          .where(
            and(
              eq(workspaceMembers.workspaceId, profile.orgId),
              eq(workspaceMembers.userId, input.newBillingContactUserId),
            ),
          );

        await tx.insert(auditLog).values({
          workspaceId: profile.orgId,
          actorUserId: user.id,
          eventType: "billing_contact.transferred",
          eventData: {
            from_user_id: user.id,
            to_user_id: input.newBillingContactUserId,
          },
        });
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[transferBillingContact] mutation failed:", {
        actor_user_id: user.id,
        workspace_id: profile.orgId,
        new_bc_user_id: input.newBillingContactUserId,
        error: msg,
        timestamp: new Date().toISOString(),
      });
      return {
        error:
          "Something went wrong transferring Billing Contact. Please try again.",
      };
    }

    revalidatePath("/settings/workspace");
    // /settings/billing doesn't exist yet (forward-compat for Phase A.4+ UI
    // surface). revalidatePath on a non-existent path is a silent no-op.
    revalidatePath("/settings/billing");
    return { success: true as const };
  });

  // Unwrap AuthContextError ({ error, status }) → narrow to public union
  // ({ success: true } | { error: string }). Pattern matches members.ts.
  if (isAuthContextError(result)) {
    return { error: result.error };
  }
  return result;
}

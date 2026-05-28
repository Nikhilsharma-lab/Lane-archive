"use server";

import { revalidatePath } from "next/cache";
import { eq, and } from "drizzle-orm";
import { workspaceMembers, auditLog } from "@/db/schema";
import { withAuthContext } from "@/lib/auth-context";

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

  return withAuthContext(async ({ user, profile, db }) => {
    if (!profile.orgId) return { error: "No workspace" };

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
    if (targetRow.role !== "admin" && targetRow.role !== "owner") {
      // 'owner' is vestigial but defensive — if a forgotten row exists, treat it as admin.
      return { error: "Billing Contact must be an Admin. Promote them first." };
    }

    // Atomic swap: clear all BCs in this workspace, then set the target.
    // withAuthContext wraps in a transaction so partial-state is impossible.
    await db
      .update(workspaceMembers)
      .set({ isBillingContact: false })
      .where(
        and(
          eq(workspaceMembers.workspaceId, profile.orgId),
          eq(workspaceMembers.isBillingContact, true),
        ),
      );

    await db
      .update(workspaceMembers)
      .set({ isBillingContact: true })
      .where(
        and(
          eq(workspaceMembers.workspaceId, profile.orgId),
          eq(workspaceMembers.userId, input.newBillingContactUserId),
        ),
      );

    await db.insert(auditLog).values({
      workspaceId: profile.orgId,
      actorUserId: user.id,
      eventType: "billing_contact.transferred",
      eventData: {
        from_user_id: user.id,
        to_user_id: input.newBillingContactUserId,
      },
    });

    revalidatePath("/settings/workspace");
    revalidatePath("/settings/billing");
    return { success: true as const };
  }) as Promise<TransferBillingContactResult>;
}

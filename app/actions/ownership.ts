"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { workspaceMembers, organizations, profiles, auditLog } from "@/db/schema";
import { eq, count, sql } from "drizzle-orm";
import { sendEmail } from "@/lib/email";
import {
  ownershipTransferredEmail,
  ownershipTransferConfirmationEmail,
} from "@/lib/email/templates";
import { withAuthContext } from "@/lib/auth-context";

// Spec §9 — workspace ownership transfer flow.
// Wraps migration 0014's transfer_workspace_ownership SECURITY DEFINER RPC.
// RPC enforces gates 0-4 (invalid demote, no current owner, caller not owner,
// self-transfer, new owner not member). Sole-member case (§9.5 case 4) is
// pre-checked at action layer because RPC's gate-4 fires only when targeting
// a specific user — sole-member needs separate detection.
const VALID_DEMOTE_ROLES = ["admin", "member", "guest"] as const;
type ValidDemoteRole = (typeof VALID_DEMOTE_ROLES)[number];

// Spec §9.5 UX copy mapping. Maps RPC's verbose error text (which surfaces
// the validation phrasing) to the prescribed user-visible strings without
// leaking internal vocabulary. Map structure for O(1) exact-match lookup —
// migration 0014 RPC's gate strings are stable and exact, so includes()
// substring matching would risk accidental collisions on future error
// additions. Unmapped errors fall through to generic copy.
const RPC_ERROR_MAPPING = new Map<string, string>([
  ["Only the current owner can transfer ownership", "Only the current owner can transfer ownership."],
  ["New owner is not a member of this workspace", "Select a current workspace member."],
  ["New owner is already the current owner", "Select a different person."],
]);

export async function transferOwnership(formData: FormData) {
  const result = await withAuthContext(async ({ profile, db }) => {
    const newOwnerUserId = formData.get("newOwnerUserId") as string | null;
    const demoteToRaw = (formData.get("demoteTo") as string | null) ?? "admin";

    if (!newOwnerUserId) {
      return { error: "Select a person to transfer ownership to." };
    }
    if (!VALID_DEMOTE_ROLES.includes(demoteToRaw as ValidDemoteRole)) {
      return { error: "Invalid demote target." };
    }
    const demoteTo = demoteToRaw as ValidDemoteRole;

    // Sole-member pre-check (spec §9.5 case 4). Action-layer enforcement
    // because RPC's gate-4 "not a member" fires only when targeting a
    // specific user; sole-member needs separate detection. profile.orgId
    // is the current workspace (Drizzle property → SQL column org_id).
    const [memberRow] = await db
      .select({ memberCount: count() })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, profile.orgId));

    if (!memberRow || memberRow.memberCount < 2) {
      return {
        error:
          "You need at least one other workspace member before you can transfer ownership.",
      };
    }

    // RPC call: SECURITY DEFINER atomic ownership swap (migration 0014).
    // Side effects on success: workspace_members role swap + organizations
    // .owner_id mirror update + audit_log INSERT (Pattern (ii) flat
    // snake_case event_data). All in one transaction inside the RPC.
    let rpcResult: { success: boolean; message: string } | undefined;
    try {
      const rows = await db.execute(
        sql`SELECT * FROM transfer_workspace_ownership(
          ${profile.orgId}::uuid,
          ${newOwnerUserId}::uuid,
          ${demoteTo}::text
        )`
      );
      const row = (rows as unknown as Array<{ success: boolean; message: string }>)[0];
      rpcResult = row;
    } catch (err) {
      // Actual DB-level throw (connection issue, type error). Validation
      // failures do NOT reach here — migration 0014 RPC uses RETURN QUERY
      // SELECT false, msg rather than RAISE EXCEPTION; gate failures land
      // in the !rpcResult?.success branch below with mapped copy.
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[transferOwnership] RPC failed:", {
        actor_user_id: profile.id,
        workspace_id: profile.orgId,
        new_owner_user_id: newOwnerUserId,
        demote_to: demoteTo,
        error: msg,
        timestamp: new Date().toISOString(),
      });
      return {
        error:
          "Something went wrong transferring ownership. Please try again or contact support.",
      };
    }

    if (!rpcResult?.success) {
      // Gate failure: RPC returned success=false with diagnostic message
      // (migration 0014's RETURN QUERY pattern, not RAISE EXCEPTION).
      // Map gate 2/3/4 messages to spec §9.5 UX copy via O(1) exact-match
      // lookup; unmapped (gate 0 invalid demote / gate 1 no current owner)
      // signals a UI or infra bug — log for visibility, generic copy to user.
      const msg = rpcResult?.message ?? "";
      const mapped = RPC_ERROR_MAPPING.get(msg);
      if (mapped) {
        return { error: mapped };
      }
      console.error("[transferOwnership] unmapped RPC non-success:", {
        actor_user_id: profile.id,
        workspace_id: profile.orgId,
        new_owner_user_id: newOwnerUserId,
        rpc_message: msg,
        timestamp: new Date().toISOString(),
      });
      return {
        error:
          "Something went wrong transferring ownership. Please try again or contact support.",
      };
    }

    // Post-success notification email (spec §9.7). Fire-and-forget — never
    // block redirect on email send. Resilient to email/profile gaps:
    // missing fields fall back to safe defaults rather than skipping send.
    const [newOwnerProfile] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.id, newOwnerUserId));
    const [workspace] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, profile.orgId));

    if (newOwnerProfile?.email && workspace) {
      sendEmail({
        to: newOwnerProfile.email,
        subject: `You're now the owner of ${workspace.name}`,
        html: ownershipTransferredEmail({
          recipientName: newOwnerProfile.fullName ?? "there",
          workspaceName: workspace.name,
          previousOwnerName: profile.fullName ?? "Your previous owner",
          demotedTo: demoteTo,
        }),
        templateName: "ownership_transferred",
      });
    }

    // Old-owner confirmation email. Spec drift from §9.7 — spec emails new
    // owner only; we email both for audit/forensics trail. Locked at D2 PART 1a Q3.
    if (profile.email && workspace) {
      sendEmail({
        to: profile.email,
        subject: `You transferred ownership of ${workspace.name}`,
        html: ownershipTransferConfirmationEmail({
          recipientName: profile.fullName ?? "there",
          workspaceName: workspace.name,
          newOwnerName: newOwnerProfile?.fullName ?? "the new owner",
          demotedTo: demoteTo,
        }),
        templateName: "ownership_transfer_confirmation",
      });
    }

    // Audit event for the notification attempt (per spec §9.6). Represents
    // intent, not delivery — Lane's sendEmail is fire-and-forget by design.
    // Locked at Q-C3-2.
    await db.insert(auditLog).values({
      workspaceId: profile.orgId,
      actorUserId: profile.id,
      eventType: "ownership.transfer.notification.sent",
      eventData: { recipients: ["new_owner", "old_owner"] },
    });

    return { success: true as const };
  });

  // AuthContextError narrow (matches createInvite/acceptInvite pattern).
  if (result && typeof result === "object" && "status" in result) {
    return { error: result.error };
  }

  // On success: revalidate + redirect. Outside withAuthContext so the
  // redirect's NEXT_REDIRECT throw doesn't roll back the RPC's already-
  // committed transaction.
  if ("success" in result && result.success) {
    revalidatePath("/dashboard");
    revalidatePath("/settings");
    redirect("/dashboard");
  }

  return result;
}

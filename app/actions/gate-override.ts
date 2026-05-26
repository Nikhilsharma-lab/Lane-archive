"use server";

import { revalidatePath } from "next/cache";
import { eq, and } from "drizzle-orm";
import {
  gateOverrideRequests,
  workspaceMembers,
  requests,
  auditLog,
} from "@/db/schema";
import { createNotification, notifyMany } from "@/lib/notifications";
import { withAuthContext } from "@/lib/auth-context";

// Phase 6 — admin override actions for the AI intake gate.
//
// Three server actions:
//   - requestGateOverride: PM submits a request that was blocked by the AI gate,
//     persists an override row, and notifies all workspace admins/owners.
//   - approveGateOverride: workspace admin/owner approves an override, which
//     materializes the bypassed Request with gate_overridden_* metadata.
//   - denyGateOverride: workspace admin/owner denies an override.
//
// All three use `withAuthContext` (lib/auth-context.ts) for auth + profile +
// withUserDb in one helper — consistent with members.ts, ownership.ts, invites.ts.
//
// Notification shape: uses `createNotification` / `notifyMany` from
// lib/notifications.ts. Those helpers (a) provide the title/url/body fields
// the notifications table mandates, (b) swallow notification-insert failures
// so they never break the main action.
//
// `requestId` on the admin-side notification is null because the override has
// no Request yet — admin lands on /dashboard/admin/overrides instead. The
// notifications schema (db/schema/notifications.ts:59) declares requestId
// nullable so this is allowed.
//
// Role gating: queries workspace_members.role (NOT profiles.role) per Lane's
// dual-enum discipline (CLAUDE.md Part 19, WORKING-RULES.md "Enum-overlap
// verification" sub-bullet, codified at C4 close).

export type RequestGateOverrideInput = {
  title: string;
  description: string;
  aiExtractedProblem: string | null;
  aiClassification: "problem_framed" | "solution_specific" | "hybrid";
  reason: string;
};

export type RequestGateOverrideResult =
  | { success: true; overrideId: string }
  | { error: string };

export async function requestGateOverride(
  input: RequestGateOverrideInput,
): Promise<RequestGateOverrideResult> {
  if (!input.title?.trim() || !input.description?.trim() || !input.reason?.trim()) {
    return { error: "Title, description, and reason are required." };
  }

  return withAuthContext(async ({ user, profile, db }) => {
    if (!profile.orgId) return { error: "No workspace" };

    const [override] = await db
      .insert(gateOverrideRequests)
      .values({
        workspaceId: profile.orgId,
        requesterUserId: user.id,
        originalTitle: input.title.trim(),
        originalDescription: input.description.trim(),
        aiExtractedProblem: input.aiExtractedProblem,
        aiClassification: input.aiClassification,
      })
      .returning({ id: gateOverrideRequests.id });

    // Notify all workspace admins (workspace_members.role IN ('owner', 'admin')).
    // Filter in JS rather than building a complex inArray over the enum.
    const allMembers = await db
      .select({ userId: workspaceMembers.userId, role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, profile.orgId));
    const adminUserIds = allMembers
      .filter((m) => m.role === "owner" || m.role === "admin")
      .map((m) => m.userId)
      .filter((id): id is string => Boolean(id));

    if (adminUserIds.length > 0) {
      const requesterName = profile.fullName ?? "A teammate";
      await notifyMany(db, {
        orgId: profile.orgId,
        recipientIds: adminUserIds,
        actorId: user.id,
        type: "override_requested",
        // requestId stays null — override has no Request yet; admin lands on
        // /dashboard/admin/overrides via the url below.
        requestId: null,
        title: `${requesterName} requested an admin override`,
        body: input.title.trim(),
        url: "/dashboard/admin/overrides",
      });
    }

    await db.insert(auditLog).values({
      workspaceId: profile.orgId,
      actorUserId: user.id,
      eventType: "request.gate_override_requested",
      eventData: {
        override_request_id: override.id,
        ai_classification: input.aiClassification,
      },
    });

    revalidatePath("/dashboard/admin/overrides");
    return { success: true as const, overrideId: override.id };
  }) as Promise<RequestGateOverrideResult>;
}

export async function approveGateOverride(input: {
  overrideRequestId: string;
  approvalReason: string;
}): Promise<{ success: true; requestId: string } | { error: string }> {
  if (!input.approvalReason?.trim()) {
    return { error: "Approval reason is required." };
  }

  return withAuthContext(async ({ user, profile, db }) => {
    if (!profile.orgId) return { error: "No workspace" };

    // Caller must be workspace admin (owner or admin) — workspace_members.role.
    const [membership] = await db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, profile.orgId),
          eq(workspaceMembers.userId, user.id),
        ),
      );
    if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
      return { error: "Only workspace owners or admins can approve overrides." };
    }

    const [override] = await db
      .select()
      .from(gateOverrideRequests)
      .where(eq(gateOverrideRequests.id, input.overrideRequestId));
    if (!override) return { error: "Override request not found." };
    if (override.workspaceId !== profile.orgId) {
      return { error: "Override request not found." };
    }
    if (override.resolvedAt) {
      return { error: "This override request was already resolved." };
    }

    // Materialize the bypassed Request. aiClassification is widened to
    // text in the override row; validated by the DB CHECK constraint on
    // gate_override_requests (see db/schema/gate-override-requests.ts:32).
    const [created] = await db
      .insert(requests)
      .values({
        orgId: profile.orgId,
        requesterId: override.requesterUserId,
        title: override.originalTitle,
        description: override.originalDescription,
        status: "submitted",
        phase: "predesign",
        predesignStage: "intake",
        aiClassifierResult: override.aiClassification,
        aiExtractedProblem: override.aiExtractedProblem,
        gateOverriddenBy: user.id,
        gateOverrideReason: input.approvalReason.trim(),
        gateOverrideAt: new Date(),
      })
      .returning({ id: requests.id });

    // Resolve the override request (mark as approved).
    await db
      .update(gateOverrideRequests)
      .set({
        resolvedAt: new Date(),
        resolvedBy: user.id,
        resolution: "approved",
      })
      .where(eq(gateOverrideRequests.id, input.overrideRequestId));

    // Notify the original requester their override was approved.
    await createNotification(db, {
      orgId: profile.orgId,
      recipientId: override.requesterUserId,
      actorId: user.id,
      type: "override_resolved",
      requestId: created.id,
      title: "Your override request was approved",
      body: override.originalTitle,
      url: `/dashboard/requests/${created.id}`,
    });

    await db.insert(auditLog).values({
      workspaceId: profile.orgId,
      actorUserId: user.id,
      eventType: "request.gate_overridden",
      eventData: {
        request_id: created.id,
        override_request_id: input.overrideRequestId,
        approval_reason: input.approvalReason.trim(),
      },
    });

    revalidatePath("/dashboard/admin/overrides");
    revalidatePath("/dashboard");
    return { success: true as const, requestId: created.id };
  }) as Promise<{ success: true; requestId: string } | { error: string }>;
}

export async function denyGateOverride(input: {
  overrideRequestId: string;
  denyReason: string;
}): Promise<{ success: true } | { error: string }> {
  if (!input.denyReason?.trim()) {
    return { error: "Deny reason is required." };
  }

  return withAuthContext(async ({ user, profile, db }) => {
    if (!profile.orgId) return { error: "No workspace" };

    const [membership] = await db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, profile.orgId),
          eq(workspaceMembers.userId, user.id),
        ),
      );
    if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
      return { error: "Only workspace owners or admins can deny overrides." };
    }

    const [override] = await db
      .select()
      .from(gateOverrideRequests)
      .where(eq(gateOverrideRequests.id, input.overrideRequestId));
    if (!override) return { error: "Override request not found." };
    if (override.workspaceId !== profile.orgId) {
      return { error: "Override request not found." };
    }
    if (override.resolvedAt) {
      return { error: "This override request was already resolved." };
    }

    await db
      .update(gateOverrideRequests)
      .set({
        resolvedAt: new Date(),
        resolvedBy: user.id,
        resolution: "denied",
      })
      .where(eq(gateOverrideRequests.id, input.overrideRequestId));

    // Notify the requester. No requestId — the override was denied, no
    // Request exists; route the recipient back to /dashboard.
    await createNotification(db, {
      orgId: profile.orgId,
      recipientId: override.requesterUserId,
      actorId: user.id,
      type: "override_resolved",
      requestId: null,
      title: "Your override request was denied",
      body: override.originalTitle,
      url: "/dashboard",
    });

    await db.insert(auditLog).values({
      workspaceId: profile.orgId,
      actorUserId: user.id,
      eventType: "request.gate_override_denied",
      eventData: {
        override_request_id: input.overrideRequestId,
        deny_reason: input.denyReason.trim(),
      },
    });

    revalidatePath("/dashboard/admin/overrides");
    return { success: true as const };
  }) as Promise<{ success: true } | { error: string }>;
}

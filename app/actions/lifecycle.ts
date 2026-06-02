"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { requests, auditLog, workspaceMembers } from "@/db/schema";
import { withAuthContext } from "@/lib/auth-context";
import { createNotification } from "@/lib/notifications";

// Phase 7 — GTM v1 simplified request lifecycle state-machine.
//
// Five server actions wrapping the simplified transitions between the
// existing 4-phase model and the GTM-era state semantics. No new schema —
// state is read/written through existing columns:
//
//   - CREATED        phase = 'predesign' AND designerOwnerId IS NULL
//   - ASSIGNED       phase = 'predesign' AND designerOwnerId IS NOT NULL
//   - IN_PROGRESS    phase = 'design'
//   - DONE           phase = 'dev' AND kanbanState = 'done'
//   - LAUNCHED       phase = 'track' AND trackStage = 'measuring'
//   - IMPACT_MARKED  phase = 'track' AND trackStage = 'complete' AND closedAt IS NULL
//   - CLOSED         closedAt IS NOT NULL (terminal; status set to 'shipped')
//
// All five actions use `withAuthContext` (lib/auth-context.ts) — Lane's
// standard auth + profile + withUserDb wrapper used by members.ts,
// ownership.ts, invites.ts, and gate-override.ts (Phase 6).
//
// Notifications fire through `createNotification` from lib/notifications.ts
// so the title/body/url notNull fields are always populated and any insert
// failure is swallowed (notification problems must never break the action).
//
// Role gating:
//   - assignRequest is admin-only at BOTH the action layer (workspace_members.role
//     check, mirroring gate-override.approveGateOverride) AND the UI layer
//     (LifecycleActions only renders the assign control when isAdmin is true).
//     Server-side gating is the load-bearing one per CLAUDE.md Part 19 + canon-19
//     "structural role gating" — UI-only gating is a known vulnerability class
//     (issue #71 / RLS-decorative infra gotcha).
//   - markInProgress and markDone gate on request.designerOwnerId === user.id
//   - markLaunched and closeRequest gate on request.requesterId === user.id (PM)

type LifecycleResult = { success: true } | { error: string };

export async function assignRequest(
  requestId: string,
  designerUserId: string,
): Promise<LifecycleResult> {
  return withAuthContext(async ({ user, profile, db }) => {
    if (!profile.orgId) return { error: "No workspace" };

    // Admin gate at the action layer — mirrors gate-override.approveGateOverride
    // and members.removeMember. UI also gates this via isAdmin prop on
    // LifecycleActions, but the action layer is the load-bearing check per
    // CLAUDE.md Part 19 + canon-19.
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
      return { error: "Only workspace owners or admins can assign requests." };
    }

    // Verify the designee is actually a member of this workspace — closes
    // the cross-workspace assignment hole (UI gates this via workspaceDesigners
    // prop but action layer is the load-bearing check per canon-19).
    const [target] = await db
      .select({ userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, profile.orgId),
          eq(workspaceMembers.userId, designerUserId),
        ),
      );
    if (!target) return { error: "Designer is not a member of this workspace." };

    const [request] = await db
      .select()
      .from(requests)
      .where(eq(requests.id, requestId));
    if (!request) return { error: "Request not found" };
    if (request.orgId !== profile.orgId) return { error: "Request not found" };

    if (request.phase !== "predesign") {
      return { error: "Request is no longer in the predesign phase." };
    }

    await db
      .update(requests)
      .set({ designerOwnerId: designerUserId, updatedAt: new Date() })
      .where(eq(requests.id, requestId));

    await createNotification(db, {
      orgId: profile.orgId,
      recipientId: designerUserId,
      actorId: user.id,
      type: "request_assigned",
      requestId,
      title: "You were assigned a request",
      body: request.title,
      url: `/dashboard/requests/${requestId}`,
    });

    await db.insert(auditLog).values({
      workspaceId: profile.orgId,
      actorUserId: user.id,
      eventType: "request.assigned",
      eventData: { request_id: requestId, assignee_user_id: designerUserId },
    });

    revalidatePath("/dashboard");
    revalidatePath(`/dashboard/requests/${requestId}`);
    return { success: true as const };
  }) as Promise<LifecycleResult>;
}

export async function markInProgress(requestId: string): Promise<LifecycleResult> {
  return withAuthContext(async ({ user, profile, db }) => {
    if (!profile.orgId) return { error: "No workspace" };

    const [request] = await db
      .select()
      .from(requests)
      .where(eq(requests.id, requestId));
    if (!request) return { error: "Request not found" };
    if (request.orgId !== profile.orgId) return { error: "Request not found" };

    if (request.designerOwnerId !== user.id) {
      return { error: "Only the assigned designer can mark this in progress." };
    }
    if (request.phase !== "predesign") {
      return { error: "Request is already past the predesign phase." };
    }

    await db
      .update(requests)
      .set({ phase: "design", updatedAt: new Date() })
      .where(eq(requests.id, requestId));

    await db.insert(auditLog).values({
      workspaceId: profile.orgId,
      actorUserId: user.id,
      eventType: "request.started",
      eventData: { request_id: requestId },
    });

    revalidatePath(`/dashboard/requests/${requestId}`);
    revalidatePath("/dashboard");
    return { success: true as const };
  }) as Promise<LifecycleResult>;
}

export async function markDone(requestId: string): Promise<LifecycleResult> {
  return withAuthContext(async ({ user, profile, db }) => {
    if (!profile.orgId) return { error: "No workspace" };

    const [request] = await db
      .select()
      .from(requests)
      .where(eq(requests.id, requestId));
    if (!request) return { error: "Request not found" };
    if (request.orgId !== profile.orgId) return { error: "Request not found" };

    if (request.designerOwnerId !== user.id) {
      return { error: "Only the assigned designer can mark this done." };
    }
    if (request.phase !== "design") {
      return { error: "Request must be in the design phase to mark done." };
    }

    await db
      .update(requests)
      .set({ phase: "dev", kanbanState: "done", updatedAt: new Date() })
      .where(eq(requests.id, requestId));

    await createNotification(db, {
      orgId: profile.orgId,
      recipientId: request.requesterId,
      actorId: user.id,
      type: "stage_change",
      requestId,
      title: "Design marked done — ready to launch",
      body: request.title,
      url: `/dashboard/requests/${requestId}`,
    });

    await db.insert(auditLog).values({
      workspaceId: profile.orgId,
      actorUserId: user.id,
      eventType: "request.marked_done",
      eventData: { request_id: requestId },
    });

    revalidatePath(`/dashboard/requests/${requestId}`);
    revalidatePath("/dashboard");
    return { success: true as const };
  }) as Promise<LifecycleResult>;
}

export async function markLaunched(requestId: string): Promise<LifecycleResult> {
  return withAuthContext(async ({ user, profile, db }) => {
    if (!profile.orgId) return { error: "No workspace" };

    const [request] = await db
      .select()
      .from(requests)
      .where(eq(requests.id, requestId));
    if (!request) return { error: "Request not found" };
    if (request.orgId !== profile.orgId) return { error: "Request not found" };

    if (request.requesterId !== user.id) {
      return { error: "Only the PM (requester) can mark this launched." };
    }
    if (request.phase !== "dev" || request.kanbanState !== "done") {
      return { error: "Request must be marked done before launching." };
    }
    if (request.launchedAt) {
      return { error: "This request was already launched." };
    }

    await db
      .update(requests)
      .set({
        phase: "track",
        trackStage: "measuring",
        launchedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(requests.id, requestId));

    await db.insert(auditLog).values({
      workspaceId: profile.orgId,
      actorUserId: user.id,
      eventType: "request.launched",
      eventData: { request_id: requestId },
    });

    revalidatePath(`/dashboard/requests/${requestId}`);
    revalidatePath("/dashboard");
    return { success: true as const };
  }) as Promise<LifecycleResult>;
}

// markImpact REMOVED — impact logging is unified through POST /api/requests/[id]/impact-record
// (see TrackPhasePanel). That route creates the impact_records row, computes numeric variance,
// and sets trackStage = "complete" in one action.

export async function closeRequest(requestId: string): Promise<LifecycleResult> {
  return withAuthContext(async ({ user, profile, db }) => {
    if (!profile.orgId) return { error: "No workspace" };

    const [request] = await db
      .select()
      .from(requests)
      .where(eq(requests.id, requestId));
    if (!request) return { error: "Request not found" };
    if (request.orgId !== profile.orgId) return { error: "Request not found" };

    // Requester-only gate
    if (request.requesterId !== user.id) {
      return { error: "Only the requester (PM) can close this request." };
    }
    // Must have logged impact first (trackStage = "complete")
    if (request.trackStage !== "complete") {
      return { error: "Log impact before closing. The request must have trackStage = complete." };
    }
    // Can't close twice
    if (request.closedAt) {
      return { error: "This request is already closed." };
    }

    await db
      .update(requests)
      .set({
        closedAt: new Date(),
        status: "shipped",
        updatedAt: new Date(),
      })
      .where(eq(requests.id, requestId));

    await db.insert(auditLog).values({
      workspaceId: profile.orgId,
      actorUserId: user.id,
      eventType: "request.closed",
      eventData: { request_id: requestId },
    });

    revalidatePath(`/dashboard/requests/${requestId}`);
    revalidatePath("/dashboard");
    return { success: true as const };
  }) as Promise<LifecycleResult>;
}

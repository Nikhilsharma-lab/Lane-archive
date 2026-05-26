"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { requests, auditLog } from "@/db/schema";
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
//   - IMPACT_MARKED  phase = 'track' AND trackStage = 'complete'
//
// All five actions use `withAuthContext` (lib/auth-context.ts) — Lane's
// standard auth + profile + withUserDb wrapper used by members.ts,
// ownership.ts, invites.ts, and gate-override.ts (Phase 6).
//
// Notifications fire through `createNotification` from lib/notifications.ts
// so the title/body/url notNull fields are always populated and any insert
// failure is swallowed (notification problems must never break the action).
//
// Role gating: assignRequest is admin/design-head gated at the UI layer
// (LifecycleActions only renders the assign control when isAdmin is true),
// and the action additionally validates the actor's workspace membership
// implicitly through withAuthContext + the request.orgId match. The
// designer-only and PM-only actions are gated by direct comparison against
// request.designerOwnerId / request.requesterId.

type LifecycleResult = { success: true } | { error: string };

export async function assignRequest(
  requestId: string,
  designerUserId: string,
): Promise<LifecycleResult> {
  return withAuthContext(async ({ user, profile, db }) => {
    if (!profile.orgId) return { error: "No workspace" };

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
    if (request.phase !== "dev") {
      return { error: "Request must be marked done before launching." };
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

export async function markImpact(
  requestId: string,
  impactActual: string,
): Promise<LifecycleResult> {
  if (!impactActual.trim()) {
    return { error: "Describe the impact you observed." };
  }

  return withAuthContext(async ({ user, profile, db }) => {
    if (!profile.orgId) return { error: "No workspace" };

    const [request] = await db
      .select()
      .from(requests)
      .where(eq(requests.id, requestId));
    if (!request) return { error: "Request not found" };
    if (request.orgId !== profile.orgId) return { error: "Request not found" };

    if (request.requesterId !== user.id) {
      return { error: "Only the PM (requester) can mark impact." };
    }
    if (request.phase !== "track") {
      return { error: "Request must be launched before marking impact." };
    }

    await db
      .update(requests)
      .set({
        impactActual: impactActual.trim(),
        impactLoggedAt: new Date(),
        trackStage: "complete",
        updatedAt: new Date(),
      })
      .where(eq(requests.id, requestId));

    await db.insert(auditLog).values({
      workspaceId: profile.orgId,
      actorUserId: user.id,
      eventType: "request.impact_marked",
      eventData: { request_id: requestId },
    });

    revalidatePath(`/dashboard/requests/${requestId}`);
    revalidatePath("/dashboard");
    return { success: true as const };
  }) as Promise<LifecycleResult>;
}

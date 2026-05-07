"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  workspaceMembers,
  teamMemberships,
  profiles,
  auditLog,
  organizations,
} from "@/db/schema";
import { eq, and, sql } from "drizzle-orm";
import { sendEmail } from "@/lib/email";
import { memberRemovedEmail } from "@/lib/email/templates";
import { withAuthContext } from "@/lib/auth-context";
import { tier3log, tier3errorPayload } from "@/lib/debug-tier3";

// Spec §10 (leaveWorkspace) + §11 (removeMember).
// Both flows perform the same 3-table coordinated mutation:
//   1. DELETE workspace_members row(s) (revoke workspace access)
//   2. DELETE project_members row(s) for the user (cascade not auto:
//      project_members.user_id → profiles.id is ON DELETE CASCADE,
//      but we KEEP profiles to preserve historical references, so
//      project_members must be deleted explicitly per spec §10.3)
//   3. UPDATE profiles SET left_at = now() (soft-delete: profile row
//      stays so historical Requests/comments/decisions don't orphan;
//      UI shows "(no longer on team)" marker)
// Atomicity: relies on withDbSession's outer transaction wrapper
// (db/user.ts:67) — no explicit db.transaction() needed.
//
// Asymmetric post-success behavior (intentional per spec):
//   leaveWorkspace → redirect to /signup. Caller is exiting; spec
//     §10.4 prescribes a "You've left {workspace_name}" screen,
//     deferred to Phase D2 per parking-lot. /signup is the closest
//     existing route with the spec's "Sign up for a new workspace"
//     CTA semantics.
//   removeMember → revalidate × 2 + return {success: true}. Caller
//     is admin staying on /settings/members to remove more or close
//     the modal; UI handles inline confirmation.
//
// Audit logging policy: spec §10.6/§11.6 prescribe attempted +
// succeeded + blocked_owner per flow (3 events). Lane mirrors C2/C3
// precedent with single succeeded XOR blocked_owner event per call —
// see parking-lot for trade-off discussion. console.error rich-payload
// captures attempt context on mid-tx throws.
//
// Role-based access control: ALL role checks query workspace_members.role
// (not profiles.role). The two enums don't overlap — profiles.role is
// functional ("designer", "pm", "lead") while workspace_members.role is
// structural ("owner", "admin", "member", "guest"). Cross-table comparison
// would be structurally impossible (tsc-caught) or silent privilege
// escalation (stale profile.role vs current membership.role). CLAUDE.md
// Part 19 documents the dual-enum gotcha; WORKING-RULES.md "Enum-overlap
// verification" sub-bullet generalizes the discipline (codified at C4 close).

// Spec §11.2: caller must have admin or owner privileges to remove.
// These values come from workspace_members.role enum, not profiles.role.
const ADMIN_OR_OWNER = ["admin", "owner"] as const;

export async function leaveWorkspace(_formData: FormData) {
  tier3log("leaveWorkspace:entry", {});
  const result = await withAuthContext(async ({ profile, db }) => {
    tier3log("leaveWorkspace:auth-context-entered", {
      user_id: profile.id,
      profile_role: profile.role,
      org_id: profile.orgId,
    });

    // Fetch caller's workspace_members row — source of truth for role
    // checks (workspace_members.role, NOT profiles.role; see top-of-file
    // role-source comment).
    const [callerMembership] = await db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, profile.orgId),
          eq(workspaceMembers.userId, profile.id),
        ),
      );

    tier3log("leaveWorkspace:caller-membership", {
      found: !!callerMembership,
      role: callerMembership?.role ?? null,
    });

    // Defensive: profile exists but workspace_members row doesn't —
    // bootstrap drift case (shouldn't happen normally, but partial
    // cleanup or pre-C1 ghost-profiles could create it).
    if (!callerMembership) {
      tier3log("leaveWorkspace:early-return-membership-not-found", {});
      return { error: "Membership not found." };
    }

    // Spec §10.5: owners blocked. Must transfer ownership first (§9).
    if (callerMembership.role === "owner") {
      await db.insert(auditLog).values({
        workspaceId: profile.orgId,
        actorUserId: profile.id,
        eventType: "member.self_remove.blocked_owner",
        eventData: { user_id: profile.id },
      });
      tier3log("leaveWorkspace:owner-blocked-audit-completed", {});
      return {
        error:
          "You're the workspace owner. Transfer ownership before leaving.",
      };
    }

    // Workspace name for audit_log event_data.
    const [workspace] = await db
      .select({ name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, profile.orgId));

    tier3log("leaveWorkspace:workspace-fetch", {
      found: !!workspace,
      name: workspace?.name ?? null,
    });

    try {
      // 3-table mutation, atomic via outer withDbSession transaction.
      await db
        .delete(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, profile.orgId),
            eq(workspaceMembers.userId, profile.id),
          ),
        );
      tier3log("leaveWorkspace:delete-workspace_members-completed", {
        target_id: profile.id,
      });

      // project_members.user_id → profiles.id ON DELETE CASCADE, but
      // we're not deleting profiles. Explicit DELETE per spec §10.3.
      // Lane is single-workspace-per-user, so user_id alone scopes
      // correctly to the current workspace's teams.
      await db.delete(teamMemberships).where(eq(teamMemberships.userId, profile.id));
      tier3log("leaveWorkspace:delete-team_memberships-completed", {});

      // Soft-delete: KEEP profiles row, mark left_at to preserve
      // historical Request/comment/decision_log references (spec §10.3).
      await db
        .update(profiles)
        .set({ leftAt: sql`now()` })
        .where(eq(profiles.id, profile.id));
      tier3log("leaveWorkspace:update-profiles-leftAt-completed", {
        target_id: profile.id,
      });

      await db.insert(auditLog).values({
        workspaceId: profile.orgId,
        actorUserId: profile.id,
        eventType: "member.self_remove.succeeded",
        eventData: { workspace_name: workspace?.name ?? null },
      });
      tier3log("leaveWorkspace:insert-audit-log-completed", {});
    } catch (err) {
      tier3log("leaveWorkspace:catch", tier3errorPayload(err));
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[leaveWorkspace] mutation failed:", {
        actor_user_id: profile.id,
        workspace_id: profile.orgId,
        error: msg,
        timestamp: new Date().toISOString(),
      });
      return {
        error: "Something went wrong leaving the workspace. Please try again.",
      };
    }

    tier3log("leaveWorkspace:returning-success", {});
    return { success: true as const };
  });

  tier3log("leaveWorkspace:after-auth-context", {
    result_keys: result && typeof result === "object" ? Object.keys(result) : null,
  });

  if (result && typeof result === "object" && "status" in result) {
    return { error: result.error };
  }

  if ("success" in result && result.success) {
    // R3 lock: redirect to /signup (closest existing route with the
    // spec's "Sign up for a new workspace" CTA semantics). Bespoke
    // /left-workspace route deferred to Phase D2.
    tier3log("leaveWorkspace:redirecting-to-signup", {});
    revalidatePath("/signup");
    redirect("/signup");
  }

  return result;
}

export async function removeMember(formData: FormData) {
  tier3log("removeMember:entry", { keys: Array.from(formData.keys()) });
  const result = await withAuthContext(async ({ profile, db }) => {
    tier3log("removeMember:auth-context-entered", {
      user_id: profile.id,
      profile_role: profile.role,
      org_id: profile.orgId,
    });

    const targetUserId = formData.get("targetUserId") as string | null;

    if (!targetUserId) {
      tier3log("removeMember:early-return-no-target", {});
      return { error: "Select a member to remove." };
    }

    // Spec §11.2: self-removal is §10's leaveWorkspace flow.
    // Free check (no DB call) — runs before caller membership fetch.
    if (targetUserId === profile.id) {
      tier3log("removeMember:early-return-self", {});
      return { error: "Use Leave workspace to remove yourself." };
    }

    // Spec §11.2: caller must be owner or admin (workspace_members.role,
    // not profiles.role — see top-of-file role-source comment).
    const [callerMembership] = await db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, profile.orgId),
          eq(workspaceMembers.userId, profile.id),
        ),
      );

    tier3log("removeMember:caller-membership", {
      found: !!callerMembership,
      role: callerMembership?.role ?? null,
    });

    if (
      !callerMembership ||
      !ADMIN_OR_OWNER.includes(
        callerMembership.role as (typeof ADMIN_OR_OWNER)[number],
      )
    ) {
      tier3log("removeMember:early-return-not-admin", {
        callerMembership_present: !!callerMembership,
        role: callerMembership?.role ?? null,
      });
      return { error: "Only admins or the owner can remove members." };
    }

    // Look up target's workspace_members row in the caller's workspace.
    const [target] = await db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, profile.orgId),
          eq(workspaceMembers.userId, targetUserId),
        ),
      );

    tier3log("removeMember:target-membership", {
      found: !!target,
      role: target?.role ?? null,
    });

    if (!target) {
      tier3log("removeMember:early-return-target-not-found", {});
      return { error: "Member not found in this workspace." };
    }

    // Spec §11.2/§11.5: owner is protected. Admin can remove admin.
    if (target.role === "owner") {
      await db.insert(auditLog).values({
        workspaceId: profile.orgId,
        actorUserId: profile.id,
        eventType: "member.admin_remove.blocked_owner",
        eventData: {
          actor_user_id: profile.id,
          target_user_id: targetUserId,
        },
      });
      tier3log("removeMember:owner-blocked-audit-completed", {});
      return {
        error: "Cannot remove the workspace owner. Transfer ownership first.",
      };
    }

    // Fetch target's email + workspace name for §11.4 notification.
    // Pre-fetched before mutations so post-success email send has data
    // even after target's profile row is updated (left_at set).
    const [targetProfile] = await db
      .select({ email: profiles.email, fullName: profiles.fullName })
      .from(profiles)
      .where(eq(profiles.id, targetUserId));
    const [workspace] = await db
      .select({ name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, profile.orgId));

    tier3log("removeMember:pre-mutation-fetch", {
      target_profile_found: !!targetProfile,
      target_email: targetProfile?.email ?? null,
      workspace_found: !!workspace,
    });

    try {
      // Same 3-table mutation as leaveWorkspace, targeting targetUserId.
      await db
        .delete(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, profile.orgId),
            eq(workspaceMembers.userId, targetUserId),
          ),
        );
      tier3log("removeMember:delete-workspace_members-completed", {
        target_id: targetUserId,
      });

      await db
        .delete(teamMemberships)
        .where(eq(teamMemberships.userId, targetUserId));
      tier3log("removeMember:delete-team_memberships-completed", {});

      await db
        .update(profiles)
        .set({ leftAt: sql`now()` })
        .where(eq(profiles.id, targetUserId));
      tier3log("removeMember:update-profiles-leftAt-completed", {
        target_id: targetUserId,
      });

      await db.insert(auditLog).values({
        workspaceId: profile.orgId,
        actorUserId: profile.id,
        eventType: "member.admin_remove.succeeded",
        eventData: {
          actor_user_id: profile.id,
          target_user_id: targetUserId,
          target_email: targetProfile?.email ?? null,
        },
      });
      tier3log("removeMember:insert-audit-log-completed", {});
    } catch (err) {
      tier3log("removeMember:catch", tier3errorPayload(err));
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[removeMember] mutation failed:", {
        actor_user_id: profile.id,
        workspace_id: profile.orgId,
        target_user_id: targetUserId,
        error: msg,
        timestamp: new Date().toISOString(),
      });
      return {
        error: "Something went wrong removing the member. Please try again.",
      };
    }

    // Spec §11.4 notification email — fire-and-forget per established
    // pattern (C2 invites + C3 ownership). Email failure does not
    // roll back the removal (already committed when this fires).
    if (targetProfile?.email && workspace) {
      sendEmail({
        to: targetProfile.email,
        subject: `You've been removed from ${workspace.name}`,
        html: memberRemovedEmail({
          recipientName: targetProfile.fullName ?? "there",
          workspaceName: workspace.name,
          removedByName: profile.fullName ?? "An admin",
        }),
        templateName: "member_removed",
      });
    }

    tier3log("removeMember:returning-success", {});
    return { success: true as const };
  });

  tier3log("removeMember:after-auth-context", {
    result_keys: result && typeof result === "object" ? Object.keys(result) : null,
  });

  if (result && typeof result === "object" && "status" in result) {
    return { error: result.error };
  }

  if ("success" in result && result.success) {
    // R4 lock: revalidate the members list + dashboard settings,
    // return {success: true} for inline UI confirmation. Admin
    // stays on /settings/members.
    tier3log("removeMember:revalidating", {});
    revalidatePath("/settings/members");
    revalidatePath("/settings");
    return { success: true };
  }

  return result;
}

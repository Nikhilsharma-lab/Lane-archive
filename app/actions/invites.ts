"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { randomBytes } from "crypto";
import { createClient } from "@/lib/supabase/server";
import { db } from "@/db";
import { invites, organizations, teams, auditLog, workspaceMembers } from "@/db/schema";
import { eq, and, isNull } from "drizzle-orm";
import { sendEmail, APP_URL } from "@/lib/email";
import { inviteEmail } from "@/lib/email/templates";
import { acceptInviteMembership, getInviteContext } from "@/lib/bootstrap-access";
import { withAuthContext } from "@/lib/auth-context";
import {
  checkInviteCreateRateLimitAction,
  checkInviteAcceptRateLimitAction,
} from "@/lib/rate-limit";

// Spec §7/§8 enumerate only designer + PM accept flows.
// teamRoleEnum allows lead/contributor; v1 omits them from invitable roles.
// Future expansion: add to this list (no other code change required).
const VALID_TEAM_ROLES = ["pm", "designer"] as const;
type ValidTeamRole = (typeof VALID_TEAM_ROLES)[number];

// Sub-path B blocking copy (Lock #3, spec §7 Philosophy A).
// Same string for both detection paths: dup error message + ghost-user identities=[].
// Don't leak account existence beyond next-step UX.
const BLOCK_ERROR_COPY =
  "An account with this email already exists. Ask your team admin to add you directly via team settings.";

export async function createInvite(formData: FormData) {
  const result = await withAuthContext(async ({ profile, db }) => {
    // E4 / spec §4.8: rate-limit invite creation by owner_id (20 per hour).
    // Fires after auth context resolves (profile.id is the owner key) but
    // before any DB ops. Q-E4-7: workspace_id available → audit_log entry
    // written on rate-limit hit so the audit trail captures this attempt
    // for monitoring. Uses the user-scoped db (destructured from
    // withAuthContext) — RLS-respecting; .catch() handles any policy-
    // related failures gracefully without aborting the rate-limit response.
    const rateLimitResult = await checkInviteCreateRateLimitAction(profile.id);
    if (rateLimitResult) {
      await db
        .insert(auditLog)
        .values({
          workspaceId: profile.orgId,
          actorUserId: profile.id,
          eventType: "rate_limit.exceeded",
          eventData: {
            bucket: "invite-create",
            retry_after_seconds: rateLimitResult.retryAfter,
          },
        })
        .catch((err) => {
          console.error("[rate_limit] audit_log insert failed:", err);
        });
      return {
        error: rateLimitResult.error,
        errorCode: "rate_limited" as const,
      };
    }

    const email = formData.get("email") as string;
    const role = (formData.get("role") as string) || "designer";
    // Optional team payload (spec §6). Both NULL = workspace-only invite.
    const teamId = formData.get("teamId") as string | null;
    const teamRole = formData.get("teamRole") as string | null;

    if (!email) return { error: "Email is required" };

    const validRoles = ["pm", "designer", "developer", "lead", "admin"];
    if (!validRoles.includes(role)) return { error: "Invalid role" };

    // Structural-role short-circuit (parking-lot (af), 2026-05-22 P1 fix).
    // Workspace owners + admins can invite at any role tier regardless of
    // functional profile.role. Same workspace-role-override pattern as (u)'s
    // sidebar fix at lib/queries/nav.ts. Pre-fix: User-A with
    // workspace_members.role='owner' + profile.role='lead' was blocked from
    // inviting role='admin' (functional-lead-tier restriction overrode
    // structural-owner authority). Post-fix: workspace_members.role in
    // ('owner','admin') short-circuits the functional-role gates entirely;
    // members + guests preserve current behavior (full functional-role checks).
    const [wsMembership] = await db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, profile.orgId),
          eq(workspaceMembers.userId, profile.id),
        ),
      )
      .limit(1);
    const isWorkspacePrivileged =
      wsMembership?.role === "owner" || wsMembership?.role === "admin";

    if (!isWorkspacePrivileged) {
      if (profile.role !== "lead" && profile.role !== "admin") {
        return { error: "Only leads and admins can invite team members" };
      }

      const privilegedRoles = ["lead", "admin"];
      if (profile.role === "lead" && privilegedRoles.includes(role)) {
        return {
          error:
            "Leads can only invite designers, PMs, and developers. Contact an admin to invite leads or admins.",
        };
      }
    }

    // Team payload validation (Lock #2 sub-question — 4 distinct error cases).
    // Pre-INSERT existence check uses user-scoped db (RLS-honoring): zero rows
    // for both nonexistent + cross-org team_id collapse to one error message
    // — we don't leak cross-org existence (Philosophy A consistency).
    if (teamId && !teamRole) {
      return { error: "Team role required for team-scoped invite" };
    }
    if (teamRole && !teamId) {
      return { error: "Team required for team-scoped role" };
    }
    if (teamRole && !VALID_TEAM_ROLES.includes(teamRole as ValidTeamRole)) {
      return { error: "Invalid team role" };
    }
    if (teamId) {
      const [existingTeam] = await db
        .select({ id: teams.id })
        .from(teams)
        .where(and(eq(teams.id, teamId), eq(teams.orgId, profile.orgId)));
      if (!existingTeam) {
        return { error: "Team not found in this workspace" };
      }
    }

    // F2 manual-QA finding: pre-check for existing pending invite to surface
    // a friendly error instead of hitting invites_unique_pending_per_email_org
    // (migration 0013 partial unique index on (email, org_id) WHERE accepted_at
    // IS NULL). Without this pre-check, the constraint violation poisons the
    // withDbSession transaction (db/user.ts:67); the action's catch returns the
    // friendly error object, but transaction commit fails post-error and
    // rethrows the original PostgresError past the action layer — surfacing as
    // a 500 to the user. Pre-check avoids the constraint hit entirely so the
    // transaction commits cleanly with the user-facing error returned.
    const [existingPending] = await db
      .select({ id: invites.id })
      .from(invites)
      .where(
        and(
          eq(invites.email, email),
          eq(invites.orgId, profile.orgId),
          isNull(invites.acceptedAt),
        ),
      );
    if (existingPending) {
      return {
        error: "An invite for this email is already pending in this workspace.",
      };
    }

    const token = randomBytes(32).toString("hex");
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);

    try {
      await db.insert(invites).values({
        orgId: profile.orgId,
        email,
        token,
        role,
        invitedBy: profile.id,
        expiresAt,
        // Team columns: included only when both validated above.
        // Spread guards against undefined leaking into INSERT.
        ...(teamId && teamRole
          ? { teamId, teamRole: teamRole as ValidTeamRole }
          : {}),
      });
    } catch {
      return { error: "Failed to create invite" };
    }

    // §6.7: emit invite.created audit on success path. Mirrors Lane's
    // single-event-per-call policy (codified at C2/C3/C4); the spec's
    // .attempted variant is intentionally omitted — documented spec drift,
    // consistent with member.{self,admin}_remove.* triplets shipped at C4.
    // Fire-and-forget via .catch() per E4 audit_log integration precedent:
    // invite is already created; audit failure shouldn't bubble back to
    // user-facing error.
    await db
      .insert(auditLog)
      .values({
        workspaceId: profile.orgId,
        actorUserId: profile.id,
        eventType: "invite.created",
        eventData: {
          invited_email_domain: email.split("@")[1] ?? "unknown",
          functional_role: role,
          team_scoped: !!(teamId && teamRole),
        },
      })
      .catch((err) => {
        console.error("[invite.created] audit_log insert failed:", err);
      });

    const [org] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, profile.orgId));
    const inviteUrl = `${APP_URL}/invite/${token}`;

    sendEmail({
      to: email,
      subject: `You've been invited to ${org?.name ?? "Lane"}`,
      html: inviteEmail({
        invitedByName: profile.fullName ?? "Your team lead",
        orgName: org?.name ?? "Lane",
        role,
        inviteUrl,
      }),
    });

    // Revalidate the settings/members surface so the new pending invite
    // appears in the list. Route group `(settings)` is URL-invisible —
    // actual route is /settings/members, NOT /dashboard/settings/members.
    // See WORKING-RULES "Route-group revalidatePath verification".
    revalidatePath("/settings/members");
    revalidatePath("/settings");

    return { success: true, token };
  });

  if (result && typeof result === "object" && "status" in result) {
    return { error: result.error };
  }

  return result;
}

export async function acceptInvite(token: string, formData: FormData) {
  // E4 / spec §4.8: rate-limit invite-accept attempts by client IP (10 per
  // hour). Fires before token lookup — rejects token-enumeration attacks
  // cheaply. Q-E4-7: on rate-limit hit, attempt to look up the invite to
  // capture workspace_id for audit_log; if token is invalid (no matching
  // invite), audit_log entry is skipped (no useful workspace_id to log).
  const rateLimitResult = await checkInviteAcceptRateLimitAction();
  if (rateLimitResult) {
    const inviteForAudit = await getInviteContext(token).catch(() => null);
    if (inviteForAudit?.orgId) {
      await db
        .insert(auditLog)
        .values({
          workspaceId: inviteForAudit.orgId,
          actorUserId: null, // pre-auth in invite-accept flow
          eventType: "rate_limit.exceeded",
          eventData: {
            bucket: "invite-accept",
            retry_after_seconds: rateLimitResult.retryAfter,
          },
        })
        .catch((err) => {
          console.error("[rate_limit] audit_log insert failed:", err);
        });
    }
    return {
      error: rateLimitResult.error,
      errorCode: "rate_limited" as const,
    };
  }

  const invite = await getInviteContext(token);
  if (!invite) return { error: "Invalid invite link" };
  if (invite.acceptedAt) return { error: "This invite has already been used" };
  // E4 Commit 1 addendum (2nd instance of the latent class fixed at 5e5f9ee):
  // postgres-js returns timestamptz columns as strings at runtime even though
  // Drizzle types expiresAt as Date. The bare `>` comparison silently coerces
  // the string to NaN, making the expired branch always fall through. Wrap
  // with `new Date(...)` to coerce to a proper Date for the comparison.
  // Strengthens Working Rule "Print runtime types when verifying production
  // code paths" (codified at D-Playwright Commit 3) — 2nd instance in
  // production code, this one caught during E4 PART 0 recon as a side-effect
  // finding rather than via deliberate programmatic smoke.
  if (new Date() > new Date(invite.expiresAt)) {
    return { error: "This invite has expired. Ask your team lead to send a new one." };
  }

  const supabase = await createClient();
  const email = formData.get("email") as string;
  const password = formData.get("password") as string;
  const fullName = formData.get("fullName") as string;

  // Ensure the submitted email matches the invited email
  if (email.toLowerCase().trim() !== invite.email.toLowerCase().trim()) {
    return { error: "This invite was sent to a different email address" };
  }

  // Sign up. Sub-path A (no account): proceeds. Sub-path B (existing account):
  // BLOCK per spec §7 Philosophy A. Two detection paths converge to BLOCK:
  //   1. signUp error.message contains "already registered"
  //   2. signUp success with empty identities (Supabase ghost-user pattern)
  // Sub-path C (email mismatch) was pre-checked above; RPC re-validates server-side.
  const { data, error } = await supabase.auth.signUp({ email, password });

  if (error) {
    if (
      error.message.toLowerCase().includes("already registered") ||
      error.message.toLowerCase().includes("already been registered")
    ) {
      return { error: BLOCK_ERROR_COPY };
    }
    return { error: error.message };
  }

  if (!data.user) return { error: "Signup failed" };
  if (data.user.identities?.length === 0) {
    return { error: BLOCK_ERROR_COPY };
  }

  const userId = data.user.id;
  // Post-signup sign-in establishes session for redirect to /dashboard.
  const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
  if (signInError) {
    return { error: "Account created but could not sign in. Try signing in manually." };
  }

  // RPC call with rich-payload logging (mirror C1 Lock B) + 4-case
  // error mapping + orphaned-accept drift guard.
  let result: { orgId: string; profileCreated: boolean };
  try {
    result = await acceptInviteMembership({ token, userId, fullName, email });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Token NOT logged (sensitive). org_id from invite context for correlation.
    console.error("[acceptInvite] membership RPC failed:", {
      user_id: userId,
      email,
      org_id: invite.orgId,
      error: msg,
      timestamp: new Date().toISOString(),
    });
    // Map RPC error messages to user-facing copy. Branches 2-3 are
    // race-condition coverage (invite expires/invalidates between pre-check
    // and RPC); rare but defensive (kept per refinement #2).
    if (msg.toLowerCase().includes("different email")) {
      return { error: "This invite was sent to a different email address" };
    }
    if (msg.toLowerCase().includes("expired")) {
      return { error: "This invite has expired. Ask your team lead to send a new one." };
    }
    if (msg.toLowerCase().includes("invalid invite")) {
      return { error: "Invalid invite link" };
    }
    return {
      error: "Something went wrong accepting your invite. Please try again or contact support.",
    };
  }

  // Idempotent re-accept guard: RPC returns {orgId: null} when invite was
  // previously accepted but no matching profile exists (drift case per
  // migration 0013 RPC lines 65-67).
  if (!result.orgId) {
    console.error("[acceptInvite] orphaned-accept drift:", {
      user_id: userId,
      email,
      org_id: invite.orgId,
      timestamp: new Date().toISOString(),
    });
    return {
      error: "Could not complete invite acceptance. Contact your team admin.",
    };
  }

  // §7.2: emit invite.accept.succeeded audit on success path. Mirrors
  // Lane's single-event-per-call policy (codified at C2/C3/C4 + d1-batch
  // G6-A precedent for invite.created); the spec's .attempted variant
  // is intentionally omitted — documented spec drift consistent with
  // member.{self,admin}_remove.* triplets shipped at C4.
  // Fire-and-forget via .catch() per E4 + d1-batch precedent: invite
  // already accepted; audit failure shouldn't bubble back to user.
  await db
    .insert(auditLog)
    .values({
      workspaceId: result.orgId,
      actorUserId: userId,
      eventType: "invite.accept.succeeded",
      eventData: {
        invite_email: email,
        functional_role: invite.role,
      },
    })
    .catch((err) => {
      console.error("[invite.accept.succeeded] audit_log insert failed:", err);
    });

  revalidatePath("/dashboard");
  redirect("/dashboard");
}

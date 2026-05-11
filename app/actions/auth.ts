"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { bootstrapOrganizationMembership } from "@/lib/bootstrap-access";
import { sendSignupNotificationEmail } from "@/lib/email";
import { checkSignupRateLimitAction } from "@/lib/rate-limit";
import { db } from "@/db";
import { workspaceMembers, auditLog } from "@/db/schema";

export async function login(formData: FormData) {
  const supabase = await createClient();

  const { error } = await supabase.auth.signInWithPassword({
    email: formData.get("email") as string,
    password: formData.get("password") as string,
  });

  if (error) return { error: error.message };

  revalidatePath("/", "layout");
  redirect("/dashboard");
}

export async function signup(formData: FormData) {
  // E4 / spec §4.8: rate-limit signup by IP (5 per hour). Fires before any
  // DB ops or input validation — rejects spam attempts cheaply. Q-E4-7:
  // signup is pre-workspace, so audit_log can't capture this event (NOT
  // NULL workspace_id constraint per D5); the checker logs to console.warn
  // with the offending IP for monitoring.
  const rateLimitResult = await checkSignupRateLimitAction();
  if (rateLimitResult) {
    return {
      error: rateLimitResult.error,
      errorCode: "rate_limited" as const,
    };
  }

  const supabase = await createClient();

  const email = formData.get("email") as string;
  const password = formData.get("password") as string;
  const fullName = formData.get("fullName") as string;
  const orgName = formData.get("orgName") as string;

  // Spec §5.5: workspace name length validation (Q-D5-4 lock).
  if (orgName.length > 100) {
    return { error: "Workspace name is too long." };
  }

  // §5.6 partial_signup recovery: stash orgName + fullName in user_metadata
  // so ensureBootstrapped() can auto-recover if the user lands on /dashboard
  // with auth.users row but no workspace_members row (e.g., bootstrap failed
  // mid-flow, server crashed, admin-created user without bootstrap).
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: {
        full_name: fullName,
        pending_org_name: orgName,
        pending_full_name: fullName,
      },
    },
  });

  // Spec §5.5 + Q-D5-1 lock: email-already-registered → spec-compliant error
  // with errorCode for page to render Sign in link. NO auto-recovery via
  // signInWithPassword (the previous expedient conflated signup with sign-in
  // semantics; spec is unambiguous: "[Sign in](/login)" is the prescribed UX).
  // Two detection paths converge: error.message includes "already registered"
  // OR signUp success with empty identities[] (Supabase ghost-user pattern).
  if (error) {
    if (
      error.message.toLowerCase().includes("already registered") ||
      error.message.toLowerCase().includes("already been registered")
    ) {
      return {
        error: "An account with this email already exists.",
        errorCode: "email_already_registered" as const,
      };
    }
    return { error: error.message };
  }

  if (!data.user) return { error: "Signup failed" };
  if (data.user.identities?.length === 0) {
    return {
      error: "An account with this email already exists.",
      errorCode: "email_already_registered" as const,
    };
  }

  const userId = data.user.id;

  // Sign in explicitly to ensure session cookie is set on the just-created user.
  // (NOT auto-recovery — this is normal signup flow establishing the session.)
  const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
  if (signInError) return { error: signInError.message };

  // bootstrap_organization_membership is idempotent — safe to call even if
  // profile already exists; the SQL function returns early in that case.
  const baseSlug = orgName.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
  const slug = `${baseSlug}-${Math.random().toString(36).slice(2, 6)}`;
  let bootstrapResult: { orgId: string; profileCreated: boolean };
  try {
    const result = await bootstrapOrganizationMembership({
      userId,
      orgName,
      slug,
      fullName,
      email,
    });
    if (!result) throw new Error("bootstrap_organization_membership returned no result");
    bootstrapResult = result;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[signup] workspace bootstrap failed:", {
      user_id: userId,
      email,
      error: msg,
      timestamp: new Date().toISOString(),
    });
    return { error: "Something went wrong setting up your workspace. Please try again or contact support." };
  }

  // Spec §5.7 audit event — Q-D5-2 lock with Lane single-event-per-call
  // policy adjustment (parking-lot precedent from C2/C3/C4 + audit_log.workspace_id
  // is NOT NULL so .attempted/.failed pre-workspace events can't fire).
  // Single auth.signup.succeeded captures the durable signal; console.error
  // rich-payload above covers failed-state observability.
  await db.insert(auditLog).values({
    workspaceId: bootstrapResult.orgId,
    actorUserId: userId,
    eventType: "auth.signup.succeeded",
    eventData: {
      workspace_id: bootstrapResult.orgId,
      user_id: userId,
      email_domain: email.split("@")[1] ?? "unknown",
    },
  });

  // Spec §4.8 / §5 — founder notification on every signup. Fire-and-forget
  // (`void`) so a slow/failed Resend call never blocks the user's redirect
  // to /dashboard. Wrapper no-ops if LANE_FOUNDER_EMAIL is unset (e.g., CI).
  // Q-E1-1 lock: env-var-driven recipient; no fallback to EMAIL_FROM.
  void sendSignupNotificationEmail({
    email,
    fullName,
    orgName,
    signedUpAt: new Date().toISOString(),
  });

  revalidatePath("/", "layout");
  redirect("/dashboard");
}

type BootstrapStatus =
  | { status: "ok" }
  | { status: "recovered"; workspace_id: string }
  | { status: "needs_workspace_setup" }
  | { status: "needs_completion"; workspace_id: string };

/**
 * §5.6 partial_signup recovery — for users who hit /dashboard with an
 * auth.users row but no workspace_members row (e.g., admin-created user
 * without bootstrap, or signup() bootstrap failure path).
 *
 * Behavior:
 *   - Fast path: membership exists
 *     - workspace_members.onboarded_at NOT NULL → {status: "ok"}
 *     - workspace_members.onboarded_at IS NULL → {status: "needs_completion",
 *       workspace_id: ...} (caller redirects to /onboarding so user can
 *       finish onboarding flow). Q-AUTH-5 (c) hybrid + Auth Arc spec §4.3:
 *       defensive branch surfacing "stuck account" state visibly rather
 *       than infinite-looping on /dashboard ↔ /onboarding.
 *   - Slow path: read auth.users.user_metadata stash from signup()
 *     - metadata present → re-run idempotent bootstrap → {status: "recovered"}
 *     - metadata absent → {status: "needs_workspace_setup"} (caller redirects
 *       to /signup?recovery=needs_setup so user can re-enter org name)
 *   - Any failure (admin client, recovery bootstrap) → {status: "needs_workspace_setup"}
 *     with rich-payload console.error for observability.
 *
 * Bootstrap RPC is idempotent (B1 verified) — safe to retry.
 */
export async function ensureBootstrapped(userId: string): Promise<BootstrapStatus> {
  // FAST PATH: membership already exists. Check onboarded_at:
  //   - row exists + onboarded_at NOT NULL → fully onboarded → "ok"
  //   - row exists + onboarded_at IS NULL → mid-onboarding state →
  //     "needs_completion" (caller redirects to /onboarding); per
  //     Q-AUTH-5 (c) hybrid + Auth Arc spec §4.3.
  // Note: workspace_members.onboarded_at is the column (Step 4 canon-16
  // sub-class A finding; profiles.onboarded_at does not exist).
  const existingMembership = await db
    .select({
      workspaceId: workspaceMembers.workspaceId,
      onboardedAt: workspaceMembers.onboardedAt,
    })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.userId, userId))
    .limit(1);

  if (existingMembership.length > 0) {
    const [row] = existingMembership;
    if (!row.onboardedAt) {
      return {
        status: "needs_completion",
        workspace_id: row.workspaceId,
      };
    }
    return { status: "ok" };
  }

  // SLOW PATH: read user_metadata stash for recovery
  const adminClient = createAdminClient();
  const { data: userData, error: adminError } = await adminClient.auth.admin.getUserById(userId);

  if (adminError || !userData?.user) {
    console.error("[ensureBootstrapped] admin.getUserById failed:", {
      user_id: userId,
      error: adminError?.message ?? "no user returned",
      timestamp: new Date().toISOString(),
    });
    return { status: "needs_workspace_setup" };
  }

  const metadata = userData.user.user_metadata ?? {};
  const pendingOrgName = metadata.pending_org_name as string | undefined;
  const pendingFullName = metadata.pending_full_name as string | undefined;
  const email = userData.user.email;

  if (!pendingOrgName || !pendingFullName || !email) {
    return { status: "needs_workspace_setup" };
  }

  // Match signup()'s slug pattern (lowercase + dash-collapse + 4-char random suffix).
  // Slug uniqueness is irrelevant for idempotent bootstrap (lookup is by user_id),
  // but matching the format keeps recovered orgs visually consistent with
  // form-created orgs.
  const baseSlug = pendingOrgName.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
  const slug = `${baseSlug}-${Math.random().toString(36).slice(2, 6)}`;

  try {
    const { orgId } = await bootstrapOrganizationMembership({
      userId,
      orgName: pendingOrgName,
      slug,
      fullName: pendingFullName,
      email,
    });
    return { status: "recovered", workspace_id: orgId };
  } catch (recoveryError) {
    const errorMessage = recoveryError instanceof Error ? recoveryError.message : String(recoveryError);
    console.error("[ensureBootstrapped] recovery bootstrap failed:", {
      user_id: userId,
      email,
      error: errorMessage,
      timestamp: new Date().toISOString(),
    });
    return { status: "needs_workspace_setup" };
  }
}

export async function logout() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

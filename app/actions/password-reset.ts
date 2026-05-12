"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkForgotPasswordRateLimitAction } from "@/lib/rate-limit";
import { sendForgotPasswordEmail } from "@/lib/email";

/**
 * Auth Arc Group C — Forgot/reset password actions.
 *
 * §5.2 server actions per auth-arc-spec §5.2 + Q-AUTH-9 + Q-AUTH-10 locks.
 *
 * **Q-AUTH-9 mechanism (§5.3 Path B)**: Lane sends recovery email via
 * Resend. `supabase.auth.admin.generateLink({type:'recovery'})` produces
 * the action_link token-bearing URL WITHOUT sending; Lane composes the
 * branded email via lib/email/templates.ts forgotPasswordEmail + pushes
 * through the sendEmail chokepoint. Supabase Auth's default recovery
 * template stays at its default config + is never triggered.
 *
 * **Q-AUTH-10**: /reset-password page server-side pre-validates session
 * (Supabase's /verify endpoint sets the cookie when the user clicks the
 * action_link; if the page is reached without that flow, no valid
 * session exists, page renders error state). completePasswordReset uses
 * the established session to call supabase.auth.updateUser({password}).
 *
 * Pre-auth context for requestPasswordReset: no withAuthContext wrap
 * (no user session yet); audit via console.log (matches signup
 * pre-bootstrap precedent at app/actions/auth.ts:200-208;
 * audit_log.workspace_id NOT NULL blocks pre-workspace events).
 *
 * Email enumeration protection: requestPasswordReset ALWAYS redirects
 * to /forgot-password?sent=1 regardless of whether the email maps to a
 * Lane account. Never leak account existence.
 */

/**
 * Request a password-reset email. Always succeeds from the user's
 * perspective; failure modes are logged server-side but never surfaced.
 *
 * Flow:
 *   1. Email field validation
 *   2. IP-rate-limit check (Q-AUTH-3)
 *   3. admin.generateLink({type:'recovery'}) — produces token+URL
 *      without sending. If user not found → silently skip step 4
 *      (enumeration protection).
 *   4. Lookup recipient name (best-effort) + send branded email via
 *      sendForgotPasswordEmail (sendEmail chokepoint).
 *   5. console.log audit (pre-auth context).
 *   6. Always redirect to /forgot-password?sent=1.
 */
export async function requestPasswordReset(formData: FormData) {
  const emailRaw = formData.get("email");
  const email = typeof emailRaw === "string" ? emailRaw.trim() : null;

  if (!email) {
    return { error: "Email required." };
  }

  // Q-AUTH-3 rate-limit (5 req / 1 hour / per-IP)
  const rateLimit = await checkForgotPasswordRateLimitAction();
  if (rateLimit) {
    return {
      error: rateLimit.error,
      errorCode: "rate_limited" as const,
      retryAfter: rateLimit.retryAfter,
    };
  }

  const emailDomain = email.split("@")[1] ?? "unknown";

  // Path B: generate the action_link without sending. Supabase's recovery
  // template stays unused; Lane sends the branded email through Resend.
  let actionLink: string | null = null;
  let recipientName = "there";

  try {
    const admin = createAdminClient();
    // redirectTo routes through Lane's /auth/callback (PKCE exchange
    // handler at app/auth/callback/route.ts) which calls
    // supabase.auth.exchangeCodeForSession + sets the Lane-domain
    // session cookie via @supabase/ssr. Supabase adds ?code=... +
    // ?type=recovery on the redirect; the callback detects
    // type=recovery and routes to /reset-password (no query-param
    // /next= passing needed — keeps Supabase redirect-URL whitelist
    // matching exact-path, avoiding wildcard whitelist requirement).
    // PKCE-flow (vs implicit hash-fragment) is forced by
    // flowType:'pkce' on createAdminClient (lib/supabase/admin.ts).
    const { data, error } = await admin.auth.admin.generateLink({
      type: "recovery",
      email,
      options: {
        redirectTo: `${process.env.NEXT_PUBLIC_APP_URL}/auth/callback`,
      },
    });

    if (error || !data?.properties?.action_link) {
      // User not found OR other Supabase error. Email enumeration
      // protection: log + redirect; never leak existence to client.
      console.log("[password_reset.requested]", {
        email_domain: emailDomain,
        outcome: "skip_send",
        error: error?.message ?? "no action_link in response",
        timestamp: new Date().toISOString(),
      });
    } else {
      actionLink = data.properties.action_link;
      const metadata = data.user?.user_metadata as
        | Record<string, unknown>
        | undefined;
      if (typeof metadata?.full_name === "string") {
        recipientName = metadata.full_name;
      }
    }
  } catch (err) {
    // Defensive: any admin client surprise (env config, network) should
    // not leak. Log + fall through to redirect.
    console.error("[password_reset.requested] admin.generateLink threw:", {
      email_domain: emailDomain,
      error: err instanceof Error ? err.message : String(err),
      timestamp: new Date().toISOString(),
    });
  }

  // Send only when we have a valid action_link. Fire-and-forget pattern:
  // email failure is logged inside sendEmail but should not block the
  // user-facing flow (always redirect to confirmation).
  if (actionLink) {
    try {
      await sendForgotPasswordEmail({
        to: email,
        recipientName,
        resetLink: actionLink,
      });
      console.log("[password_reset.requested]", {
        email_domain: emailDomain,
        outcome: "sent",
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      console.error("[password_reset.requested] sendForgotPasswordEmail threw:", {
        email_domain: emailDomain,
        error: err instanceof Error ? err.message : String(err),
        timestamp: new Date().toISOString(),
      });
    }
  }

  // Always redirect — no enumeration leak. The ?sent=1 banner renders
  // the same regardless of whether an email was actually sent.
  redirect("/forgot-password?sent=1");
}

/**
 * Complete a password reset using the session established at
 * /reset-password page load. Server-side validates new-password shape
 * (Lane-side min-8, UX parity with signup) BEFORE calling Supabase
 * Auth's updateUser. On success → /login?recovery=success banner.
 *
 * Session prerequisite: caller must reach this action via the
 * /reset-password form, which only renders when a valid recovery
 * session exists (Q-AUTH-10 server-side pre-validation in page
 * component). updateUser() then operates on that established session.
 */
export async function completePasswordReset(formData: FormData) {
  const newPasswordRaw = formData.get("newPassword");
  const confirmPasswordRaw = formData.get("confirmPassword");

  const newPassword =
    typeof newPasswordRaw === "string" ? newPasswordRaw : null;
  const confirmPassword =
    typeof confirmPasswordRaw === "string" ? confirmPasswordRaw : null;

  if (!newPassword || !confirmPassword) {
    return { error: "Both password fields are required." };
  }

  if (newPassword !== confirmPassword) {
    return { error: "Passwords do not match." };
  }

  // Lane-side min-8 (UX parity with signup; HTML5 minLength enforces
  // client-side, this guards against direct action invocation).
  if (newPassword.length < 8) {
    return { error: "Password must be at least 8 characters." };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({
    password: newPassword,
  });

  if (error) {
    console.error("[completePasswordReset] updateUser failed:", {
      error: error.message,
      timestamp: new Date().toISOString(),
    });
    return {
      error:
        "Could not update password. The reset link may have expired — request a new one.",
    };
  }

  // Success: explicitly sign out the recovery session before redirecting
  // to /login. Without this, the user remains authenticated via the
  // recovery cookie — Lane's middleware would then redirect them away
  // from /login to /dashboard, bypassing the "Password reset complete"
  // banner UX. Signing out also enforces that the user re-enters the
  // new password (security positive: confirms they remember it).
  await supabase.auth.signOut();
  redirect("/login?recovery=success");
}

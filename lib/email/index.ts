import { Resend } from "resend";
import postgres from "postgres";
import {
  autoPromotedToOwnerEmail,
  figmaDriftEmail,
  forgotPasswordEmail,
  signupNotificationEmail,
  weeklyDigestEmail,
} from "./templates";

// Belt and suspenders: refuse to load the module if misconfigured.
// NODE_ENV=production with ENABLE_TEST_EMAIL_CAPTURE=true is a
// security issue (test capture would silently swallow real customer
// email). Mirrors the production guard in scripts/run-sql-tests.mjs.
if (
  process.env.NODE_ENV === "production" &&
  process.env.ENABLE_TEST_EMAIL_CAPTURE === "true"
) {
  throw new Error(
    "Refusing to load lib/email: NODE_ENV=production with " +
      "ENABLE_TEST_EMAIL_CAPTURE=true. This would cause outbound " +
      "customer emails to be captured instead of sent. " +
      "Fix: unset ENABLE_TEST_EMAIL_CAPTURE in production environment."
  );
}

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

const FROM = process.env.EMAIL_FROM?.trim() || "Lane <notifications@send.uselane.app>";
const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "https://lane.app";

export { APP_URL };

// Lazy-init the capture client only when actually needed.
// Keeps lib/email import cheap for modules that never send email.
let captureSql: ReturnType<typeof postgres> | null = null;

function getCaptureClient() {
  if (!captureSql) {
    const url = process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL;
    if (!url) {
      throw new Error(
        "captureSentEmail requires DIRECT_DATABASE_URL or DATABASE_URL. " +
          "This fires only when NODE_ENV!=production AND " +
          "ENABLE_TEST_EMAIL_CAPTURE=true — check your test env config."
      );
    }
    captureSql = postgres(url, { max: 1, connect_timeout: 8 });
  }
  return captureSql;
}

async function captureSentEmail(params: {
  to_address: string;
  subject: string;
  body_html: string;
  template_name: string | null;
}) {
  const sql = getCaptureClient();
  await sql`
    INSERT INTO sent_emails (to_address, subject, body_html, template_name)
    VALUES (${params.to_address}, ${params.subject}, ${params.body_html}, ${params.template_name})
  `;
}

interface SendEmailParams {
  to: string | string[];
  subject: string;
  html: string;
  templateName?: string; // optional, for fixture queryability
}

/**
 * Send an email via Resend.
 * Silently no-ops if RESEND_API_KEY is not set (local dev without email).
 *
 * Test capture: when NODE_ENV!=production AND ENABLE_TEST_EMAIL_CAPTURE=true,
 * writes to the dev_only sent_emails table instead of calling Resend.
 */
export async function sendEmail({ to, subject, html, templateName }: SendEmailParams): Promise<void> {
  // Capture errors intentionally propagate — unlike real-send errors
  // below which are swallowed to keep user flows resilient, capture
  // errors are test infrastructure failures that should fail loudly.
  //
  // Test capture path: write to sent_emails, skip Resend entirely.
  // Gated by NODE_ENV check + explicit opt-in env var so production
  // never hits this branch even if ENABLE_TEST_EMAIL_CAPTURE leaks in.
  // MUST come before the !resend check so capture fires even when
  // RESEND_API_KEY is unset (dev / CI scenarios).
  if (
    process.env.NODE_ENV !== "production" &&
    process.env.ENABLE_TEST_EMAIL_CAPTURE === "true"
  ) {
    const recipients = Array.isArray(to) ? to : [to];
    for (const recipient of recipients) {
      await captureSentEmail({
        to_address: recipient,
        subject,
        body_html: html,
        template_name: templateName ?? null,
      });
    }
    return; // do not call Resend
  }

  if (!resend) {
    console.log(`[email] RESEND_API_KEY not set — skipping email to ${to}: ${subject}`);
    return;
  }
  try {
    // Resend SDK v3+ does NOT throw on validation errors (invalid from
    // domain, rate limit, blocked recipient, content rejection, etc.);
    // it returns {data: null, error: {...}}. Without destructuring, those
    // rejections are swallowed silently. Surface them via console.error
    // (same shape as the throw-catch below) so dev/production logs
    // capture the failure mode. F2 manual QA root-cause: 4 actions
    // succeeded in UI but Resend dashboard had zero entries because
    // EMAIL_FROM=Gmail was rejected at API ingress + this missing
    // destructure swallowed the rejection.
    // 2026-05-17: durable fix landed at line 29 (?.trim() || ...) against the 2026-05-16 production-EMAIL_FROM whitespace + drift recurrence; Fix 2 (2026-05-05) only fixed .env.local.
    const { error } = await resend.emails.send({
      from: FROM,
      to,
      subject,
      html,
    });
    if (error) {
      console.error("[email] Resend API rejected:", {
        error,
        to,
        subject,
        from: FROM,
      });
      return;
    }
  } catch (err) {
    // Network/client exceptions only — Resend SDK validation errors
    // come through the {error} response shape above, not exceptions.
    // Never let email failure break the main flow.
    console.error("[email] Failed to send (exception):", err);
  }
}

/**
 * Notify the dev owner when the designer updates Figma post-handoff.
 * Silently no-ops if RESEND_API_KEY is not set.
 */
export async function sendFigmaDriftEmail(params: {
  to: string;
  requestTitle: string;
  requestUrl: string;
  designerName: string;
}): Promise<void> {
  if (!resend) {
    console.log(`[email] RESEND_API_KEY not set — skipping figma drift email to ${params.to}`);
    return;
  }
  const { subject, html } = figmaDriftEmail({
    requestTitle: params.requestTitle,
    requestUrl: params.requestUrl,
    designerName: params.designerName,
  });
  await sendEmail({ to: params.to, subject, html });
}

/**
 * Send the Friday weekly digest email to a lead/admin.
 * First-digest emails get a short onboarding preamble.
 * Silently no-ops if RESEND_API_KEY is not set.
 */
export async function sendWeeklyDigestEmail(params: {
  to: string;
  digestHeadline: string;
  shippedThisWeek: string;
  teamHealth: string;
  standout: string;
  recommendations: string[];
  isFirstDigest: boolean;
}): Promise<void> {
  if (!resend) {
    console.log(`[email] RESEND_API_KEY not set — skipping weekly digest email to ${params.to}`);
    return;
  }
  const { subject, html } = weeklyDigestEmail({
    digestHeadline: params.digestHeadline,
    shippedThisWeek: params.shippedThisWeek,
    teamHealth: params.teamHealth,
    standout: params.standout,
    recommendations: params.recommendations,
    isFirstDigest: params.isFirstDigest,
  });
  await sendEmail({ to: params.to, subject, html });
}

/**
 * Notify the founder when a new user signs up for Lane (spec §4.8 / §5).
 * Recipient is read from LANE_FOUNDER_EMAIL env var per Q-E1-1 lock; if
 * the env var is unset the wrapper no-ops with a console.log so dev/test
 * environments without founder-email configuration don't surface errors.
 *
 * Pattern note: this wrapper routes through the sendEmail chokepoint
 * (NOT a direct Resend call) so test capture works uniformly. Explicit
 * choice to avoid the !resend early-return drift used by sendFigmaDriftEmail
 * + sendWeeklyDigestEmail (parking-lotted 2026-04-20).
 *
 * Fire-and-forget by design — caller should `void` this. If founder email
 * delivery fails, signup still completes successfully.
 */
export async function sendSignupNotificationEmail(params: {
  email: string;
  fullName: string;
  orgName: string;
  signedUpAt: string;
}): Promise<void> {
  const founderEmail = process.env.LANE_FOUNDER_EMAIL;
  if (!founderEmail) {
    console.log(
      `[email] LANE_FOUNDER_EMAIL not set — skipping signup notification for ${params.email}`,
    );
    return;
  }
  const emailDomain = params.email.split("@")[1] ?? "unknown";
  const { subject, html } = signupNotificationEmail({
    email: params.email,
    fullName: params.fullName,
    orgName: params.orgName,
    signedUpAt: params.signedUpAt,
    emailDomain,
  });
  await sendEmail({
    to: founderEmail,
    subject,
    html,
    templateName: "signup_notification",
  });
}

/**
 * Notify the auto-promoted admin when an orphaned workspace's resolve-orphans
 * cron promotes them to owner (spec §12.5). Recipient is the promoted admin's
 * email — passed as a param (NOT read from env), since recipient varies per
 * promotion event. Caller is responsible for looking up the email from
 * profiles table before invoking this wrapper.
 *
 * Pattern note: routes through the sendEmail chokepoint (NOT a direct Resend
 * call) so test capture works uniformly. Explicit choice to avoid the !resend
 * early-return drift used by sendFigmaDriftEmail + sendWeeklyDigestEmail
 * (parking-lotted 2026-04-20).
 *
 * Caller (E3 cron) wraps this in `.catch()` so an email failure logs but
 * doesn't fail the whole orphan-resolve operation. The wrapper itself does
 * NOT swallow errors — that's the caller's choice per Q-E3-4 lock.
 */
export async function sendAutoPromotedToOwnerEmail(params: {
  recipientEmail: string;
  recipientName: string;
  workspaceName: string;
}): Promise<void> {
  const { subject, html } = autoPromotedToOwnerEmail({
    recipientName: params.recipientName,
    workspaceName: params.workspaceName,
  });
  await sendEmail({
    to: params.recipientEmail,
    subject,
    html,
    templateName: "auto_promoted_to_owner",
  });
}

/**
 * Send a forgot-password recovery email (Auth Arc Group C §5.3 Path B).
 *
 * Per Q-AUTH-9 lock: Lane sends recovery email via Resend, NOT through
 * Supabase Auth's default send path. `resetLink` is the action_link
 * returned by supabase.auth.admin.generateLink({type:'recovery'}) —
 * Supabase produces the token-bearing URL without sending; this wrapper
 * composes the branded email + pushes through sendEmail chokepoint
 * (same pattern as sendSignupNotificationEmail, sendAutoPromotedToOwnerEmail).
 *
 * Caller (app/actions/password-reset.ts requestPasswordReset) wraps this
 * in try/catch + redirects regardless of send outcome — email-enumeration
 * protection means the user-facing /forgot-password?sent=1 banner fires
 * the same whether send succeeded or not.
 */
export async function sendForgotPasswordEmail(params: {
  to: string;
  recipientName: string;
  resetLink: string;
}): Promise<void> {
  const { subject, html } = forgotPasswordEmail({
    recipientName: params.recipientName,
    resetLink: params.resetLink,
  });
  await sendEmail({
    to: params.to,
    subject,
    html,
    templateName: "forgot_password",
  });
}

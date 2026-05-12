import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { headers } from "next/headers";
import { NextResponse } from "next/server";

/**
 * Resolves whether rate limiting should be active based on environment config.
 *
 * Fails closed in production: if Upstash is not configured, throws rather
 * than silently skipping rate limits — a production deploy without rate
 * limiting is how AI-cost runaway happens. Dev and test warn and skip
 * (consistent with selectUserSessionDatabaseUrl in db/user.ts).
 */
export function selectRateLimiterConfig(env: {
  UPSTASH_REDIS_REST_URL?: string;
  UPSTASH_REDIS_REST_TOKEN?: string;
  NODE_ENV?: string;
}):
  | { enabled: true; url: string; token: string }
  | { enabled: false } {
  const { UPSTASH_REDIS_REST_URL: url, UPSTASH_REDIS_REST_TOKEN: token } = env;
  if (url && token) return { enabled: true, url, token };

  if (env.NODE_ENV === "production") {
    throw new Error(
      "[rate-limit] UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are " +
        "required in production. Rate limiting protects AI routes from " +
        "cost runaway; silently skipping it is not acceptable in prod."
    );
  }

  console.warn(
    "[rate-limit] Upstash not configured — rate limiting is DISABLED. " +
      "OK for local dev; production will throw."
  );
  return { enabled: false };
}

// Lazy init: selectRateLimiterConfig throws in production if env vars are
// missing, which would break the Next.js build (NODE_ENV=production during
// `next build`). Deferring until first use means the throw fires on the
// first real request in prod, not at build time in CI.
let _aiLimiter: Ratelimit | null = null;
let _generalLimiter: Ratelimit | null = null;
// E4 (spec §4.8) — Server Action rate limiters for auth + invite flows.
// Prefix convention: Lane uses `lane:*` (existing _aiLimiter `lane:ai`,
// _generalLimiter `lane:api`); spec wording uses `ratelimit:*`. Q-E4-3
// principled drift: Lane convention takes precedence for cross-cutting
// prefix consistency. Documented in commit message and parking-lot.
let _signupLimiter: Ratelimit | null = null;
let _inviteCreateLimiter: Ratelimit | null = null;
let _inviteAcceptLimiter: Ratelimit | null = null;
// Auth Arc Group C (spec §5.4) — forgot-password recovery rate-limit per
// Q-AUTH-3 lock (mirrors _signupLimiter shape: 5 req / 1 hour / per-IP).
let _forgotPasswordLimiter: Ratelimit | null = null;
let _initialized = false;

function ensureLimiters(): void {
  if (_initialized) return;
  // selectRateLimiterConfig can throw in production if env vars are missing.
  // Mark _initialized only AFTER it returns — otherwise a warm serverless
  // instance would throw on the first request (correct), then early-return
  // on every subsequent request with _aiLimiter still null, silently
  // skipping rate limits. That recreates the exact fail-open we're fixing.
  const config = selectRateLimiterConfig(process.env);
  _initialized = true;
  if (!config.enabled) return;
  const redis = new Redis({ url: config.url, token: config.token });
  _aiLimiter = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(10, "1 m"),
    prefix: "lane:ai",
  });
  _generalLimiter = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(60, "1 m"),
    prefix: "lane:api",
  });
  // E4 buckets per spec §4.8 (lines 538-566).
  _signupLimiter = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(5, "1 h"),
    prefix: "lane:signup",
  });
  _inviteCreateLimiter = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(20, "1 h"),
    prefix: "lane:invite-create",
  });
  _inviteAcceptLimiter = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(10, "1 h"),
    prefix: "lane:invite-accept",
  });
  // Auth Arc Group C (§5.4) — forgot-password recovery bucket per Q-AUTH-3
  // lock: 5 req / 1 hour / per-IP. Mirrors _signupLimiter shape; bucket
  // separation gives audit clarity vs sharing the signup bucket.
  _forgotPasswordLimiter = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(5, "1 h"),
    prefix: "lane:forgot-password",
  });
}

/**
 * Extract client IP from x-forwarded-for header (Q-E4-4 lock).
 *
 * Server Actions in Next.js App Router don't expose request.ip natively;
 * the Vercel/proxy edge sets x-forwarded-for with the originating client IP
 * at the start of a comma-separated chain. Falls back to "unknown" sentinel
 * when the header is missing — all unknown-IP requests share a bucket, which
 * is acceptable for pre-launch (worst case: shared rate-limit applies to a
 * narrow class of edge requests). If abuse surfaces, can upgrade to fingerprint-
 * based identification later (parking-lot candidate).
 */
async function extractIp(): Promise<string> {
  const headersList = await headers();
  const forwardedFor = headersList.get("x-forwarded-for");
  return forwardedFor?.split(",")[0]?.trim() ?? "unknown";
}

/**
 * Server Action rate-limit return shape (Q-E4-5 lock).
 *
 * Diverges from existing API-route checkers (`checkAiRateLimit`,
 * `checkGeneralRateLimit`) which return `NextResponse | null`. Server Actions
 * return data objects to clients (not Response objects), so this shape lets
 * the caller spread the error into its own action-shape return:
 *   const rl = await checkSignupRateLimitAction();
 *   if (rl) return { error: rl.error, errorCode: "rate_limited", retryAfter: rl.retryAfter };
 */
export type ActionRateLimitResult =
  | { rateLimited: true; retryAfter: number; error: string }
  | null;

export async function checkAiRateLimit(
  userId: string,
): Promise<NextResponse | null> {
  ensureLimiters();
  if (!_aiLimiter) return null; // Dev/test only — production throws in ensureLimiters above

  const { success, limit, remaining, reset } = await _aiLimiter.limit(userId);

  if (!success) {
    return NextResponse.json(
      { error: "Too many AI requests. Please try again in a minute." },
      {
        status: 429,
        headers: {
          "X-RateLimit-Limit": String(limit),
          "X-RateLimit-Remaining": String(remaining),
          "X-RateLimit-Reset": String(reset),
          "Retry-After": String(Math.ceil((reset - Date.now()) / 1000)),
        },
      },
    );
  }

  return null;
}

export async function checkGeneralRateLimit(
  userId: string,
): Promise<NextResponse | null> {
  ensureLimiters();
  if (!_generalLimiter) return null;

  const { success, limit, remaining, reset } =
    await _generalLimiter.limit(userId);

  if (!success) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      {
        status: 429,
        headers: {
          "X-RateLimit-Limit": String(limit),
          "X-RateLimit-Remaining": String(remaining),
          "X-RateLimit-Reset": String(reset),
          "Retry-After": String(Math.ceil((reset - Date.now()) / 1000)),
        },
      },
    );
  }

  return null;
}

// ── E4: Server Action rate-limit checkers (spec §4.8) ───────────────────
//
// All three return ActionRateLimitResult (object | null) instead of the
// API-route NextResponse | null. Caller pattern:
//   const rl = await checkSignupRateLimitAction();
//   if (rl) return { error: rl.error, errorCode: "rate_limited" };
//
// Q-E4-7 audit_log split: signup is keyed by IP and fires pre-workspace —
// audit_log.workspace_id NOT NULL constraint blocks pre-workspace events
// (D5 precedent), so signup logs to console.warn instead. Invite-create
// and invite-accept have a workspace_id available at rate-limit time and
// log audit_log entries via the calling action (cleaner separation of
// concerns: checker returns the rate-limit result, caller handles the
// workspace-scoped audit insert with its own auth context).

/**
 * Rate-limit signup attempts by client IP (spec §4.8: 5 per hour per IP).
 * Pre-workspace event — logs to console.warn instead of audit_log per
 * Q-E4-7 (D5 precedent: audit_log.workspace_id NOT NULL blocks pre-workspace
 * events).
 */
export async function checkSignupRateLimitAction(): Promise<ActionRateLimitResult> {
  ensureLimiters();
  if (!_signupLimiter) return null; // dev/test no-op when Upstash disabled
  const ip = await extractIp();
  const result = await _signupLimiter.limit(ip);
  if (!result.success) {
    const retryAfter = Math.ceil((result.reset - Date.now()) / 1000);
    console.warn(
      `[rate_limit] signup exceeded for ip=${ip}, retryAfter=${retryAfter}s`,
    );
    return {
      rateLimited: true,
      retryAfter,
      error: "Too many signup attempts. Please try again later.",
    };
  }
  return null;
}

/**
 * Rate-limit invite creation by owner_id (spec §4.8: 20 per hour per user).
 * Caller should write audit_log entry with workspace_id from caller's
 * profile context per Q-E4-7.
 */
export async function checkInviteCreateRateLimitAction(
  ownerId: string,
): Promise<ActionRateLimitResult> {
  ensureLimiters();
  if (!_inviteCreateLimiter) return null;
  const result = await _inviteCreateLimiter.limit(ownerId);
  if (!result.success) {
    const retryAfter = Math.ceil((result.reset - Date.now()) / 1000);
    return {
      rateLimited: true,
      retryAfter,
      error: "Too many invite attempts. Please try again later.",
    };
  }
  return null;
}

/**
 * Rate-limit invite acceptance by client IP (spec §4.8: 10 per hour per IP).
 * Anti-token-enumeration protection. Caller should attempt to write audit_log
 * entry with workspace_id from invite token lookup per Q-E4-7 (best-effort:
 * if token is invalid, audit_log entry is skipped silently).
 */
export async function checkInviteAcceptRateLimitAction(): Promise<ActionRateLimitResult> {
  ensureLimiters();
  if (!_inviteAcceptLimiter) return null;
  const ip = await extractIp();
  const result = await _inviteAcceptLimiter.limit(ip);
  if (!result.success) {
    const retryAfter = Math.ceil((result.reset - Date.now()) / 1000);
    return {
      rateLimited: true,
      retryAfter,
      error: "Too many invite acceptance attempts. Please try again later.",
    };
  }
  return null;
}

/**
 * Rate-limit forgot-password requests by client IP (Auth Arc spec §5.4,
 * Q-AUTH-3: 5 per hour per IP). Pre-auth event — logs to console.warn
 * (matches signup pre-bootstrap precedent; audit_log.workspace_id NOT NULL
 * blocks pre-workspace events).
 *
 * Returns ActionRateLimitResult — same shape as the E4 family (Q-E4-5).
 * Pre-auth use is fine: the type is structural (rate-limit data shape),
 * not coupled to any auth-context invariant.
 */
export async function checkForgotPasswordRateLimitAction(): Promise<ActionRateLimitResult> {
  ensureLimiters();
  if (!_forgotPasswordLimiter) return null; // dev/test no-op when Upstash disabled
  const ip = await extractIp();
  const result = await _forgotPasswordLimiter.limit(ip);
  if (!result.success) {
    const retryAfter = Math.ceil((result.reset - Date.now()) / 1000);
    console.warn(
      `[rate_limit] forgot_password exceeded for ip=${ip}, retryAfter=${retryAfter}s`,
    );
    return {
      rateLimited: true,
      retryAfter,
      error: "Too many password reset requests. Please try again later.",
    };
  }
  return null;
}

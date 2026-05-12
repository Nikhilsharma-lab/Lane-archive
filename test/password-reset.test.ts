/**
 * Unit tests for requestPasswordReset + completePasswordReset in
 * app/actions/password-reset.ts (Auth Arc Group C §5.2).
 *
 * Scope: 8 branch-coverage tests (4 per action) covering all
 * happy/error/edge paths.
 *
 * Mocks (Shape A — destructured from vi.hoisted, mirrors auth-signup
 * pattern):
 *   - @/lib/supabase/admin.createAdminClient → mock auth.admin.generateLink
 *   - @/lib/supabase/server.createClient → mock auth.updateUser
 *   - @/lib/rate-limit.checkForgotPasswordRateLimitAction → mock checker
 *   - @/lib/email.sendForgotPasswordEmail → mock send wrapper
 *   - next/navigation.redirect → plain vi.fn() recording (does NOT throw,
 *     per L1 lock from auth-signup test docstring)
 *
 * Always-redirect-to-/forgot-password?sent=1 invariant (email enumeration
 * protection) verified explicitly in all 4 requestPasswordReset tests.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const {
  mockGenerateLink,
  mockUpdateUser,
  mockSignOut,
  mockRateLimit,
  mockSendForgotPasswordEmail,
  mockRedirect,
} = vi.hoisted(() => ({
  mockGenerateLink: vi.fn(),
  mockUpdateUser: vi.fn(),
  mockSignOut: vi.fn(),
  mockRateLimit: vi.fn(),
  mockSendForgotPasswordEmail: vi.fn(),
  mockRedirect: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() => ({
    auth: {
      admin: {
        generateLink: mockGenerateLink,
      },
    },
  })),
}));

// completePasswordReset calls supabase.auth.signOut() after
// supabase.auth.updateUser({password}) to clear the recovery session
// before redirecting to /login?recovery=success — without sign-out,
// Lane's middleware bounces the still-authenticated user away from
// /login. Mock both methods to support both happy + error paths.
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: {
      updateUser: mockUpdateUser,
      signOut: mockSignOut,
    },
  })),
}));

vi.mock("@/lib/rate-limit", () => ({
  checkForgotPasswordRateLimitAction: mockRateLimit,
}));

vi.mock("@/lib/email", () => ({
  sendForgotPasswordEmail: mockSendForgotPasswordEmail,
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

// Stub env vars used by the action (NEXT_PUBLIC_APP_URL referenced in
// admin.generateLink options.redirectTo).
const ORIGINAL_APP_URL = process.env.NEXT_PUBLIC_APP_URL;

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NEXT_PUBLIC_APP_URL = "https://test.lane.app";
});

afterEach(() => {
  if (ORIGINAL_APP_URL === undefined) {
    delete process.env.NEXT_PUBLIC_APP_URL;
  } else {
    process.env.NEXT_PUBLIC_APP_URL = ORIGINAL_APP_URL;
  }
});

// Import AFTER mocks are set up (vi.mock hoists so this is safe).
import {
  requestPasswordReset,
  completePasswordReset,
} from "@/app/actions/password-reset";

// ─── requestPasswordReset (4 tests) ────────────────────────────────────

describe("requestPasswordReset()", () => {
  it("happy path: generates link + sends branded email + redirects to ?sent=1", async () => {
    mockRateLimit.mockResolvedValueOnce(null);
    mockGenerateLink.mockResolvedValueOnce({
      data: {
        properties: {
          action_link:
            "https://supabase.example.com/auth/v1/verify?token=abc&type=recovery&redirect_to=https://test.lane.app/reset-password",
        },
        user: { user_metadata: { full_name: "Alice Example" } },
      },
      error: null,
    });
    mockSendForgotPasswordEmail.mockResolvedValueOnce(undefined);

    const formData = new FormData();
    formData.append("email", "alice@example.com");

    await requestPasswordReset(formData);

    // admin.generateLink called with correct shape — redirectTo routes
    // through Lane's /auth/callback for PKCE code exchange. The
    // callback detects type=recovery (added by Supabase on redirect)
    // and routes to /reset-password — no ?next= query param needed
    // (avoids wildcard-whitelist requirement in Supabase Auth config).
    expect(mockGenerateLink).toHaveBeenCalledWith({
      type: "recovery",
      email: "alice@example.com",
      options: {
        redirectTo: "https://test.lane.app/auth/callback",
      },
    });

    // Branded email sent via Lane's Resend wrapper (NOT Supabase's send path)
    expect(mockSendForgotPasswordEmail).toHaveBeenCalledWith({
      to: "alice@example.com",
      recipientName: "Alice Example",
      resetLink:
        "https://supabase.example.com/auth/v1/verify?token=abc&type=recovery&redirect_to=https://test.lane.app/reset-password",
    });

    // Always-redirect invariant
    expect(mockRedirect).toHaveBeenCalledWith("/forgot-password?sent=1");
  });

  it("rate-limit block: returns error shape, skips admin.generateLink + send, no redirect", async () => {
    mockRateLimit.mockResolvedValueOnce({
      rateLimited: true,
      retryAfter: 1800,
      error: "Too many password reset requests. Please try again later.",
    });

    const formData = new FormData();
    formData.append("email", "alice@example.com");

    const result = await requestPasswordReset(formData);

    expect(result).toEqual({
      error: "Too many password reset requests. Please try again later.",
      errorCode: "rate_limited",
      retryAfter: 1800,
    });

    expect(mockGenerateLink).not.toHaveBeenCalled();
    expect(mockSendForgotPasswordEmail).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("invalid email (empty): returns error, skips admin call + send", async () => {
    const formData = new FormData();
    // No email appended

    const result = await requestPasswordReset(formData);

    expect(result).toEqual({ error: "Email required." });
    expect(mockGenerateLink).not.toHaveBeenCalled();
    expect(mockSendForgotPasswordEmail).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("Supabase rejection (user not found): logs + skips send + redirects anyway (enumeration protection)", async () => {
    mockRateLimit.mockResolvedValueOnce(null);
    mockGenerateLink.mockResolvedValueOnce({
      data: { properties: null, user: null },
      error: { message: "User not found" },
    });

    const consoleSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const formData = new FormData();
    formData.append("email", "nobody@example.com");

    await requestPasswordReset(formData);

    // admin.generateLink was attempted
    expect(mockGenerateLink).toHaveBeenCalledTimes(1);
    // BUT send was skipped (no action_link to send)
    expect(mockSendForgotPasswordEmail).not.toHaveBeenCalled();
    // Console audit logged the skip
    expect(consoleSpy).toHaveBeenCalledWith(
      "[password_reset.requested]",
      expect.objectContaining({ outcome: "skip_send" }),
    );
    // Always-redirect invariant holds (no enumeration leak)
    expect(mockRedirect).toHaveBeenCalledWith("/forgot-password?sent=1");

    consoleSpy.mockRestore();
  });
});

// ─── completePasswordReset (4 tests) ──────────────────────────────────

describe("completePasswordReset()", () => {
  it("happy path: valid matching 8+ char password → updateUser + signOut + redirect to /login?recovery=success", async () => {
    mockUpdateUser.mockResolvedValueOnce({ data: { user: { id: "u1" } }, error: null });
    mockSignOut.mockResolvedValueOnce({ error: null });

    const formData = new FormData();
    formData.append("newPassword", "validPass123");
    formData.append("confirmPassword", "validPass123");

    await completePasswordReset(formData);

    expect(mockUpdateUser).toHaveBeenCalledWith({ password: "validPass123" });
    // signOut clears recovery session before redirect — without it, Lane's
    // middleware bounces the still-authenticated user away from /login.
    expect(mockSignOut).toHaveBeenCalled();
    expect(mockRedirect).toHaveBeenCalledWith("/login?recovery=success");
  });

  it("weak password (< 8 chars): returns error, skips updateUser + no redirect", async () => {
    const formData = new FormData();
    formData.append("newPassword", "short7c");
    formData.append("confirmPassword", "short7c");

    const result = await completePasswordReset(formData);

    expect(result).toEqual({ error: "Password must be at least 8 characters." });
    expect(mockUpdateUser).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("password mismatch: returns error, skips updateUser + no redirect", async () => {
    const formData = new FormData();
    formData.append("newPassword", "validPass123");
    formData.append("confirmPassword", "differentPass456");

    const result = await completePasswordReset(formData);

    expect(result).toEqual({ error: "Passwords do not match." });
    expect(mockUpdateUser).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("Supabase rejection (expired token): returns user-friendly error, no redirect, rich-payload console.error", async () => {
    mockUpdateUser.mockResolvedValueOnce({
      data: { user: null },
      error: { message: "JWT expired" },
    });
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const formData = new FormData();
    formData.append("newPassword", "validPass123");
    formData.append("confirmPassword", "validPass123");

    const result = await completePasswordReset(formData);

    expect(result?.error).toContain("Could not update password");
    expect(result?.error).toContain("expired");
    expect(mockRedirect).not.toHaveBeenCalled();
    expect(consoleSpy).toHaveBeenCalledWith(
      "[completePasswordReset] updateUser failed:",
      expect.objectContaining({ error: "JWT expired" }),
    );

    consoleSpy.mockRestore();
  });
});

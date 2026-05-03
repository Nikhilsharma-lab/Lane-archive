/**
 * Unit tests for E4 Server Action rate-limit checkers (spec §4.8).
 *
 * Spec line 1321 testing intent: "simulate 6 rapid signups → assert 6th
 * returns 429." Lane's predominant test convention (vi.hoisted Shape A
 * with mocked Upstash Ratelimit) covers branch surface without a Redis
 * roundtrip. Pattern mirrors test/cleanup-invites.test.ts +
 * test/resolve-orphans.test.ts.
 *
 * Branch coverage gate: 7 tests covering each checker's under-limit and
 * at-limit branches + the IP-extraction fallback ("unknown" sentinel).
 * CI quality gate dimension applied per the codified Rule 1 sub-bullet
 * (canon ratchet 16 → 17 at E3 Commit 2): branches margin floor at
 * +0.78% must hold or expand.
 *
 * Mocks (Shape A — destructured from vi.hoisted):
 *   - @upstash/ratelimit Ratelimit class → mockLimit on instance method
 *   - @upstash/redis Redis class → no-op constructor (we don't exercise
 *     real Redis network calls)
 *   - next/headers headers() → mockHeadersGet for x-forwarded-for control
 *
 * Env: process.env.UPSTASH_REDIS_REST_URL + _TOKEN must be set BEFORE
 * the import of @/lib/rate-limit so selectRateLimiterConfig returns
 * enabled. Set at module top-level (vitest evaluates this before describe
 * blocks run).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const { mockLimit, mockHeadersGet } = vi.hoisted(() => ({
  mockLimit: vi.fn(),
  mockHeadersGet: vi.fn(),
}));

vi.mock("@upstash/ratelimit", () => ({
  Ratelimit: class {
    static slidingWindow = vi.fn(() => ({}));
    limit = mockLimit;
  },
}));

vi.mock("@upstash/redis", () => ({
  Redis: class {
    constructor() {
      // No-op — tests don't exercise real Redis
    }
  },
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => ({
    get: mockHeadersGet,
  })),
}));

// Set Upstash env vars BEFORE importing rate-limit so selectRateLimiterConfig
// returns enabled. NODE_ENV stays as test (vitest default) — selectRateLimiter-
// Config warns and would return disabled if env vars were missing, but with
// them set it returns enabled regardless of NODE_ENV.
process.env.UPSTASH_REDIS_REST_URL = "https://test.upstash.io";
process.env.UPSTASH_REDIS_REST_TOKEN = "test-token";

import {
  checkSignupRateLimitAction,
  checkInviteCreateRateLimitAction,
  checkInviteAcceptRateLimitAction,
} from "@/lib/rate-limit";

beforeEach(() => {
  vi.clearAllMocks();
  // Default IP for happy-path tests; override in specific tests as needed.
  mockHeadersGet.mockReturnValue("192.168.1.100");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("checkSignupRateLimitAction (spec §4.8: 5/h IP)", () => {
  it("Test 1: returns null when under limit (happy path)", async () => {
    mockLimit.mockResolvedValueOnce({
      success: true,
      limit: 5,
      remaining: 4,
      reset: Date.now() + 3_600_000,
    });

    const result = await checkSignupRateLimitAction();

    expect(result).toBeNull();
    expect(mockLimit).toHaveBeenCalledWith("192.168.1.100");
  });

  it("Test 2: returns rate-limit error when at limit (logs to console.warn per Q-E4-7)", async () => {
    mockLimit.mockResolvedValueOnce({
      success: false,
      limit: 5,
      remaining: 0,
      reset: Date.now() + 3_600_000,
    });

    const result = await checkSignupRateLimitAction();

    expect(result).not.toBeNull();
    expect(result).toEqual(
      expect.objectContaining({
        rateLimited: true,
        retryAfter: expect.any(Number),
        error: expect.stringContaining("Too many signup attempts"),
      }),
    );
    // retryAfter is computed as Math.ceil((reset - now) / 1000) → ~3600s
    expect(result!.retryAfter).toBeGreaterThan(0);
    expect(result!.retryAfter).toBeLessThanOrEqual(3600);

    // Q-E4-7: pre-workspace event → console.warn instead of audit_log
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("[rate_limit] signup exceeded"),
    );
  });

  it("Test 3: falls back to 'unknown' IP sentinel when x-forwarded-for is missing", async () => {
    mockHeadersGet.mockReturnValue(null);
    mockLimit.mockResolvedValueOnce({
      success: true,
      limit: 5,
      remaining: 4,
      reset: Date.now() + 3_600_000,
    });

    const result = await checkSignupRateLimitAction();

    expect(result).toBeNull();
    // The "unknown" sentinel groups all unknown-IP requests in a single
    // bucket — acceptable for pre-launch per Q-E4-4 lock.
    expect(mockLimit).toHaveBeenCalledWith("unknown");
  });
});

describe("checkInviteCreateRateLimitAction (spec §4.8: 20/h owner)", () => {
  it("Test 4: returns null when owner is under limit (happy path)", async () => {
    mockLimit.mockResolvedValueOnce({
      success: true,
      limit: 20,
      remaining: 19,
      reset: Date.now() + 3_600_000,
    });

    const result = await checkInviteCreateRateLimitAction("user-abc-123");

    expect(result).toBeNull();
    // Bucket is keyed by owner_id, NOT by IP — verifies spec §4.8 wording.
    expect(mockLimit).toHaveBeenCalledWith("user-abc-123");
  });

  it("Test 5: returns rate-limit error when owner is at limit", async () => {
    mockLimit.mockResolvedValueOnce({
      success: false,
      limit: 20,
      remaining: 0,
      reset: Date.now() + 3_600_000,
    });

    const result = await checkInviteCreateRateLimitAction("user-abc-123");

    expect(result).not.toBeNull();
    expect(result).toEqual(
      expect.objectContaining({
        rateLimited: true,
        retryAfter: expect.any(Number),
        error: expect.stringContaining("Too many invite attempts"),
      }),
    );
    // No console.warn for invite-create — Q-E4-7 caller-side audit_log
    // handles observability via the createInvite action's audit insert.
    expect(console.warn).not.toHaveBeenCalled();
  });
});

describe("checkInviteAcceptRateLimitAction (spec §4.8: 10/h IP)", () => {
  it("Test 6: returns null when IP is under limit (happy path)", async () => {
    mockLimit.mockResolvedValueOnce({
      success: true,
      limit: 10,
      remaining: 9,
      reset: Date.now() + 3_600_000,
    });

    const result = await checkInviteAcceptRateLimitAction();

    expect(result).toBeNull();
    expect(mockLimit).toHaveBeenCalledWith("192.168.1.100");
  });

  it("Test 7: returns rate-limit error when IP is at limit", async () => {
    mockLimit.mockResolvedValueOnce({
      success: false,
      limit: 10,
      remaining: 0,
      reset: Date.now() + 3_600_000,
    });

    const result = await checkInviteAcceptRateLimitAction();

    expect(result).not.toBeNull();
    expect(result).toEqual(
      expect.objectContaining({
        rateLimited: true,
        retryAfter: expect.any(Number),
        error: expect.stringContaining("Too many invite acceptance attempts"),
      }),
    );
    // No console.warn — Q-E4-7 caller-side audit_log handles observability.
    expect(console.warn).not.toHaveBeenCalled();
  });
});

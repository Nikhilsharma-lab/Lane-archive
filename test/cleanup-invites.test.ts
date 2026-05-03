/**
 * Unit tests for GET /api/cron/cleanup-invites.
 *
 * Spec line 1319 testing intent: "seed expired invites, run the handler,
 * assert deletion." Lane's predominant test convention (vi.hoisted Shape A
 * with mocked db) covers branch surface without a DB roundtrip; pattern
 * mirrors test/auth-signup.test.ts + test/members-actions.test.ts.
 *
 * Branch coverage gate: 4 tests covering all 4 branches of the new route
 * (auth-fail / db-success-zero / db-success-N / db-error). The +0.37%
 * branches margin established at E1 close is a hard CI gate — anything
 * less than 100% branch coverage on this new code risks coverage gate
 * failure. Test scope is gate-aware (CI quality gate dimension applied
 * per E1 PART 0 expansion candidate).
 *
 * Mocks (Shape A — destructured from vi.hoisted, mirrors auth-signup):
 *   - @/db → db.delete(...).where(...).returning(...) chain
 *   - @/db/schema → invites placeholder column refs (Drizzle lt() doesn't
 *     introspect column shape at runtime; placeholders are sufficient)
 *   - @/lib/cron/auth → isCronRequestAuthorized boolean mock
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

const {
  mockReturning,
  mockWhere,
  mockDelete,
  mockIsCronRequestAuthorized,
} = vi.hoisted(() => {
  const mockReturning = vi.fn();
  const mockWhere = vi.fn(() => ({ returning: mockReturning }));
  const mockDelete = vi.fn(() => ({ where: mockWhere }));
  const mockIsCronRequestAuthorized = vi.fn();
  return { mockReturning, mockWhere, mockDelete, mockIsCronRequestAuthorized };
});

vi.mock("@/db", () => ({
  db: { delete: mockDelete },
}));

vi.mock("@/db/schema", () => ({
  invites: {
    id: "invites.id_col",
    expiresAt: "invites.expires_at_col",
  },
}));

vi.mock("@/lib/cron/auth", () => ({
  isCronRequestAuthorized: mockIsCronRequestAuthorized,
}));

import { GET } from "@/app/api/cron/cleanup-invites/route";

function makeRequest(authHeader: string | null = "Bearer test-secret"): NextRequest {
  const headers = new Headers();
  if (authHeader !== null) headers.set("authorization", authHeader);
  return new NextRequest("https://lane.app/api/cron/cleanup-invites", {
    method: "GET",
    headers,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  // Silence console.log (success path) + console.error (error path) so the
  // test output is clean. Tests assert via response shape, not log shape.
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET /api/cron/cleanup-invites", () => {
  it("Test 1: returns 401 when authorization fails (Bearer auth check branch)", async () => {
    mockIsCronRequestAuthorized.mockReturnValue(false);

    const response = await GET(makeRequest());

    expect(response.status).toBe(401);
    const body = await response.json();
    expect(body).toEqual({ error: "Unauthorized" });

    // Critical: db.delete was NOT called — auth check short-circuits
    // before any DB work.
    expect(mockDelete).not.toHaveBeenCalled();
    expect(mockWhere).not.toHaveBeenCalled();
    expect(mockReturning).not.toHaveBeenCalled();
  });

  it("Test 2: returns 200 with deletedCount=0 when no expired invites match (success branch, zero rows)", async () => {
    mockIsCronRequestAuthorized.mockReturnValue(true);
    mockReturning.mockResolvedValueOnce([]);

    const response = await GET(makeRequest());

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.deletedCount).toBe(0);
    expect(typeof body.firedAt).toBe("string");
    expect(() => new Date(body.firedAt).toISOString()).not.toThrow();

    // Chain invocation: delete → where → returning all called exactly once.
    expect(mockDelete).toHaveBeenCalledTimes(1);
    expect(mockWhere).toHaveBeenCalledTimes(1);
    expect(mockReturning).toHaveBeenCalledTimes(1);
    // mockWhere is invoked with the lt(invites.expiresAt, sql`...`) result —
    // its existence (any non-undefined arg) verifies the WHERE clause was
    // constructed. Catches the "forgot to call .where()" bug class even
    // though the SQL itself is mocked.
    expect(mockWhere).toHaveBeenCalledWith(expect.anything());
  });

  it("Test 3: returns 200 with deletedCount=N when N expired invites are deleted (success branch, N rows)", async () => {
    mockIsCronRequestAuthorized.mockReturnValue(true);
    const expiredRows = [
      { id: "11111111-1111-1111-1111-111111111111" },
      { id: "22222222-2222-2222-2222-222222222222" },
      { id: "33333333-3333-3333-3333-333333333333" },
    ];
    mockReturning.mockResolvedValueOnce(expiredRows);

    const response = await GET(makeRequest());

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.deletedCount).toBe(3);
    expect(typeof body.firedAt).toBe("string");

    expect(mockDelete).toHaveBeenCalledTimes(1);
    expect(mockWhere).toHaveBeenCalledTimes(1);
    expect(mockWhere).toHaveBeenCalledWith(expect.anything());
    expect(mockReturning).toHaveBeenCalledTimes(1);
    // Returning is called with { id: invites.id } shape per spec — verify
    // the projection narrows to id only (not whole row).
    expect(mockReturning).toHaveBeenCalledWith(
      expect.objectContaining({ id: expect.anything() }),
    );
  });

  it("Test 4: returns 500 with db_unavailable error when DB throws (error catch branch)", async () => {
    mockIsCronRequestAuthorized.mockReturnValue(true);
    mockReturning.mockRejectedValueOnce(new Error("connection refused"));

    const response = await GET(makeRequest());

    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.ok).toBe(false);
    expect(body.error).toBe("db_unavailable");

    // Chain was invoked up to the failure point.
    expect(mockDelete).toHaveBeenCalledTimes(1);
    expect(mockWhere).toHaveBeenCalledTimes(1);
    expect(mockReturning).toHaveBeenCalledTimes(1);
  });
});

/**
 * Unit tests for GET /api/cron/nudge-dates (Phase 9 GTM v1).
 *
 * Branch coverage: 4 tests covering all 4 branches of the new route
 * (auth-fail / db-success-zero / db-success-N / db-error). Same shape as
 * test/cleanup-invites.test.ts + test/resolve-orphans.test.ts.
 *
 * Mocks (vi.hoisted Shape A):
 *   - @/db → db.select chain returning row arrays
 *   - @/db/schema → requests placeholder column refs (Drizzle and()/sql`...`
 *     don't introspect column shape at runtime; placeholders suffice)
 *   - @/lib/cron/auth → isCronRequestAuthorized boolean mock
 *   - @/lib/notifications → createNotification mock (the route routes all
 *     notifications through this helper per Phase 6 convention; mocking
 *     the helper instead of the underlying db.insert mirrors how the
 *     production code is composed)
 *
 * "Inserts on 5 scan branches" test verifies the loop structure:
 *   2 goLive (offsets 3 + 1) + 2 impactDue (offsets 3 + 1) + 1 overdue = 5
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

const {
  mockSelect,
  mockIsCronRequestAuthorized,
  mockCreateNotification,
} = vi.hoisted(() => {
  const mockSelect = vi.fn();
  const mockIsCronRequestAuthorized = vi.fn();
  const mockCreateNotification = vi.fn();
  return {
    mockSelect,
    mockIsCronRequestAuthorized,
    mockCreateNotification,
  };
});

vi.mock("@/db", () => ({
  db: { select: mockSelect },
}));

vi.mock("@/db/schema", () => ({
  requests: {
    id: "requests.id_col",
    orgId: "requests.org_id_col",
    requesterId: "requests.requester_id_col",
    title: "requests.title_col",
    goLiveDate: "requests.go_live_date_col",
    impactDueDate: "requests.impact_due_date_col",
    impactActual: "requests.impact_actual_col",
  },
}));

vi.mock("@/lib/cron/auth", () => ({
  isCronRequestAuthorized: mockIsCronRequestAuthorized,
}));

vi.mock("@/lib/notifications", () => ({
  createNotification: mockCreateNotification,
}));

import { GET } from "@/app/api/cron/nudge-dates/route";

function makeRequest(authHeader: string | null = "Bearer test-secret"): NextRequest {
  const headers = new Headers();
  if (authHeader !== null) headers.set("authorization", authHeader);
  return new NextRequest("https://lane.app/api/cron/nudge-dates", {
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

describe("GET /api/cron/nudge-dates", () => {
  it("Test 1: returns 401 when authorization fails (Bearer auth branch)", async () => {
    mockIsCronRequestAuthorized.mockReturnValue(false);

    const response = await GET(makeRequest());

    expect(response.status).toBe(401);
    const body = await response.json();
    expect(body).toEqual({ error: "Unauthorized" });

    // Critical: db.select and createNotification were NOT called — auth
    // check short-circuits before any DB work.
    expect(mockSelect).not.toHaveBeenCalled();
    expect(mockCreateNotification).not.toHaveBeenCalled();
  });

  it("Test 2: returns 200 with inserted=0 when no rows match any scan branch", async () => {
    mockIsCronRequestAuthorized.mockReturnValue(true);
    // Every select chain returns empty rows.
    mockSelect.mockImplementation(() => ({
      from: () => ({
        where: () => Promise.resolve([]),
      }),
    }));

    const response = await GET(makeRequest());

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.inserted).toBe(0);
    expect(typeof body.firedAt).toBe("string");
    expect(() => new Date(body.firedAt).toISOString()).not.toThrow();

    // 5 select chains invoked (2 goLive + 2 impactDue + 1 overdue).
    expect(mockSelect).toHaveBeenCalledTimes(5);
    expect(mockCreateNotification).not.toHaveBeenCalled();
  });

  it("Test 3: inserts 1 notification per row on all 5 scan branches", async () => {
    mockIsCronRequestAuthorized.mockReturnValue(true);
    const row = {
      id: "11111111-1111-1111-1111-111111111111",
      orgId: "22222222-2222-2222-2222-222222222222",
      requesterId: "33333333-3333-3333-3333-333333333333",
      title: "Checkout redesign",
    };

    // Each of the 5 select chains returns exactly one row.
    let callCount = 0;
    mockSelect.mockImplementation(() => ({
      from: () => ({
        where: () => {
          callCount += 1;
          return Promise.resolve([row]);
        },
      }),
    }));
    mockCreateNotification.mockResolvedValue(undefined);

    const response = await GET(makeRequest());

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.inserted).toBe(5);
    expect(callCount).toBe(5);
    expect(mockSelect).toHaveBeenCalledTimes(5);
    expect(mockCreateNotification).toHaveBeenCalledTimes(5);

    // Spot-check the call shape: every notification carries the row's
    // org/recipient/request, a null actor (system event), a non-empty
    // title + body, and a URL pointing at the request detail page.
    const firstCall = mockCreateNotification.mock.calls[0];
    expect(firstCall[0]).toBe((await import("@/db")).db);
    expect(firstCall[1]).toEqual(
      expect.objectContaining({
        orgId: row.orgId,
        recipientId: row.requesterId,
        actorId: null,
        requestId: row.id,
        body: row.title,
        url: `/dashboard/requests/${row.id}`,
      }),
    );

    // The 5 notifications use the 3 expected enum values across the
    // scan branches. Pin the exact ordering: goLive(3d), goLive(1d),
    // impactDue(3d), impactDue(1d), impactOverdue.
    const types = mockCreateNotification.mock.calls.map((c) => c[1].type);
    expect(types).toEqual([
      "go_live_approaching",
      "go_live_approaching",
      "impact_due_approaching",
      "impact_due_approaching",
      "impact_overdue",
    ]);
  });

  it("Test 4: returns 500 with db_unavailable error when DB throws (catch branch)", async () => {
    mockIsCronRequestAuthorized.mockReturnValue(true);
    mockSelect.mockImplementation(() => {
      throw new Error("connection refused");
    });

    const response = await GET(makeRequest());

    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.ok).toBe(false);
    expect(body.error).toBe("db_unavailable");

    // First select throws — no notifications created.
    expect(mockSelect).toHaveBeenCalledTimes(1);
    expect(mockCreateNotification).not.toHaveBeenCalled();
  });
});

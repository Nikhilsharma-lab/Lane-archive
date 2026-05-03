/**
 * Unit tests for GET /api/cron/resolve-orphans.
 *
 * Spec line 1320 testing intent: "create orphan state, run handler, assert
 * promotion + audit log row + email sent. Also test the 'no admins exist'
 * branch (workspace stays orphaned, admin-view row created)."
 *
 * Branch coverage gate: 7 tests covering the route's branch surface (auth-
 * fail, no-orphans, promotion-success, no-admin-skip, alternatives-ordering,
 * per-workspace error isolation, top-level error). Per E2 close discipline
 * (CI quality gate dimension), test scope is gate-aware — the +0.53%
 * branches margin is the floor.
 *
 * Mock pattern: vi.hoisted Shape A with chainable factory for db chains.
 * Drizzle's chain methods (from/where/orderBy/limit/set/values) return
 * thenable objects that resolve on await; the chainable() helper produces
 * one such object per test setup, configured to resolve to the desired rows.
 *
 * Real functions left unmocked: drizzle-orm's `eq`, `and`, `asc`, `sql`
 * (they construct SQL expressions on placeholder schema objects without
 * needing real columns; mock chain stubs ignore the args).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

const {
  mockSelect,
  mockUpdate,
  mockInsert,
  mockSendEmail,
  mockIsCronRequestAuthorized,
} = vi.hoisted(() => ({
  mockSelect: vi.fn(),
  mockUpdate: vi.fn(),
  mockInsert: vi.fn(),
  mockSendEmail: vi.fn(),
  mockIsCronRequestAuthorized: vi.fn(),
}));

vi.mock("@/db", () => ({
  db: {
    select: mockSelect,
    update: mockUpdate,
    insert: mockInsert,
  },
}));

vi.mock("@/db/schema", () => ({
  auditLog: { id: "audit_log.id" },
  organizations: { id: "organizations.id", name: "organizations.name", ownerUserId: "organizations.owner_id" },
  profiles: { id: "profiles.id", email: "profiles.email", fullName: "profiles.full_name" },
  workspaceMembers: {
    workspaceId: "workspace_members.workspace_id",
    userId: "workspace_members.user_id",
    role: "workspace_members.role",
    createdAt: "workspace_members.created_at",
  },
}));

vi.mock("@/lib/cron/auth", () => ({
  isCronRequestAuthorized: mockIsCronRequestAuthorized,
}));

vi.mock("@/lib/email", () => ({
  sendAutoPromotedToOwnerEmail: mockSendEmail,
}));

import { GET } from "@/app/api/cron/resolve-orphans/route";

// ── Chain mock factories ─────────────────────────────────────────────────
//
// Drizzle chain methods all return objects that are thenable (they resolve
// to rows when awaited). The `selectChain` helper builds one such object
// configured to resolve to the given rows regardless of which chain method
// terminates the await (from/where/orderBy/limit are all valid terminals
// depending on the query). The `mutateChain` helper does the same for
// update/insert chains (set/where/values terminals).

function selectChain<T>(rows: T): {
  from: ReturnType<typeof vi.fn>;
  where: ReturnType<typeof vi.fn>;
  orderBy: ReturnType<typeof vi.fn>;
  limit: ReturnType<typeof vi.fn>;
  then: (resolve: (rows: T) => unknown) => unknown;
} {
  const obj = {
    from: vi.fn(),
    where: vi.fn(),
    orderBy: vi.fn(),
    limit: vi.fn(),
    then: (resolve: (rows: T) => unknown) => resolve(rows),
  };
  // Make every chain method return the same thenable object so any chain
  // path eventually awaits to `rows`.
  obj.from.mockReturnValue(obj);
  obj.where.mockReturnValue(obj);
  obj.orderBy.mockReturnValue(obj);
  obj.limit.mockReturnValue(obj);
  return obj;
}

function selectChainThrows(err: Error): {
  from: ReturnType<typeof vi.fn>;
  where: ReturnType<typeof vi.fn>;
  orderBy: ReturnType<typeof vi.fn>;
  limit: ReturnType<typeof vi.fn>;
  then: (resolve: unknown, reject: (err: Error) => unknown) => unknown;
} {
  const obj = {
    from: vi.fn(),
    where: vi.fn(),
    orderBy: vi.fn(),
    limit: vi.fn(),
    then: (_resolve: unknown, reject: (err: Error) => unknown) => reject(err),
  };
  obj.from.mockReturnValue(obj);
  obj.where.mockReturnValue(obj);
  obj.orderBy.mockReturnValue(obj);
  obj.limit.mockReturnValue(obj);
  return obj;
}

function mutateChain(): {
  set: ReturnType<typeof vi.fn>;
  where: ReturnType<typeof vi.fn>;
  values: ReturnType<typeof vi.fn>;
  then: (resolve: (v: undefined) => unknown) => unknown;
} {
  const obj = {
    set: vi.fn(),
    where: vi.fn(),
    values: vi.fn(),
    then: (resolve: (v: undefined) => unknown) => resolve(undefined),
  };
  obj.set.mockReturnValue(obj);
  obj.where.mockReturnValue(obj);
  obj.values.mockReturnValue(obj);
  return obj;
}

function mutateChainThrows(err: Error): {
  set: ReturnType<typeof vi.fn>;
  where: ReturnType<typeof vi.fn>;
  values: ReturnType<typeof vi.fn>;
  then: (resolve: unknown, reject: (err: Error) => unknown) => unknown;
} {
  const obj = {
    set: vi.fn(),
    where: vi.fn(),
    values: vi.fn(),
    then: (_resolve: unknown, reject: (err: Error) => unknown) => reject(err),
  };
  obj.set.mockReturnValue(obj);
  obj.where.mockReturnValue(obj);
  obj.values.mockReturnValue(obj);
  return obj;
}

function makeRequest(authHeader: string | null = "Bearer test-secret"): NextRequest {
  const headers = new Headers();
  if (authHeader !== null) headers.set("authorization", authHeader);
  return new NextRequest("https://lane.app/api/cron/resolve-orphans", {
    method: "GET",
    headers,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET /api/cron/resolve-orphans", () => {
  it("Test 1: returns 401 when authorization fails (auth-check branch)", async () => {
    mockIsCronRequestAuthorized.mockReturnValue(false);

    const response = await GET(makeRequest());

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Unauthorized" });
    // Critical: no DB calls when auth fails — short-circuit holds.
    expect(mockSelect).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockInsert).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("Test 2: returns 200 with resolvedCount=0 when no orphans exist (empty-orphans branch)", async () => {
    mockIsCronRequestAuthorized.mockReturnValue(true);
    mockSelect.mockReturnValueOnce(selectChain([])); // orphan detection: empty

    const response = await GET(makeRequest());

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.resolvedCount).toBe(0);
    expect(body.results).toEqual([]);
    expect(typeof body.firedAt).toBe("string");

    // Only orphan-detection select fires; no per-orphan loop runs.
    expect(mockSelect).toHaveBeenCalledTimes(1);
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockInsert).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("Test 3: promotes earliest-joined admin, writes audit_log with alternatives, sends email (happy path)", async () => {
    mockIsCronRequestAuthorized.mockReturnValue(true);
    // Orphan detection: 1 orphan
    mockSelect.mockReturnValueOnce(
      selectChain([{ id: "org-1", name: "Acme Workspace" }]),
    );
    // Admin lookup: 2 admins, joined-order (earliest first per asc(createdAt))
    mockSelect.mockReturnValueOnce(
      selectChain([
        { userId: "admin-1", createdAt: new Date("2025-01-01") },
        { userId: "admin-2", createdAt: new Date("2025-02-01") },
      ]),
    );
    // workspace_members update + organizations update
    mockUpdate.mockReturnValueOnce(mutateChain());
    mockUpdate.mockReturnValueOnce(mutateChain());
    // audit_log insert
    mockInsert.mockReturnValueOnce(mutateChain());
    // Profile lookup for email recipient
    mockSelect.mockReturnValueOnce(
      selectChain([{ email: "admin1@acme.com", fullName: "Admin One" }]),
    );
    mockSendEmail.mockResolvedValueOnce(undefined);

    const response = await GET(makeRequest());

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.resolvedCount).toBe(1);
    expect(body.results).toHaveLength(1);
    expect(body.results[0]).toEqual({
      orgId: "org-1",
      orgName: "Acme Workspace",
      status: "promoted",
      promotedUserId: "admin-1",
    });

    // Both updates fired (workspace_members + organizations mirror)
    expect(mockUpdate).toHaveBeenCalledTimes(2);
    // Audit log insert fired with alternatives = ['admin-2']
    expect(mockInsert).toHaveBeenCalledTimes(1);
    // Email sent with the promoted admin's profile data
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect(mockSendEmail).toHaveBeenCalledWith({
      recipientEmail: "admin1@acme.com",
      recipientName: "Admin One",
      workspaceName: "Acme Workspace",
    });
  });

  it("Test 4: skips workspace silently when no admins exist (skipped_no_admin branch)", async () => {
    mockIsCronRequestAuthorized.mockReturnValue(true);
    mockSelect.mockReturnValueOnce(
      selectChain([{ id: "org-1", name: "Owner-less Workspace" }]),
    );
    // Admin lookup: empty (no admins)
    mockSelect.mockReturnValueOnce(selectChain([]));

    const response = await GET(makeRequest());

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.resolvedCount).toBe(0);
    expect(body.results[0]).toEqual({
      orgId: "org-1",
      orgName: "Owner-less Workspace",
      status: "skipped_no_admin",
    });

    // No promotion, no audit, no email — orphaned_workspaces view handles
    // surfacing per Q-E3-2 lock.
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockInsert).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("Test 5: audit_log event_data.alternatives preserves full joined-order array (Q-E3-7)", async () => {
    mockIsCronRequestAuthorized.mockReturnValue(true);
    mockSelect.mockReturnValueOnce(
      selectChain([{ id: "org-1", name: "Acme" }]),
    );
    // 4 admins joined in this order: admin-A first, then B, C, D
    mockSelect.mockReturnValueOnce(
      selectChain([
        { userId: "admin-A", createdAt: new Date("2025-01-01") },
        { userId: "admin-B", createdAt: new Date("2025-02-01") },
        { userId: "admin-C", createdAt: new Date("2025-03-01") },
        { userId: "admin-D", createdAt: new Date("2025-04-01") },
      ]),
    );
    mockUpdate.mockReturnValueOnce(mutateChain());
    mockUpdate.mockReturnValueOnce(mutateChain());
    const auditChain = mutateChain();
    mockInsert.mockReturnValueOnce(auditChain);
    mockSelect.mockReturnValueOnce(
      selectChain([{ email: "a@acme.com", fullName: "Admin A" }]),
    );
    mockSendEmail.mockResolvedValueOnce(undefined);

    await GET(makeRequest());

    // audit_log.values() received alternatives in joined-order excluding
    // the promoted (admin-A); B, C, D in the array order they were fetched.
    expect(auditChain.values).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "ownership.auto_promoted",
        eventData: expect.objectContaining({
          promoted_user_id: "admin-A",
          alternatives: ["admin-B", "admin-C", "admin-D"],
        }),
      }),
    );
  });

  it("Test 6: continues processing other orphans when one fails (per-workspace error isolation per Q-E3-5)", async () => {
    mockIsCronRequestAuthorized.mockReturnValue(true);
    // 2 orphans
    mockSelect.mockReturnValueOnce(
      selectChain([
        { id: "org-broken", name: "Broken Workspace" },
        { id: "org-healthy", name: "Healthy Workspace" },
      ]),
    );
    // org-broken: admin lookup throws (simulated DB error)
    mockSelect.mockReturnValueOnce(
      selectChainThrows(new Error("connection refused")),
    );
    // org-healthy: full happy path
    mockSelect.mockReturnValueOnce(
      selectChain([
        { userId: "admin-1", createdAt: new Date("2025-01-01") },
      ]),
    );
    mockUpdate.mockReturnValueOnce(mutateChain());
    mockUpdate.mockReturnValueOnce(mutateChain());
    mockInsert.mockReturnValueOnce(mutateChain());
    mockSelect.mockReturnValueOnce(
      selectChain([{ email: "a@h.com", fullName: "Admin One" }]),
    );
    mockSendEmail.mockResolvedValueOnce(undefined);

    const response = await GET(makeRequest());

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.resolvedCount).toBe(1); // only org-healthy succeeded
    expect(body.results).toHaveLength(2);
    expect(body.results[0].status).toBe("error");
    expect(body.results[0].orgId).toBe("org-broken");
    expect(body.results[0].error).toContain("connection refused");
    expect(body.results[1].status).toBe("promoted");
    expect(body.results[1].orgId).toBe("org-healthy");
  });

  it("Test 7: returns 500 when top-level orphan-detection query throws (top-level error branch)", async () => {
    mockIsCronRequestAuthorized.mockReturnValue(true);
    mockSelect.mockReturnValueOnce(
      selectChainThrows(new Error("orphan detection DB error")),
    );

    const response = await GET(makeRequest());

    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.ok).toBe(false);
    expect(body.error).toBe("db_unavailable");

    // Detection threw — no per-orphan processing
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockInsert).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("Test 8: continues processing when email fails — promotion succeeds, error logged (per Q-E3-4 lock)", async () => {
    // Verifies the await + .catch() pattern: email rejection is caught
    // inline so it doesn't fail the per-workspace processing block.
    // Mirrors Test 3 (happy path) but with the email mock rejecting.
    mockIsCronRequestAuthorized.mockReturnValue(true);
    mockSelect.mockReturnValueOnce(
      selectChain([{ id: "org-1", name: "Acme Workspace" }]),
    );
    mockSelect.mockReturnValueOnce(
      selectChain([
        { userId: "admin-1", createdAt: new Date("2025-01-01") },
      ]),
    );
    mockUpdate.mockReturnValueOnce(mutateChain());
    mockUpdate.mockReturnValueOnce(mutateChain());
    mockInsert.mockReturnValueOnce(mutateChain());
    mockSelect.mockReturnValueOnce(
      selectChain([{ email: "admin1@acme.com", fullName: "Admin One" }]),
    );
    mockSendEmail.mockRejectedValueOnce(new Error("Resend timeout"));

    const response = await GET(makeRequest());

    // Promotion succeeded despite email failure — Q-E3-4 lock holds.
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.resolvedCount).toBe(1);
    expect(body.results).toHaveLength(1);
    expect(body.results[0].status).toBe("promoted");
    expect(body.results[0].promotedUserId).toBe("admin-1");

    // Email was attempted (so the wrapper was called) and failed.
    expect(mockSendEmail).toHaveBeenCalledTimes(1);

    // Error was logged (the .catch() callback fired). The beforeEach
    // spy on console.error captures calls even with a no-op implementation;
    // assert via toHaveBeenCalledWith without indexing into mock.calls per
    // Working Rule 2 (Vitest mock typing convention parking-lot 2026-05-03).
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("email failed"),
      expect.any(Error),
    );

    // Promotion DB ops still ran (workspace_members + organizations + audit).
    expect(mockUpdate).toHaveBeenCalledTimes(2);
    expect(mockInsert).toHaveBeenCalledTimes(1);
  });
});

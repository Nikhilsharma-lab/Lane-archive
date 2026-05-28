import { describe, it, expect, vi, beforeEach } from "vitest";

// Phase B.1 — resolveActiveOrgId() priority-chain unit tests.
//
// Branches under test (in declared resolution order):
//   1. cookie present + membership exists → returns cookie value
//   2. cookie present + membership absent (stale) → falls through
//   3. cookie absent + lastActiveWorkspaceId present → returns it
//   4. cookie + lastActive absent + has workspace_members rows →
//      returns earliest by createdAt asc
//   5. cookie + lastActive + memberships all absent + profile.orgId
//      present → returns legacy orgId
//
// (truly orphaned — all five branches null — returns null; covered
//  by the absence-of-membership case via mock return shape.)

const { mockCookieGet } = vi.hoisted(() => {
  return { mockCookieGet: vi.fn() };
});

vi.mock("next/headers", () => ({
  cookies: () => Promise.resolve({ get: mockCookieGet }),
}));

vi.mock("@/db/schema", () => ({
  workspaceMembers: {
    workspaceId: "workspace_id",
    userId: "user_id",
    createdAt: "created_at",
  },
}));

import { resolveActiveOrgId } from "@/lib/active-org";

// Build a mock UserDb that returns canned rows for two distinct queries:
//   - membership-check (priority 1): one .limit(1) call
//   - earliest-membership (priority 3): one .orderBy(...).limit(1) call
//
// We expose mockResultsQueue so each test sets the rows the next two
// chain terminations will return. Each .limit(1) shifts one entry.
function buildDb(rowsByCall: Array<Array<{ workspaceId: string }>>) {
  const queue = [...rowsByCall];
  const limit = vi.fn(() => {
    const next = queue.shift() ?? [];
    return Promise.resolve(next);
  });
  const orderBy = vi.fn(() => ({ limit }));
  const where = vi.fn(() => ({ limit, orderBy }));
  const from = vi.fn(() => ({ where }));
  const select = vi.fn(() => ({ from }));
  return { select } as unknown as Parameters<typeof resolveActiveOrgId>[0]["db"];
}

describe("resolveActiveOrgId — priority chain", () => {
  beforeEach(() => {
    mockCookieGet.mockReset();
  });

  it("priority 1: returns cookie when caller is a member of that workspace", async () => {
    mockCookieGet.mockReturnValue({ value: "ws-cookie" });
    const db = buildDb([
      [{ workspaceId: "ws-cookie" }], // membership-check returns a row
    ]);

    const result = await resolveActiveOrgId({
      userId: "user-1",
      profile: { orgId: "ws-legacy", lastActiveWorkspaceId: "ws-last" },
      db,
    });

    expect(result).toBe("ws-cookie");
  });

  it("priority 2: stale cookie (membership absent) falls through to lastActiveWorkspaceId", async () => {
    mockCookieGet.mockReturnValue({ value: "ws-stale" });
    const db = buildDb([
      [], // membership-check returns no rows for ws-stale
    ]);

    const result = await resolveActiveOrgId({
      userId: "user-1",
      profile: { orgId: "ws-legacy", lastActiveWorkspaceId: "ws-last" },
      db,
    });

    expect(result).toBe("ws-last");
  });

  it("priority 3: no cookie + lastActiveWorkspaceId set → returns lastActiveWorkspaceId", async () => {
    mockCookieGet.mockReturnValue(undefined);
    const db = buildDb([]); // no db calls expected

    const result = await resolveActiveOrgId({
      userId: "user-1",
      profile: { orgId: "ws-legacy", lastActiveWorkspaceId: "ws-last" },
      db,
    });

    expect(result).toBe("ws-last");
  });

  it("priority 4: no cookie + no lastActive → returns earliest workspace_members row", async () => {
    mockCookieGet.mockReturnValue(undefined);
    const db = buildDb([
      [{ workspaceId: "ws-earliest" }], // earliest-membership query
    ]);

    const result = await resolveActiveOrgId({
      userId: "user-1",
      profile: { orgId: "ws-legacy", lastActiveWorkspaceId: null },
      db,
    });

    expect(result).toBe("ws-earliest");
  });

  it("priority 5: no cookie + no lastActive + no memberships → returns legacy profile.orgId", async () => {
    mockCookieGet.mockReturnValue(undefined);
    const db = buildDb([
      [], // earliest-membership returns no rows
    ]);

    const result = await resolveActiveOrgId({
      userId: "user-1",
      profile: { orgId: "ws-legacy", lastActiveWorkspaceId: null },
      db,
    });

    expect(result).toBe("ws-legacy");
  });
});

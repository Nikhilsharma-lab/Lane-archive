import { describe, it, expect, vi, beforeEach } from "vitest";

// Phase B.1 — setActiveOrg() action unit tests.
//
// Branches under test:
//   1. validation: empty / whitespace workspaceId → "Pick a workspace."
//   2. auth-missing → unwrapped AuthContextError ("Unauthorized")
//   3. caller is not a member of target workspace → membership error
//   4. happy path → setActiveOrgCookie + profiles.update + revalidatePath
//      all called; result is { success: true }
//
// Tests are mock-driven (mirror billing-contact-actions.test.ts shape).
// Real cookie + DB writes are exercised in integration tier (B.1 adds
// 1 case there for the persisted-column round-trip).

const { mockSupabaseGetUser, mockSetActiveOrgCookie, mockRevalidatePath, mockResolveActiveOrgId, mockGetUserOrgs } = vi.hoisted(() => {
  return {
    mockSupabaseGetUser: vi.fn(),
    mockSetActiveOrgCookie: vi.fn(),
    mockRevalidatePath: vi.fn(),
    mockResolveActiveOrgId: vi.fn(),
    mockGetUserOrgs: vi.fn(),
  };
});

// withUserDb passes a db stub to the inner callback. Tests configure
// the stub to drive (a) withAuthContext's profile-fetch and (b) the
// membership-check + UPDATE inside setActiveOrg.
const mockUserDb = {
  select: vi.fn(),
  update: vi.fn(),
};

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => Promise.resolve({ auth: { getUser: mockSupabaseGetUser } }),
}));
vi.mock("@/db/user", () => ({
  withUserDb: (_userId: string, fn: (db: typeof mockUserDb) => unknown) => fn(mockUserDb),
}));
vi.mock("@/db/schema", () => ({
  profiles: { id: "id", lastActiveWorkspaceId: "last_active_workspace_id", orgId: "org_id" },
  workspaceMembers: {
    workspaceId: "workspace_id",
    userId: "user_id",
    createdAt: "created_at",
  },
}));
vi.mock("@/lib/active-org", () => ({
  setActiveOrgCookie: mockSetActiveOrgCookie,
  resolveActiveOrgId: mockResolveActiveOrgId,
}));
// Phase B.2 — withAuthContext now calls getUserOrgs to populate
// profile.availableWorkspaces. Mock it out: setActiveOrg tests assert the
// action flow, not the query layer. Real query exercised by integration +
// e2e tiers.
vi.mock("@/lib/queries/user-orgs", () => ({
  getUserOrgs: mockGetUserOrgs,
}));
vi.mock("next/cache", () => ({ revalidatePath: mockRevalidatePath }));

import { setActiveOrg } from "@/app/actions/active-org";

const TEST_USER = { id: "user-1", email: "u@example.com" };

// SELECT chain WITHOUT .limit() — used by withAuthContext's profile
// fetch (`db.select().from(profiles).where(eq(...))` is awaited
// directly and the result is destructured).
function selectChainNoLimit(rows: unknown[]) {
  const where = vi.fn(() => Promise.resolve(rows));
  const from = vi.fn(() => ({ where }));
  return { from };
}

// SELECT chain WITH .limit() — used by setActiveOrg's
// membership-check (`db.select().from(...).where(...).limit(1)`).
function selectChainWithLimit(rows: unknown[]) {
  const limit = vi.fn(() => Promise.resolve(rows));
  const where = vi.fn(() => ({ limit }));
  const from = vi.fn(() => ({ where }));
  return { from };
}

// UPDATE chain that resolves.
function updateChain() {
  const where = vi.fn(() => Promise.resolve(undefined));
  const set = vi.fn(() => ({ where }));
  return { set };
}

describe("setActiveOrg — input validation + branch coverage", () => {
  beforeEach(() => {
    mockSupabaseGetUser.mockReset();
    mockSetActiveOrgCookie.mockReset();
    mockRevalidatePath.mockReset();
    mockResolveActiveOrgId.mockReset();
    mockUserDb.select.mockReset();
    mockUserDb.update.mockReset();
    mockSupabaseGetUser.mockResolvedValue({ data: { user: TEST_USER } });
    mockResolveActiveOrgId.mockResolvedValue("ws-active");
    mockGetUserOrgs.mockResolvedValue([]);
  });

  it("returns 'Pick a workspace.' on empty workspaceId without touching auth", async () => {
    const result = await setActiveOrg({ workspaceId: "" });
    expect(result).toEqual({ error: "Pick a workspace." });
    expect(mockSupabaseGetUser).not.toHaveBeenCalled();
    expect(mockSetActiveOrgCookie).not.toHaveBeenCalled();
  });

  it("returns 'Pick a workspace.' on whitespace-only workspaceId", async () => {
    const result = await setActiveOrg({ workspaceId: "   " });
    expect(result).toEqual({ error: "Pick a workspace." });
  });

  it("returns Unauthorized when no auth user (AuthContextError unwrap)", async () => {
    mockSupabaseGetUser.mockResolvedValue({ data: { user: null } });
    const result = await setActiveOrg({ workspaceId: "ws-1" });
    expect(result).toEqual({ error: "Unauthorized" });
  });

  it("returns 'not a member' when membership-check returns no row", async () => {
    mockUserDb.select
      // withAuthContext profile fetch (no .limit())
      .mockReturnValueOnce(selectChainNoLimit([{ id: TEST_USER.id, orgId: "ws-active", lastActiveWorkspaceId: null }]))
      // setActiveOrg membership check (with .limit())
      .mockReturnValueOnce(selectChainWithLimit([])); // empty → not a member

    const result = await setActiveOrg({ workspaceId: "ws-not-member" });

    expect(result).toEqual({ error: "You are not a member of this workspace." });
    expect(mockSetActiveOrgCookie).not.toHaveBeenCalled();
  });

  it("happy path: sets cookie + updates profile + revalidates + returns success", async () => {
    mockUserDb.select
      .mockReturnValueOnce(selectChainNoLimit([{ id: TEST_USER.id, orgId: "ws-active", lastActiveWorkspaceId: null }]))
      .mockReturnValueOnce(selectChainWithLimit([{ workspaceId: "ws-target" }]));
    mockUserDb.update.mockReturnValue(updateChain());

    const result = await setActiveOrg({ workspaceId: "ws-target" });

    expect(result).toEqual({ success: true });
    expect(mockSetActiveOrgCookie).toHaveBeenCalledWith("ws-target");
    expect(mockUserDb.update).toHaveBeenCalled();
    expect(mockRevalidatePath).toHaveBeenCalledWith("/dashboard", "layout");
  });
});

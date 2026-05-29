import { describe, it, expect, vi, beforeEach } from "vitest";

// Phase B.3 — createAnotherWorkspace() action unit tests.
//
// Branches under test:
//   1. validation: name too short → "must be at least 2 characters" (no auth)
//   2. validation: name too long → "50 characters or fewer" (no auth)
//   3. auth-missing → unwrapped AuthContextError ("Unauthorized")
//   4. duplicate slug → pre-flight probe finds existing org → friendly error
//   5. RPC failure → create_additional_workspace throws → generic error
//   6. happy path → createAdditionalWorkspace + setActiveOrg + revalidatePath
//      + redirect all fire
//
// Mock-driven, mirroring active-org-actions.test.ts: the REAL withAuthContext
// runs against mocked supabase/getUser + withUserDb + resolveActiveOrgId +
// getUserOrgs. createAdditionalWorkspace (RPC wrapper) + setActiveOrg are
// mocked at their module boundaries.

const {
  mockSupabaseGetUser,
  mockRevalidatePath,
  mockRedirect,
  mockResolveActiveOrgId,
  mockGetUserOrgs,
  mockCreateAdditionalWorkspace,
  mockSetActiveOrg,
} = vi.hoisted(() => {
  return {
    mockSupabaseGetUser: vi.fn(),
    mockRevalidatePath: vi.fn(),
    mockRedirect: vi.fn(),
    mockResolveActiveOrgId: vi.fn(),
    mockGetUserOrgs: vi.fn(),
    mockCreateAdditionalWorkspace: vi.fn(),
    mockSetActiveOrg: vi.fn(),
  };
});

const mockUserDb = {
  select: vi.fn(),
};

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => Promise.resolve({ auth: { getUser: mockSupabaseGetUser } }),
}));
vi.mock("@/db/user", () => ({
  withUserDb: (_userId: string, fn: (db: typeof mockUserDb) => unknown) => fn(mockUserDb),
}));
vi.mock("@/db/schema", () => ({
  profiles: { id: "id", lastActiveWorkspaceId: "last_active_workspace_id", orgId: "org_id" },
  organizations: { id: "id", slug: "slug" },
  workspaceMembers: { workspaceId: "workspace_id", userId: "user_id", createdAt: "created_at" },
}));
vi.mock("@/lib/active-org", () => ({
  resolveActiveOrgId: mockResolveActiveOrgId,
}));
vi.mock("@/lib/queries/user-orgs", () => ({
  getUserOrgs: mockGetUserOrgs,
}));
vi.mock("@/lib/bootstrap-access", () => ({
  createAdditionalWorkspace: mockCreateAdditionalWorkspace,
}));
vi.mock("@/app/actions/active-org", () => ({
  setActiveOrg: mockSetActiveOrg,
}));
vi.mock("next/cache", () => ({ revalidatePath: mockRevalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

import { createAnotherWorkspace } from "@/app/actions/create-another-workspace";

const TEST_USER = { id: "user-1", email: "u@example.com" };

// SELECT chain WITHOUT .limit() — withAuthContext's profile fetch.
function selectChainNoLimit(rows: unknown[]) {
  const where = vi.fn(() => Promise.resolve(rows));
  const from = vi.fn(() => ({ where }));
  return { from };
}

// SELECT chain WITH .limit() — the action's pre-flight slug probe.
function selectChainWithLimit(rows: unknown[]) {
  const limit = vi.fn(() => Promise.resolve(rows));
  const where = vi.fn(() => ({ limit }));
  const from = vi.fn(() => ({ where }));
  return { from };
}

const PROFILE_ROW = { id: TEST_USER.id, orgId: "ws-primary", lastActiveWorkspaceId: null };

describe("createAnotherWorkspace — input validation + branch coverage", () => {
  beforeEach(() => {
    mockSupabaseGetUser.mockReset();
    mockRevalidatePath.mockReset();
    mockRedirect.mockReset();
    mockResolveActiveOrgId.mockReset();
    mockGetUserOrgs.mockReset();
    mockCreateAdditionalWorkspace.mockReset();
    mockSetActiveOrg.mockReset();
    mockUserDb.select.mockReset();
    mockSupabaseGetUser.mockResolvedValue({ data: { user: TEST_USER } });
    mockResolveActiveOrgId.mockResolvedValue("ws-primary");
    mockGetUserOrgs.mockResolvedValue([]);
  });

  it("rejects name shorter than 2 chars without touching auth", async () => {
    const result = await createAnotherWorkspace({ workspaceName: "a" });
    expect(result).toEqual({ error: "Workspace name must be at least 2 characters." });
    expect(mockSupabaseGetUser).not.toHaveBeenCalled();
    expect(mockCreateAdditionalWorkspace).not.toHaveBeenCalled();
  });

  it("rejects name longer than 50 chars without touching auth", async () => {
    const result = await createAnotherWorkspace({ workspaceName: "x".repeat(51) });
    expect(result).toEqual({ error: "Workspace name must be 50 characters or fewer." });
    expect(mockCreateAdditionalWorkspace).not.toHaveBeenCalled();
  });

  it("returns Unauthorized when no auth user (AuthContextError unwrap)", async () => {
    mockSupabaseGetUser.mockResolvedValue({ data: { user: null } });
    const result = await createAnotherWorkspace({ workspaceName: "Client B" });
    expect(result).toEqual({ error: "Unauthorized" });
    expect(mockCreateAdditionalWorkspace).not.toHaveBeenCalled();
  });

  it("returns a friendly error when the derived slug already exists", async () => {
    mockUserDb.select
      // withAuthContext profile fetch
      .mockReturnValueOnce(selectChainNoLimit([PROFILE_ROW]))
      // pre-flight slug probe → collision (non-empty)
      .mockReturnValueOnce(selectChainWithLimit([{ id: "existing-org" }]));

    const result = await createAnotherWorkspace({ workspaceName: "Client B" });

    expect(result).toEqual({
      error: "A workspace with that name already exists. Try a different name.",
    });
    expect(mockCreateAdditionalWorkspace).not.toHaveBeenCalled();
  });

  it("returns a generic error when the create RPC throws", async () => {
    mockUserDb.select
      .mockReturnValueOnce(selectChainNoLimit([PROFILE_ROW]))
      .mockReturnValueOnce(selectChainWithLimit([])); // no collision
    mockCreateAdditionalWorkspace.mockRejectedValue(new Error("db exploded"));

    const result = await createAnotherWorkspace({ workspaceName: "Client B" });

    expect(result).toEqual({
      error: "Something went wrong creating your workspace. Please try again.",
    });
    expect(mockSetActiveOrg).not.toHaveBeenCalled();
  });

  it("returns the setActiveOrg error and does NOT redirect when the post-create flip fails", async () => {
    mockUserDb.select
      .mockReturnValueOnce(selectChainNoLimit([PROFILE_ROW]))
      .mockReturnValueOnce(selectChainWithLimit([])); // no collision
    mockCreateAdditionalWorkspace.mockResolvedValue({ orgId: "ws-new" });
    // The org was created but switching the active workspace failed.
    mockSetActiveOrg.mockResolvedValue({ error: "Couldn't switch workspaces." });

    const result = await createAnotherWorkspace({ workspaceName: "Client B" });

    // Org exists; resolveActiveOrgId priority-3 fallback recovers next
    // request, so surface the error instead of redirecting to an
    // out-of-context onboarding page.
    expect(result).toEqual({ error: "Couldn't switch workspaces." });
    expect(mockRedirect).not.toHaveBeenCalled();
    expect(mockRevalidatePath).not.toHaveBeenCalled();
  });

  it("happy path: creates org, flips active org, revalidates, redirects to onboarding", async () => {
    mockUserDb.select
      .mockReturnValueOnce(selectChainNoLimit([PROFILE_ROW]))
      .mockReturnValueOnce(selectChainWithLimit([])); // no collision
    mockCreateAdditionalWorkspace.mockResolvedValue({ orgId: "ws-new" });
    mockSetActiveOrg.mockResolvedValue({ success: true });

    await createAnotherWorkspace({ workspaceName: "Client B" });

    expect(mockCreateAdditionalWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({ userId: TEST_USER.id, orgName: "Client B" }),
    );
    expect(mockSetActiveOrg).toHaveBeenCalledWith({ workspaceId: "ws-new" });
    expect(mockRevalidatePath).toHaveBeenCalledWith("/dashboard", "layout");
    expect(mockRedirect).toHaveBeenCalledWith("/onboarding?recovery=needs_completion");
  });
});

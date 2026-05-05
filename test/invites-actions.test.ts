/**
 * Unit tests for createInvite() + acceptInvite() in app/actions/invites.ts.
 *
 * Scope: 10 branch-coverage tests.
 *   - 7 createInvite tests: validation surface (Lock #2 4-case + role/perm) + 2 happy paths
 *     workspace-only and team-scoped INSERT shape
 *   - 3 acceptInvite tests: pre-check guards (invalid + expired) + RPC failure rich-payload
 *
 * createInvite is integration-untestable end-to-end (auth gate via withAuthContext →
 * cookies via next/headers — no cookie context in vitest). Mocked unit tests cover
 * the validation surface; happy-path INSERT shape verified via mock assertion.
 *
 * acceptInvite end-to-end paths (sub-paths A/B/C, idempotency, project_members
 * propagation) live at test/integration/invites.test.ts against real lane dev DB.
 *
 * Mocks (Shape A — destructured from vi.hoisted, mirrors auth-signup.test.ts):
 *   - @/lib/auth-context.withAuthContext → invokes inner fn with {user, profile, db}
 *   - @/lib/bootstrap-access → getInviteContext + acceptInviteMembership
 *   - @/lib/supabase/server.createClient → returns mock auth.signUp + signInWithPassword
 *   - @/lib/email + @/lib/email/templates → no-op mocks (sendEmail is fire-and-forget)
 *   - next/navigation.redirect → plain vi.fn() (does not throw, per Lane L1 lock)
 *   - next/cache.revalidatePath → plain vi.fn()
 *   - @/db + @/db/schema → empty stubs (mock prevents postgres() at module load)
 *
 * mockDb chainable shape:
 *   db.select(...).from(...).where(...) — uses stable mockWhere across chain
 *   db.insert(...).values(...) — uses stable mockValues
 *   Per-test mockWhere.mockResolvedValueOnce(...) queues call-by-call returns
 *   (e.g. team-scoped tests need 2 selects: teams existence + organizations name)
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const {
  mockWithAuthContext,
  mockGetInviteContext,
  mockAcceptInviteMembership,
  mockSignUp,
  mockSignInWithPassword,
  mockRedirect,
  mockRevalidatePath,
  mockSendEmail,
  mockWhere,
  mockValues,
  mockSelect,
  mockInsert,
} = vi.hoisted(() => {
  // Stable terminals — assertions hit these, mockResolvedValueOnce queues returns
  const mockWhere = vi.fn();
  const mockValues = vi.fn().mockResolvedValue(undefined);
  // Chain wrappers reference stable terminals
  const mockSelect = vi.fn(() => ({ from: vi.fn(() => ({ where: mockWhere })) }));
  const mockInsert = vi.fn(() => ({ values: mockValues }));
  return {
    mockWithAuthContext: vi.fn(),
    mockGetInviteContext: vi.fn(),
    mockAcceptInviteMembership: vi.fn(),
    mockSignUp: vi.fn(),
    mockSignInWithPassword: vi.fn(),
    mockRedirect: vi.fn(),
    mockRevalidatePath: vi.fn(),
    mockSendEmail: vi.fn(),
    mockWhere,
    mockValues,
    mockSelect,
    mockInsert,
  };
});

vi.mock("@/lib/auth-context", () => ({
  withAuthContext: mockWithAuthContext,
}));

vi.mock("@/lib/bootstrap-access", () => ({
  getInviteContext: mockGetInviteContext,
  acceptInviteMembership: mockAcceptInviteMembership,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: {
      signUp: mockSignUp,
      signInWithPassword: mockSignInWithPassword,
    },
  })),
}));

vi.mock("@/lib/email", () => ({
  sendEmail: mockSendEmail,
  APP_URL: "http://test.local",
}));

vi.mock("@/lib/email/templates", () => ({
  inviteEmail: vi.fn(() => "<html>invite</html>"),
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("next/cache", () => ({
  revalidatePath: mockRevalidatePath,
}));

// invites.ts imports `db` only inside the withAuthContext callback (via the ctx
// arg), so `@/db` doesn't need a real db. Stubbed to prevent postgres() at load.
vi.mock("@/db", () => ({ db: {} }));
vi.mock("@/db/schema", () => ({
  invites: {},
  organizations: {},
  teams: { id: "teams.id_col", orgId: "teams.org_id_col" },
  // F1 d1-batch G6: invites.ts createInvite emits invite.created audit on
  // success. Mock needs auditLog symbol so the import resolves; the chain
  // (mockInsert → mockValues → .catch) handles the actual call.
  auditLog: {},
}));

import { createInvite, acceptInvite } from "@/app/actions/invites";

function makeFormData(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
}

// Default profile/db ctx for createInvite tests. Each test mutates as needed
// before calling the action — applied via mockWithAuthContext.mockImplementation.
function makeAuthCtx(overrides: Partial<{ role: string; orgId: string; id: string; fullName: string }> = {}) {
  return {
    user: { id: overrides.id ?? "user-1", email: "lead@x.com" },
    profile: {
      id: overrides.id ?? "user-1",
      orgId: overrides.orgId ?? "org-1",
      role: overrides.role ?? "lead",
      fullName: overrides.fullName ?? "Lead User",
    },
    db: { select: mockSelect, insert: mockInsert },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  // Re-default mockValues since clearAllMocks wipes implementation
  mockValues.mockResolvedValue(undefined);
  // Silence console.error across all tests; Test 10 records + asserts on it
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createInvite() — branch coverage", () => {
  it("Test 1: bad role → {error: 'Invalid role'}, no INSERT", async () => {
    mockWithAuthContext.mockImplementation(async (cb: any) => cb(makeAuthCtx()));

    const result = await createInvite(makeFormData({
      email: "alice@x.com",
      role: "invalid-role",
    }));

    expect(result).toEqual({ error: "Invalid role" });
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it("Test 2: non-lead/admin caller → {error: 'Only leads...'}", async () => {
    mockWithAuthContext.mockImplementation(async (cb: any) =>
      cb(makeAuthCtx({ role: "designer" }))
    );

    const result = await createInvite(makeFormData({
      email: "alice@x.com",
      role: "designer",
    }));

    expect(result).toEqual({ error: "Only leads and admins can invite team members" });
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it("Test 3: teamId without teamRole → {error: 'Team role required...'}", async () => {
    mockWithAuthContext.mockImplementation(async (cb: any) => cb(makeAuthCtx()));

    const result = await createInvite(makeFormData({
      email: "alice@x.com",
      role: "designer",
      teamId: "team-1",
      // teamRole intentionally omitted
    }));

    expect(result).toEqual({ error: "Team role required for team-scoped invite" });
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it("Test 4: teamRole without teamId → {error: 'Team required...'}", async () => {
    mockWithAuthContext.mockImplementation(async (cb: any) => cb(makeAuthCtx()));

    const result = await createInvite(makeFormData({
      email: "alice@x.com",
      role: "designer",
      teamRole: "designer",
      // teamId intentionally omitted
    }));

    expect(result).toEqual({ error: "Team required for team-scoped role" });
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it("Test 5: invalid teamRole ('developer') → {error: 'Invalid team role'}", async () => {
    mockWithAuthContext.mockImplementation(async (cb: any) => cb(makeAuthCtx()));

    const result = await createInvite(makeFormData({
      email: "alice@x.com",
      role: "designer",
      teamId: "team-1",
      teamRole: "developer", // not in VALID_TEAM_ROLES (pm | designer)
    }));

    expect(result).toEqual({ error: "Invalid team role" });
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it("Test 6 (F2 Fix 3): duplicate pending invite → returns friendly error, no INSERT", async () => {
    mockWithAuthContext.mockImplementation(async (cb: any) =>
      cb(makeAuthCtx({ role: "lead", orgId: "org-1", id: "user-1", fullName: "Lead User" }))
    );
    // Pre-check finds an existing pending invite (returns 1 row).
    // Action should short-circuit with friendly error before any INSERT.
    mockWhere.mockResolvedValueOnce([{ id: "existing-pending-invite-id" }]);

    const result = await createInvite(makeFormData({
      email: "alice@x.com",
      role: "designer",
    }));

    expect(result).toEqual({
      error: "An invite for this email is already pending in this workspace.",
    });
    // No INSERT fires (neither invite nor audit) — pre-check short-circuit
    expect(mockInsert).not.toHaveBeenCalled();
    expect(mockValues).not.toHaveBeenCalled();
  });

  it("Test 6b: workspace-only happy path → INSERT without team payload, returns {success, token}", async () => {
    mockWithAuthContext.mockImplementation(async (cb: any) =>
      cb(makeAuthCtx({ role: "lead", orgId: "org-1", id: "user-1", fullName: "Lead User" }))
    );
    // Two SELECTs run on workspace-only happy path (F2 Fix 3 added pre-check):
    //   1. invites pre-check for duplicate pending invite (returns [] = no dup)
    //   2. organizations name lookup
    // (No teamId → teams existence check skipped.)
    mockWhere
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: "org-1", name: "Acme" }]);

    const result = await createInvite(makeFormData({
      email: "alice@x.com",
      role: "designer",
    }));

    // Return shape preserved (Lock #5). Refinement #2: hex-regex token assertion.
    expect(result).toMatchObject({ success: true, token: expect.any(String) });
    const token = (result as { token: string }).token;
    expect(token).toMatch(/^[a-f0-9]{64}$/);

    // INSERT shape: workspace-only invite must NOT include team columns.
    // Two inserts now fire on the success path (F1 d1-batch G6): invite +
    // invite.created audit. mockValues.mock.calls[0] is the invite INSERT;
    // [1] is the audit INSERT. Position-0 is the only one this test cares
    // about (invite-shape verification).
    expect(mockInsert).toHaveBeenCalledTimes(2);
    expect(mockValues).toHaveBeenCalledTimes(2);
    const insertedRow = mockValues.mock.calls[0][0];
    expect(insertedRow).toMatchObject({
      orgId: "org-1",
      email: "alice@x.com",
      role: "designer",
      invitedBy: "user-1",
    });
    expect(insertedRow).not.toHaveProperty("teamId");
    expect(insertedRow).not.toHaveProperty("teamRole");

    // F1 d1-batch G6: invite.created audit emitted at position-1 with
    // {invited_email_domain, functional_role, team_scoped}.
    const auditRow = mockValues.mock.calls[1][0];
    expect(auditRow).toMatchObject({
      workspaceId: "org-1",
      actorUserId: "user-1",
      eventType: "invite.created",
      eventData: {
        invited_email_domain: "x.com",
        functional_role: "designer",
        team_scoped: false,
      },
    });
  });

  it("Test 7: team-scoped happy path → INSERT includes teamId/teamRole", async () => {
    mockWithAuthContext.mockImplementation(async (cb: any) =>
      cb(makeAuthCtx({ role: "lead", orgId: "org-1", id: "user-1", fullName: "Lead User" }))
    );
    // Three SELECTs run on team-scoped happy path (F2 Fix 3 added pre-check):
    //   1. teams existence check
    //   2. invites pre-check for duplicate pending invite (returns [] = no dup)
    //   3. organizations name lookup
    mockWhere
      .mockResolvedValueOnce([{ id: "team-1" }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: "org-1", name: "Acme" }]);

    const result = await createInvite(makeFormData({
      email: "alice@x.com",
      role: "designer",
      teamId: "team-1",
      teamRole: "designer",
    }));

    // Refinement #2: hex-regex token assertion.
    expect(result).toMatchObject({ success: true, token: expect.any(String) });
    const token = (result as { token: string }).token;
    expect(token).toMatch(/^[a-f0-9]{64}$/);

    // 3 SELECTs fired (F2 Fix 3 pre-check added between teams + organizations)
    expect(mockWhere).toHaveBeenCalledTimes(3);

    // INSERT shape: team-scoped invite includes both columns
    const insertedRow = mockValues.mock.calls[0][0];
    expect(insertedRow).toMatchObject({
      orgId: "org-1",
      email: "alice@x.com",
      role: "designer",
      invitedBy: "user-1",
      teamId: "team-1",
      teamRole: "designer",
    });

    // F1 d1-batch G6: invite.created audit emitted at position-1 with
    // team_scoped: true on this path.
    expect(mockValues).toHaveBeenCalledTimes(2);
    const auditRow = mockValues.mock.calls[1][0];
    expect(auditRow).toMatchObject({
      workspaceId: "org-1",
      actorUserId: "user-1",
      eventType: "invite.created",
      eventData: {
        invited_email_domain: "x.com",
        functional_role: "designer",
        team_scoped: true,
      },
    });
  });
});

describe("acceptInvite() — branch coverage", () => {
  it("Test 8: invalid token → {error: 'Invalid invite link'}", async () => {
    mockGetInviteContext.mockResolvedValueOnce(null);

    const result = await acceptInvite("bad-token", makeFormData({}));

    expect(result).toEqual({ error: "Invalid invite link" });
    expect(mockSignUp).not.toHaveBeenCalled();
    expect(mockAcceptInviteMembership).not.toHaveBeenCalled();
  });

  it("Test 9: expired token → {error: 'This invite has expired...'}", async () => {
    mockGetInviteContext.mockResolvedValueOnce({
      orgId: "org-1",
      orgName: "Acme",
      email: "alice@x.com",
      role: "designer",
      invitedBy: "lead-1",
      invitedByName: "Lead",
      acceptedAt: null,
      expiresAt: new Date(Date.now() - 86400000), // 24h ago
    });

    const result = await acceptInvite("token-expired", makeFormData({
      email: "alice@x.com",
      password: "pass",
      fullName: "Alice",
    }));

    expect(result).toEqual({
      error: "This invite has expired. Ask your team lead to send a new one.",
    });
    expect(mockSignUp).not.toHaveBeenCalled();
    expect(mockAcceptInviteMembership).not.toHaveBeenCalled();
  });

  it("Test 10: RPC throws → user-facing fallback + rich-payload console.error, no redirect", async () => {
    mockGetInviteContext.mockResolvedValueOnce({
      orgId: "org-1",
      orgName: "Acme",
      email: "alice@x.com",
      role: "designer",
      invitedBy: "lead-1",
      invitedByName: "Lead",
      acceptedAt: null,
      expiresAt: new Date(Date.now() + 86400000),
    });
    mockSignUp.mockResolvedValueOnce({
      data: { user: { id: "u-1", identities: [{ provider: "email", id: "i1" }] } },
      error: null,
    });
    mockSignInWithPassword.mockResolvedValueOnce({
      data: { user: { id: "u-1" } },
      error: null,
    });
    mockAcceptInviteMembership.mockRejectedValueOnce(new Error("connection timeout"));

    const result = await acceptInvite("token-rpc-fail", makeFormData({
      email: "alice@x.com",
      password: "pass",
      fullName: "Alice",
    }));

    // Lock B contract (mirror C1): user-facing error returned (not raw RPC msg)
    expect(result).toEqual({
      error: "Something went wrong accepting your invite. Please try again or contact support.",
    });

    // Refinement #1: verify post-signUp signInWithPassword fired (session-establish path)
    expect(mockSignInWithPassword).toHaveBeenCalledWith({
      email: "alice@x.com",
      password: "pass",
    });

    // Rich payload — {user_id, email, org_id, error, timestamp}; token NOT logged
    expect(console.error).toHaveBeenCalledWith(
      "[acceptInvite] membership RPC failed:",
      expect.objectContaining({
        user_id: "u-1",
        email: "alice@x.com",
        org_id: "org-1",
        error: "connection timeout",
        timestamp: expect.any(String),
      })
    );

    // No redirect when RPC fails
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

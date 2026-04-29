/**
 * Unit tests for leaveWorkspace() + removeMember() in app/actions/members.ts.
 *
 * Scope: 10 branch-coverage tests covering ROADMAP-prescribed 5 behaviors
 * (owner cannot leave, member can leave, admin cannot remove owner,
 * admin can remove admin, profile marked left_at) + branch coverage.
 *
 *   leaveWorkspace (4): owner blocked, member happy, admin happy, mutation throws
 *   removeMember (6): missing target, caller-not-admin, self-removal,
 *                     target not found, target=owner blocked, happy path
 *
 * Why no integration tests: both actions are wrapped in withAuthContext,
 * which calls supabase.auth.getUser() — requires real cookie context that
 * vitest's @supabase/ssr mock pattern can't supply (returns null user → 401).
 * Same blocker as C2's createInvite + C3's transferOwnership. Pattern
 * established at C2; codified as parking-lot recurring pattern at C3.
 *
 * Mocks (Shape A — destructured from vi.hoisted, mirrors C2 invites + C3
 * ownership canonical):
 *   - @/lib/auth-context.withAuthContext → invokes inner fn with {user, profile, db}
 *   - @/lib/email + @/lib/email/templates → no-op mocks (sendEmail fire-and-forget)
 *   - next/navigation.redirect → plain vi.fn() (does not throw, per Lane L1 lock)
 *   - next/cache.revalidatePath → plain vi.fn()
 *   - @/db + @/db/schema → stubs (mock prevents postgres() at module load)
 *
 * mockDb chainable shape (4 mutation types vs C3's 1):
 *   db.select(...).from(...).where(...) — uses stable mockWhere across chain
 *   db.update(...).set(...).where(...) — mockSet returns {where: mockWhere}
 *   db.delete(...).where(...) — direct chain to mockWhere
 *   db.insert(...).values(...) — mockValues is INSERT terminal
 *
 * Mock chain depth per test (mockWhere queue length):
 *   L1 owner blocked: 1 (caller fetch returns owner)
 *   L2 member happy: 5 (caller + workspace + 2 deletes + 1 update)
 *   L3 admin happy: 5 (same shape as L2)
 *   L4 DELETE throws: 3 (caller + workspace + delete rejects)
 *   R1 missing target: 0 (free check)
 *   R2 caller is member: 1 (caller fetch returns member)
 *   R3 self-removal: 0 (free check, before caller fetch)
 *   R4 target not found: 2 (caller + target empty)
 *   R5 target is owner: 2 (caller + target is owner)
 *   R6 happy admin-removes-admin: 7 (caller + target + profile + workspace + 2 del + 1 upd)
 *
 * Caller membership fetch is the FIRST DB call in both functions
 * (post-PART 2a-r refinement). Tests must queue mockWhere entries
 * starting with [{role: "<caller-role>"}].
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Profile } from "@/db/schema";

const {
  mockWithAuthContext,
  mockSendEmail,
  mockMemberRemovedEmail,
  mockRedirect,
  mockRevalidatePath,
  mockWhere,
  mockValues,
  mockSelect,
  mockFrom,
  mockUpdate,
  mockSet,
  mockDelete,
  mockInsert,
} = vi.hoisted(() => {
  // Stable terminals — assertions hit these, mockResolvedValueOnce queues returns
  const mockWhere = vi.fn();
  const mockValues = vi.fn().mockResolvedValue(undefined);
  return {
    mockWithAuthContext: vi.fn(),
    mockSendEmail: vi.fn(),
    mockMemberRemovedEmail: vi.fn(),
    mockRedirect: vi.fn(),
    mockRevalidatePath: vi.fn(),
    mockWhere,
    mockValues,
    mockSelect: vi.fn(),
    mockFrom: vi.fn(),
    mockUpdate: vi.fn(),
    mockSet: vi.fn(),
    mockDelete: vi.fn(),
    mockInsert: vi.fn(),
  };
});

vi.mock("@/lib/auth-context", () => ({
  withAuthContext: mockWithAuthContext,
}));

vi.mock("@/lib/email", () => ({
  sendEmail: mockSendEmail,
  APP_URL: "http://test.local",
}));

vi.mock("@/lib/email/templates", () => ({
  memberRemovedEmail: mockMemberRemovedEmail,
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("next/cache", () => ({
  revalidatePath: mockRevalidatePath,
}));

// members.ts imports `db` only inside the withAuthContext callback (via the
// ctx arg), so `@/db` doesn't need a real db. Stubbed to prevent postgres()
// at module load.
vi.mock("@/db", () => ({ db: {} }));

// Schema column stubs: drizzle-orm's eq() expects defined column refs as
// left arg. String literals are sufficient — eq() constructs an SQL object
// without validating shape, and tests don't assert on it. Empty {} would
// cause eq(undefined, ...) which throws. Pattern matches C2/C3 schema mocks.
vi.mock("@/db/schema", () => ({
  workspaceMembers: {
    workspaceId: "workspace_members.workspace_id_col",
    userId: "workspace_members.user_id_col",
    role: "workspace_members.role_col",
  },
  teamMemberships: { userId: "project_members.user_id_col" },
  profiles: {
    id: "profiles.id_col",
    email: "profiles.email_col",
    fullName: "profiles.full_name_col",
  },
  auditLog: {},
  organizations: {
    id: "organizations.id_col",
    name: "organizations.name_col",
  },
}));

import { leaveWorkspace, removeMember } from "@/app/actions/members";

function makeFormData(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
}

// Minimal profile subset (Q5 lock from C3 — type cast since we don't stub
// all fields). profile.role is "admin" by default but is NOT used for role
// checks post-PART 2a-r refinement; checks query workspace_members.role
// via callerMembership fetch. profile.role here is a benign default.
const mockProfile = {
  id: "caller-uuid",
  orgId: "workspace-uuid",
  fullName: "Test Caller",
  role: "admin",
} as Profile;

const mockDb = {
  select: mockSelect,
  update: mockUpdate,
  delete: mockDelete,
  insert: mockInsert,
};

beforeEach(() => {
  vi.clearAllMocks();
  // Re-default mockValues (clearAllMocks wipes implementations)
  mockValues.mockResolvedValue(undefined);
  // Re-wire chain shapes after clearAllMocks
  mockSelect.mockReturnValue({ from: mockFrom });
  mockFrom.mockReturnValue({ where: mockWhere });
  mockUpdate.mockReturnValue({ set: mockSet });
  mockSet.mockReturnValue({ where: mockWhere });
  mockDelete.mockReturnValue({ where: mockWhere });
  mockInsert.mockReturnValue({ values: mockValues });
  // Default withAuthContext → invokes inner fn with our fixtures
  mockWithAuthContext.mockImplementation(async (fn: any) =>
    fn({ profile: mockProfile, db: mockDb, user: { id: mockProfile.id } })
  );
  // Default email template returns stub HTML
  mockMemberRemovedEmail.mockReturnValue("<html>removed</html>");
  // Silence console.error; tests assert call presence/absence as needed
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("leaveWorkspace() — branch coverage", () => {
  it("Test L1: owner caller → blocked copy + blocked_owner audit, no DML", async () => {
    // Caller membership fetch returns owner — triggers spec §10.5 block.
    mockWhere.mockResolvedValueOnce([{ role: "owner" }]);

    const result = await leaveWorkspace(new FormData());

    expect(result).toEqual({
      error: "You're the workspace owner. Transfer ownership before leaving.",
    });
    expect(mockValues).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "member.self_remove.blocked_owner",
      })
    );
    expect(mockDelete).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
    // Mapped path → no console.error noise (logging discipline)
    expect(console.error).not.toHaveBeenCalled();
  });

  it("Test L2: member caller happy path → 3 DML + audit + revalidate + redirect", async () => {
    mockWhere
      .mockResolvedValueOnce([{ role: "member" }]) // caller membership
      .mockResolvedValueOnce([{ name: "Acme" }]) // workspace name
      .mockResolvedValueOnce(undefined) // delete workspaceMembers
      .mockResolvedValueOnce(undefined) // delete teamMemberships
      .mockResolvedValueOnce(undefined); // update profiles

    await leaveWorkspace(new FormData());

    expect(mockDelete).toHaveBeenCalledTimes(2);
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    // ROADMAP coverage: profile marked left_at
    expect(mockSet).toHaveBeenCalledWith(
      expect.objectContaining({ leftAt: expect.anything() })
    );
    expect(mockValues).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "member.self_remove.succeeded",
      })
    );
    expect(mockRevalidatePath).toHaveBeenCalledWith("/signup");
    expect(mockRedirect).toHaveBeenCalledWith("/signup");
    expect(console.error).not.toHaveBeenCalled();
  });

  it("Test L3: admin caller happy path → same flow as member", async () => {
    mockWhere
      .mockResolvedValueOnce([{ role: "admin" }]) // caller is admin
      .mockResolvedValueOnce([{ name: "Acme" }])
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined);

    await leaveWorkspace(new FormData());

    expect(mockRedirect).toHaveBeenCalledWith("/signup");
    expect(mockValues).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "member.self_remove.succeeded",
      })
    );
    expect(console.error).not.toHaveBeenCalled();
  });

  it("Test L4: DELETE throws → error copy + console.error rich payload", async () => {
    mockWhere
      .mockResolvedValueOnce([{ role: "member" }]) // caller membership
      .mockResolvedValueOnce([{ name: "Acme" }]) // workspace
      .mockRejectedValueOnce(new Error("DB connection lost")); // delete throws

    const result = await leaveWorkspace(new FormData());

    expect(result).toEqual({
      error: "Something went wrong leaving the workspace. Please try again.",
    });
    expect(console.error).toHaveBeenCalledWith(
      "[leaveWorkspace] mutation failed:",
      expect.objectContaining({
        actor_user_id: expect.any(String),
        workspace_id: expect.any(String),
        error: "DB connection lost",
        timestamp: expect.any(String),
      })
    );
  });
});

describe("removeMember() — branch coverage", () => {
  it("Test R1: missing targetUserId → 'Select a member' copy, no DML", async () => {
    const result = await removeMember(new FormData());

    expect(result).toEqual({ error: "Select a member to remove." });
    expect(mockSelect).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it("Test R2: caller is member (not admin/owner) → permission denied", async () => {
    // Caller membership fetch returns member — fails ADMIN_OR_OWNER check.
    mockWhere.mockResolvedValueOnce([{ role: "member" }]);

    const result = await removeMember(
      makeFormData({ targetUserId: "target-uuid" })
    );

    expect(result).toEqual({
      error: "Only admins or the owner can remove members.",
    });
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it("Test R3: targetUserId === callerId → 'Use Leave workspace' copy", async () => {
    // Self-removal is a free check (before caller membership fetch).
    const result = await removeMember(
      makeFormData({ targetUserId: mockProfile.id })
    );

    expect(result).toEqual({ error: "Use Leave workspace to remove yourself." });
    expect(mockSelect).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it("Test R4: target not in workspace → 'Member not found' copy", async () => {
    mockWhere
      .mockResolvedValueOnce([{ role: "admin" }]) // caller is admin
      .mockResolvedValueOnce([]); // target lookup empty

    const result = await removeMember(
      makeFormData({ targetUserId: "ghost-uuid" })
    );

    expect(result).toEqual({ error: "Member not found in this workspace." });
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it("Test R5: target role is owner → blocked + blocked_owner audit", async () => {
    mockWhere
      .mockResolvedValueOnce([{ role: "admin" }]) // caller is admin
      .mockResolvedValueOnce([{ role: "owner" }]); // target is owner

    const result = await removeMember(
      makeFormData({ targetUserId: "owner-uuid" })
    );

    expect(result).toEqual({
      error: "Cannot remove the workspace owner. Transfer ownership first.",
    });
    expect(mockValues).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "member.admin_remove.blocked_owner",
      })
    );
    expect(mockDelete).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("Test R6: happy path admin-removes-admin → 3 DML + audit + email + revalidate", async () => {
    // ROADMAP coverage: admin can remove admin (target.role="admin" per spec §11.5)
    mockWhere
      .mockResolvedValueOnce([{ role: "admin" }]) // caller is admin
      .mockResolvedValueOnce([{ role: "admin" }]) // target is admin (admin-removes-admin)
      .mockResolvedValueOnce([
        { email: "removed@x.com", fullName: "Removed Person" },
      ]) // target profile
      .mockResolvedValueOnce([{ name: "Acme" }]) // workspace
      .mockResolvedValueOnce(undefined) // delete workspaceMembers
      .mockResolvedValueOnce(undefined) // delete teamMemberships
      .mockResolvedValueOnce(undefined); // update profiles

    const result = await removeMember(
      makeFormData({ targetUserId: "target-uuid" })
    );

    expect(result).toEqual({ success: true });
    expect(mockDelete).toHaveBeenCalledTimes(2);
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    // ROADMAP coverage: profile marked left_at
    expect(mockSet).toHaveBeenCalledWith(
      expect.objectContaining({ leftAt: expect.anything() })
    );
    expect(mockValues).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "member.admin_remove.succeeded",
      })
    );
    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "removed@x.com",
        subject: "You've been removed from Acme",
        templateName: "member_removed",
      })
    );
    // Q2 lock: assert template invoked with parameter shape (regression
    // coverage for action ↔ template signature drift).
    expect(mockMemberRemovedEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientName: expect.any(String),
        workspaceName: "Acme",
        removedByName: expect.any(String),
      })
    );
    expect(mockRevalidatePath).toHaveBeenCalledWith("/dashboard/settings/members");
    expect(mockRevalidatePath).toHaveBeenCalledWith("/dashboard/settings");
    expect(console.error).not.toHaveBeenCalled();
  });
});

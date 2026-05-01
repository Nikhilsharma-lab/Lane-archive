/**
 * Unit tests for transferOwnership() in app/actions/ownership.ts.
 *
 * Scope: 7 branch-coverage tests covering all surface of the action layer.
 *   - 2 validation tests: missing newOwnerUserId, invalid demoteTo
 *   - 1 sole-member pre-check (spec §9.5 case 4)
 *   - 3 RPC gate mapping tests (gates 2/3/4 → spec §9.5 UX copy)
 *   - 1 happy path (revalidate × 2 + sendEmail + redirect)
 *
 * Why no integration tests: transferOwnership is wrapped in withAuthContext,
 * which calls supabase.auth.getUser() — requires real cookie context that
 * vitest's @supabase/ssr mock pattern can't supply (returns null user → 401).
 * Same blocker as C2's createInvite — pattern established at C2, applied here.
 *
 * Mocks (Shape A — destructured from vi.hoisted, mirrors invites-actions.test.ts):
 *   - @/lib/auth-context.withAuthContext → invokes inner fn with {user, profile, db}
 *   - @/lib/email + @/lib/email/templates → no-op mocks (sendEmail fire-and-forget)
 *   - next/navigation.redirect → plain vi.fn() (does not throw, per Lane L1 lock)
 *   - next/cache.revalidatePath → plain vi.fn()
 *   - @/db + @/db/schema → stubs (mock prevents postgres() at module load)
 *
 * mockDb chainable shape:
 *   db.select(...).from(...).where(...) — uses stable mockWhere across chain
 *   db.execute(sql`...`) — uses stable mockExecute
 *   Per-test mockResolvedValueOnce queues call-by-call returns:
 *     - happy path: 1 count + 1 RPC + 1 profile + 1 workspace = 3 mockWhere + 1 mockExecute
 *     - RPC gate fail: 1 count + 1 RPC = 1 mockWhere + 1 mockExecute
 *     - sole-member: 1 count only = 1 mockWhere, 0 mockExecute
 *     - validation fail: 0 mocks needed (action returns early)
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Profile } from "@/db/schema";

const {
  mockWithAuthContext,
  mockSendEmail,
  mockOwnershipTransferredEmail,
  mockOwnershipTransferConfirmationEmail,
  mockRedirect,
  mockRevalidatePath,
  mockWhere,
  mockExecute,
  mockSelect,
  mockFrom,
  mockInsert,
  mockValues,
} = vi.hoisted(() => {
  // Stable terminals — assertions hit these, mockResolvedValueOnce queues returns
  const mockWhere = vi.fn();
  const mockExecute = vi.fn();
  // db.insert(auditLog).values({...}) — chain wrapper + stable terminal
  const mockInsert = vi.fn();
  const mockValues = vi.fn();
  // Chain wrappers point at stable terminals
  const mockFrom = vi.fn();
  const mockSelect = vi.fn();
  return {
    mockWithAuthContext: vi.fn(),
    mockSendEmail: vi.fn(),
    mockOwnershipTransferredEmail: vi.fn(),
    mockOwnershipTransferConfirmationEmail: vi.fn(),
    mockRedirect: vi.fn(),
    mockRevalidatePath: vi.fn(),
    mockWhere,
    mockExecute,
    mockSelect,
    mockFrom,
    mockInsert,
    mockValues,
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
  ownershipTransferredEmail: mockOwnershipTransferredEmail,
  ownershipTransferConfirmationEmail: mockOwnershipTransferConfirmationEmail,
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("next/cache", () => ({
  revalidatePath: mockRevalidatePath,
}));

// ownership.ts imports `db` only inside the withAuthContext callback (via the
// ctx arg), so `@/db` doesn't need a real db. Stubbed to prevent postgres()
// at module load.
vi.mock("@/db", () => ({ db: {} }));

// Schema column stubs: drizzle-orm's eq() expects a defined column reference
// as left arg. String literals are sufficient — eq() constructs an SQL object
// without validating shape, and tests don't assert on it. Empty {} would
// cause eq(undefined, ...) which can throw. Pattern matches C2's
// invites-actions.test.ts schema mock.
vi.mock("@/db/schema", () => ({
  workspaceMembers: { workspaceId: "workspace_members.workspace_id_col" },
  organizations: { id: "organizations.id_col" },
  profiles: { id: "profiles.id_col" },
  auditLog: { id: "audit_log.id_col" },
}));

import { transferOwnership } from "@/app/actions/ownership";

function makeFormData(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
}

// Minimal profile subset (Q5 lock — type cast since we don't stub all fields).
// email field added at C3 to support the second sendEmail call (old-owner
// confirmation) — without it, the new code path's `if (profile.email && ...)`
// guard short-circuits and the test silently doesn't exercise the new branch.
const mockProfile = {
  id: "current-owner-uuid",
  orgId: "workspace-uuid",
  fullName: "Current Owner",
  email: "current-owner@test.lane",
  role: "admin",
} as Profile;

const mockDb = { select: mockSelect, execute: mockExecute, insert: mockInsert };

beforeEach(() => {
  vi.clearAllMocks();
  // Re-wire chainable shape after clearAllMocks (which wipes implementations).
  // Order matters: select() returns {from}; from() returns {where}.
  mockSelect.mockReturnValue({ from: mockFrom });
  mockFrom.mockReturnValue({ where: mockWhere });
  // Insert chain: db.insert(auditLog).values({...}) — mockInsert returns
  // {values: mockValues}; mockValues resolves to a stub (Drizzle's actual
  // return shape isn't asserted, only the call args).
  mockInsert.mockReturnValue({ values: mockValues });
  mockValues.mockResolvedValue(undefined);
  // Default withAuthContext → invokes inner fn with our fixtures
  mockWithAuthContext.mockImplementation(async (fn: any) =>
    fn({ profile: mockProfile, db: mockDb, user: { id: mockProfile.id } })
  );
  // Default email template returns stub HTML (action passes the result to sendEmail)
  mockOwnershipTransferredEmail.mockReturnValue("<html>ownership</html>");
  mockOwnershipTransferConfirmationEmail.mockReturnValue("<html>confirmation</html>");
  // Silence console.error; tests assert call presence/absence as needed
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("transferOwnership() — branch coverage", () => {
  it("Test 1: missing newOwnerUserId → distinct copy, no RPC", async () => {
    const result = await transferOwnership(makeFormData({}));

    expect(result).toEqual({ error: "Select a person to transfer ownership to." });
    expect(mockExecute).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("Test 2: invalid demoteTo → {error: 'Invalid demote target.'}, no RPC", async () => {
    const result = await transferOwnership(
      makeFormData({
        newOwnerUserId: "new-owner-uuid",
        demoteTo: "foo",
      })
    );

    expect(result).toEqual({ error: "Invalid demote target." });
    expect(mockExecute).not.toHaveBeenCalled();
  });

  it("Test 3: sole-member pre-check → spec §9.5 case 4 copy, no RPC", async () => {
    mockWhere.mockResolvedValueOnce([{ memberCount: 1 }]);

    const result = await transferOwnership(
      makeFormData({ newOwnerUserId: "new-owner-uuid" })
    );

    expect(result.error).toContain("at least one other workspace member");
    expect(mockExecute).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("Test 4: RPC gate 2 (caller not owner) → spec §9.5 mapped copy, no log", async () => {
    mockWhere.mockResolvedValueOnce([{ memberCount: 2 }]);
    mockExecute.mockResolvedValueOnce([
      { success: false, message: "Only the current owner can transfer ownership" },
    ]);

    const result = await transferOwnership(
      makeFormData({ newOwnerUserId: "new-owner-uuid" })
    );

    expect(result).toEqual({
      error: "Only the current owner can transfer ownership.",
    });
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
    // Mapped path → no console.error noise (logging discipline)
    expect(console.error).not.toHaveBeenCalled();
  });

  it("Test 5: RPC gate 3 (self-transfer) → spec §9.5 mapped copy", async () => {
    mockWhere.mockResolvedValueOnce([{ memberCount: 2 }]);
    mockExecute.mockResolvedValueOnce([
      { success: false, message: "New owner is already the current owner" },
    ]);

    const result = await transferOwnership(
      makeFormData({ newOwnerUserId: "new-owner-uuid" })
    );

    expect(result).toEqual({ error: "Select a different person." });
    expect(console.error).not.toHaveBeenCalled();
  });

  it("Test 6: RPC gate 4 (non-member target) → spec §9.5 mapped copy", async () => {
    mockWhere.mockResolvedValueOnce([{ memberCount: 2 }]);
    mockExecute.mockResolvedValueOnce([
      { success: false, message: "New owner is not a member of this workspace" },
    ]);

    const result = await transferOwnership(
      makeFormData({ newOwnerUserId: "new-owner-uuid" })
    );

    expect(result).toEqual({ error: "Select a current workspace member." });
    expect(mockExecute).toHaveBeenCalledTimes(1);
    expect(console.error).not.toHaveBeenCalled();
  });

  it("Test 7: happy path → revalidate × 2 + sendEmail + redirect", async () => {
    mockWhere
      .mockResolvedValueOnce([{ memberCount: 2 }]) // sole-member check passes
      .mockResolvedValueOnce([
        // newOwnerProfile fetch
        { id: "new-owner-uuid", email: "newowner@x.com", fullName: "New Owner" },
      ])
      .mockResolvedValueOnce([
        // workspace fetch
        { id: "workspace-uuid", name: "Acme" },
      ]);
    mockExecute.mockResolvedValueOnce([
      { success: true, message: "Ownership transferred successfully" },
    ]);

    await transferOwnership(makeFormData({ newOwnerUserId: "new-owner-uuid" }));

    // Existing: new-owner email assertions
    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "newowner@x.com",
        subject: "You're now the owner of Acme",
        templateName: "ownership_transferred",
      })
    );
    expect(mockOwnershipTransferredEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientName: "New Owner",
        workspaceName: "Acme",
        previousOwnerName: "Current Owner",
        demotedTo: "admin",
      })
    );

    // C3 new: old-owner confirmation email — second sendEmail call
    expect(mockSendEmail).toHaveBeenCalledTimes(2);
    expect(mockSendEmail).toHaveBeenNthCalledWith(2, {
      to: "current-owner@test.lane",
      subject: "You transferred ownership of Acme",
      html: "<html>confirmation</html>",
      templateName: "ownership_transfer_confirmation",
    });

    // C3 new: ownershipTransferConfirmationEmail template called with verbatim args
    expect(mockOwnershipTransferConfirmationEmail).toHaveBeenCalledTimes(1);
    expect(mockOwnershipTransferConfirmationEmail).toHaveBeenCalledWith({
      recipientName: "Current Owner",
      workspaceName: "Acme",
      newOwnerName: "New Owner",
      demotedTo: "admin",
    });

    // C3 new: audit event for the notification (spec §9.6, Q-C3-2 lock)
    expect(mockValues).toHaveBeenCalledWith({
      workspaceId: "workspace-uuid",
      actorUserId: "current-owner-uuid",
      eventType: "ownership.transfer.notification.sent",
      eventData: { recipients: ["new_owner", "old_owner"] },
    });

    expect(mockRevalidatePath).toHaveBeenCalledWith("/dashboard");
    expect(mockRevalidatePath).toHaveBeenCalledWith("/settings");
    expect(mockRedirect).toHaveBeenCalledWith("/dashboard");
  });
});

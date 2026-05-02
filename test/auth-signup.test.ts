/**
 * Unit tests for signup() in app/actions/auth.ts.
 *
 * Scope: 5 branch-coverage tests for signup() ONLY. ensureBootstrapped()
 * is covered by integration tests at test/integration/auth.test.ts since
 * its 3 branches (fast-path, recovered, needs_setup) orchestrate real
 * DB + admin client state — mocking would tautologize the contract.
 *
 * Mocks (Shape A — destructured from vi.hoisted, mirrors db-user.test.ts):
 *   - @/lib/supabase/server.createClient → returns mock auth.signUp + signInWithPassword
 *   - @/lib/bootstrap-access.bootstrapOrganizationMembership → mock RPC wrapper
 *   - next/navigation.redirect → plain vi.fn() recording (does not throw, per L1 lock)
 *   - next/cache.revalidatePath → plain vi.fn()
 *   - @/db → empty (signup() doesn't query db; mock prevents postgres() at module load)
 *   - @/db/schema → empty (workspaceMembers imported but only used in ensureBootstrapped)
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// vi.hoisted() values are available inside vi.mock() factory — required because
// vi.mock() calls are hoisted to the top of the compiled output.
const { mockSignUp, mockSignInWithPassword, mockBootstrap, mockRedirect, mockRevalidatePath } = vi.hoisted(() => ({
  mockSignUp: vi.fn(),
  mockSignInWithPassword: vi.fn(),
  mockBootstrap: vi.fn(),
  mockRedirect: vi.fn(),
  mockRevalidatePath: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: {
      signUp: mockSignUp,
      signInWithPassword: mockSignInWithPassword,
    },
  })),
}));

vi.mock("@/lib/bootstrap-access", () => ({
  bootstrapOrganizationMembership: mockBootstrap,
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("next/cache", () => ({
  revalidatePath: mockRevalidatePath,
}));

// signup() now uses db for db.insert(auditLog) on success path (D5 Commit 1).
// Mock prevents postgres() from running at module load (DATABASE_URL not set in unit env).
// db.insert(auditLog).values({...}) needs both the schema reference AND the chain
// terminals on mockDb — the existing tests covered Test 1-7 paths that didn't reach
// the audit insert; D5 Commit 1's success path triggers the chain. Pattern mirrors
// D2 Commit 3 Test 7 extension for ownership.transfer.notification.sent.
vi.mock("@/db", () => ({
  db: {
    insert: vi.fn().mockReturnValue({ values: vi.fn().mockResolvedValue(undefined) }),
  },
}));
vi.mock("@/db/schema", () => ({
  workspaceMembers: {},
  auditLog: { id: "audit_log.id_col" },
}));

import { signup } from "@/app/actions/auth";

function makeFormData(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  // Silence console.error across all 5 tests; Test 5 records + asserts on it.
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("signup() — branch coverage", () => {
  it("Test 1: happy path — fresh user, full success → metadata stash + redirect /dashboard", async () => {
    mockSignUp.mockResolvedValueOnce({
      data: { user: { id: "uid-1", identities: [{ provider: "email", id: "i1" }] } },
      error: null,
    });
    mockSignInWithPassword.mockResolvedValueOnce({
      data: { user: { id: "uid-1" } },
      error: null,
    });
    mockBootstrap.mockResolvedValueOnce({ orgId: "org-1", profileCreated: true });

    await signup(makeFormData({
      email: "alice@acme.com",
      password: "secret123",
      fullName: "Alice",
      orgName: "Acme",
    }));

    // §5.6 metadata stash contract: pending_org_name + pending_full_name on signUp options.data
    expect(mockSignUp).toHaveBeenCalledWith({
      email: "alice@acme.com",
      password: "secret123",
      options: {
        data: {
          full_name: "Alice",
          pending_org_name: "Acme",
          pending_full_name: "Alice",
        },
      },
    });

    // Bootstrap called with userId from signUp + slugified orgName (4-char random suffix)
    expect(mockBootstrap).toHaveBeenCalledWith(expect.objectContaining({
      userId: "uid-1",
      orgName: "Acme",
      slug: expect.stringMatching(/^acme-[a-z0-9]{4}$/),
      fullName: "Alice",
      email: "alice@acme.com",
    }));

    expect(mockRedirect).toHaveBeenCalledWith("/dashboard");
  });

  it("Test 2: non-recoverable signup error → returns {error}, no signIn, no bootstrap, no redirect", async () => {
    mockSignUp.mockResolvedValueOnce({
      data: { user: null },
      error: { message: "Password should be at least 8 characters" },
    });

    const result = await signup(makeFormData({
      email: "bob@acme.com",
      password: "weak",
      fullName: "Bob",
      orgName: "Acme",
    }));

    // Lock B contract: original error message preserved (not swallowed)
    expect(result).toEqual({ error: "Password should be at least 8 characters" });
    expect(mockSignInWithPassword).not.toHaveBeenCalled();
    expect(mockBootstrap).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  // D5 Commit 1 Q-D5-1 lock: removed auto-recovery via signInWithPassword.
  // Both error-message-includes-already-registered AND identities[]=0 paths
  // now return spec-compliant error immediately. Tests 3+4 updated from
  // "test the auto-recovery happy path" to "test the spec-compliant error
  // shape per spec §5.5 row 1."
  it("Test 3: 'already registered' error → returns spec error + errorCode, NO signIn/bootstrap/redirect", async () => {
    mockSignUp.mockResolvedValueOnce({
      data: { user: null },
      error: { message: "User already registered" },
    });

    const result = await signup(makeFormData({
      email: "carol@acme.com",
      password: "secret123",
      fullName: "Carol",
      orgName: "Acme",
    }));

    expect(result).toEqual({
      error: "An account with this email already exists.",
      errorCode: "email_already_registered",
    });
    expect(mockSignInWithPassword).not.toHaveBeenCalled();
    expect(mockBootstrap).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("Test 4: confirmed-dup (identities empty) → returns spec error + errorCode, NO signIn/bootstrap/redirect", async () => {
    mockSignUp.mockResolvedValueOnce({
      data: { user: { id: "uid-4", identities: [] } },
      error: null,
    });

    const result = await signup(makeFormData({
      email: "dave@acme.com",
      password: "secret123",
      fullName: "Dave",
      orgName: "Acme",
    }));

    expect(result).toEqual({
      error: "An account with this email already exists.",
      errorCode: "email_already_registered",
    });
    expect(mockSignInWithPassword).not.toHaveBeenCalled();
    expect(mockBootstrap).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("Test 5: bootstrap failure → returns user-facing error + console.error rich payload, no redirect", async () => {
    mockSignUp.mockResolvedValueOnce({
      data: { user: { id: "uid-5", identities: [{ provider: "email", id: "i5" }] } },
      error: null,
    });
    mockSignInWithPassword.mockResolvedValueOnce({
      data: { user: { id: "uid-5" } },
      error: null,
    });
    mockBootstrap.mockRejectedValueOnce(new Error("RPC failed"));

    const result = await signup(makeFormData({
      email: "eve@acme.com",
      password: "secret123",
      fullName: "Eve",
      orgName: "Acme",
    }));

    // Lock B contract: user-facing error returned (not swallowed)
    expect(result).toEqual({
      error: "Something went wrong setting up your workspace. Please try again or contact support.",
    });

    // L5 lock contract: rich payload — {user_id, email, error, timestamp}
    expect(console.error).toHaveBeenCalledWith(
      "[signup] workspace bootstrap failed:",
      expect.objectContaining({
        user_id: "uid-5",
        email: "eve@acme.com",
        error: "RPC failed",
        timestamp: expect.any(String),
      })
    );

    // No redirect when bootstrap fails
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

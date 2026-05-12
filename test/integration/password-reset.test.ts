/**
 * Integration tests for password-reset Supabase Auth mechanisms.
 *
 * Scope: 3 contract-coverage tests against real Lane Dev Supabase Auth.
 * Tests the API surfaces requestPasswordReset + completePasswordReset
 * rely on — admin.generateLink({type:'recovery'}) + admin.updateUserById.
 * Unit tests at test/password-reset.test.ts cover the action wrappers'
 * branch logic with mocks; these tests cover the underlying contracts
 * with real API calls.
 *
 * Per project convention (test/integration/auth.test.ts:14-16):
 * mocking the Supabase admin API would tautologize the contract — real
 * calls exercise the actual API shape and surface drift if Supabase
 * updates its response shape.
 *
 * Cleanup (per L7 lock — deterministic prefix):
 *   afterEach: admin.deleteUser per createdUserIds. No Lane DB inserts
 *   in these tests (admin.createUser only touches auth.users, not
 *   public.profiles or public.workspace_members), so no FK chain
 *   cleanup is needed.
 *   Targeted by TEST_PREFIX 'auth-arc-C-vitest-' on email.
 */

import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { randomUUID, randomBytes } from "node:crypto";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
// Lowercase per Supabase Auth's email-normalization behavior (verified
// 2026-05-12: admin.createUser({email: "Auth-Arc-C-..."}) returns user
// with email "auth-arc-c-..." — the assertion linkData.user.email ===
// email fails on case mismatch otherwise). Mirrors test/integration/
// auth.test.ts c1-vitest- convention.
const TEST_PREFIX = "auth-arc-c-vitest-";

let admin: ReturnType<typeof createSupabaseClient>;
const createdUserIds: string[] = [];

describe("Password reset mechanisms (Supabase Auth admin) — integration", () => {
  beforeAll(() => {
    if (!SUPABASE_URL || !SERVICE_KEY || !ANON_KEY) {
      throw new Error(
        "Integration tests require NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY + NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local",
      );
    }
    admin = createSupabaseClient(SUPABASE_URL, SERVICE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  });

  afterEach(async () => {
    for (const userId of createdUserIds) {
      await admin.auth.admin.deleteUser(userId);
    }
    createdUserIds.length = 0;
  });

  it("Test 1: admin.generateLink for existing user returns valid recovery action_link", async () => {
    const email = `${TEST_PREFIX}${randomUUID()}@example.com`;

    // Setup: real user via admin.createUser
    const { data: createData, error: createError } =
      await admin.auth.admin.createUser({
        email,
        password: "originalPass1234",
        email_confirm: true,
      });
    expect(createError).toBeNull();
    expect(createData.user).toBeDefined();
    createdUserIds.push(createData.user!.id);

    // Act: generate recovery link (the action's core mechanism)
    const { data: linkData, error: linkError } =
      await admin.auth.admin.generateLink({
        type: "recovery",
        email,
        options: {
          redirectTo: `${SUPABASE_URL}/auth/callback?next=%2Freset-password`,
        },
      });

    // Assert: action_link present + shape matches contract
    expect(linkError).toBeNull();
    expect(linkData.properties?.action_link).toBeDefined();
    expect(linkData.properties?.action_link).toContain("type=recovery");
    expect(linkData.user?.email).toBe(email);
  });

  it("Test 2: admin.generateLink for non-existent user surfaces error (action's enumeration-protection branch)", async () => {
    const email = `${TEST_PREFIX}nonexistent-${randomUUID()}@example.com`;

    // Act: generate link for an email that has no auth.users row
    const { data, error } = await admin.auth.admin.generateLink({
      type: "recovery",
      email,
      options: {
        redirectTo: `${SUPABASE_URL}/auth/callback?next=%2Freset-password`,
      },
    });

    // Assert: either error is non-null OR data.properties.action_link
    // is absent. The action's enumeration-protection branch
    // (requestPasswordReset:84-99) handles BOTH cases — it logs the
    // skip + redirects anyway, never leaking existence to the client.
    const noLink =
      error !== null || !data?.properties?.action_link;
    expect(noLink).toBe(true);
  });

  it("Test 3: admin.updateUserById changes password — round-trip via signInWithPassword with new password", async () => {
    const email = `${TEST_PREFIX}${randomUUID()}@example.com`;
    const originalPassword = "originalPass1234";
    const newPassword = randomBytes(16).toString("hex");

    // Setup: user with known password
    const { data: createData, error: createError } =
      await admin.auth.admin.createUser({
        email,
        password: originalPassword,
        email_confirm: true,
      });
    expect(createError).toBeNull();
    const userId = createData.user!.id;
    createdUserIds.push(userId);

    // Act: update password via admin (simulates completePasswordReset's
    // effect — actual call uses supabase.auth.updateUser with the recovery
    // session; admin.updateUserById is equivalent at the data layer)
    const { error: updateError } = await admin.auth.admin.updateUserById(
      userId,
      { password: newPassword },
    );
    expect(updateError).toBeNull();

    // Assert: sign in with NEW password via anon client (closes the loop)
    const anonClient = createSupabaseClient(SUPABASE_URL!, ANON_KEY!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: signInData, error: signInError } =
      await anonClient.auth.signInWithPassword({
        email,
        password: newPassword,
      });
    expect(signInError).toBeNull();
    expect(signInData.user?.id).toBe(userId);

    // Sanity: old password no longer works (definitively confirms the
    // update took effect; catches "old password also still works"
    // failure modes where updateUserById silently added rather than
    // replaced).
    const { error: oldSignInError } = await anonClient.auth.signInWithPassword({
      email,
      password: originalPassword,
    });
    expect(oldSignInError).not.toBeNull();
  });
});

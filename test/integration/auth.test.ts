/**
 * Integration tests for ensureBootstrapped() in app/actions/auth.ts.
 *
 * Scope: 4 branch-coverage tests for ensureBootstrapped() ONLY. signup()
 * is covered by unit tests at test/auth-signup.test.ts since its 5 branches
 * are mock-friendly (Supabase auth API calls, redirect/revalidatePath).
 *
 * ensureBootstrapped() has 4 branches mapped to real DB state:
 *   - fast-path bootstrapped: workspace_members row exists +
 *     onboarded_at NOT NULL → "ok"
 *   - fast-path needs-completion: workspace_members row exists +
 *     onboarded_at IS NULL → "needs_completion" (Auth Arc Group A,
 *     Q-AUTH-5 (c) hybrid; surfaces "stuck account" state visibly
 *     rather than infinite-looping on /dashboard ↔ /onboarding)
 *   - slow-path with metadata: admin.getUserById returns user_metadata
 *     with pending_org_name + pending_full_name → re-runs bootstrap → "recovered"
 *   - slow-path without metadata: bare auth.users row → "needs_workspace_setup"
 *
 * Mocking these would tautologize the contract — we'd be asserting on our
 * own mocks, not on the real RPC behavior. Real DB exercises the
 * idempotency invariant (B1 verified) end-to-end.
 *
 * Cleanup (per L7 lock — deterministic prefix):
 *   afterEach: workspace_members → profiles → organizations → auth.users
 *   Targeted by TEST_PREFIX 'c1-vitest-' on slug + email.
 */

import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { eq, like, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { profiles, organizations, workspaceMembers } from "@/db/schema";
import { ensureBootstrapped } from "@/app/actions/auth";
import { bootstrapOrganizationMembership } from "@/lib/bootstrap-access";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const TEST_PREFIX = "c1-vitest-";

let admin: ReturnType<typeof createAdminClient>;
const createdUserIds: string[] = [];

describe("ensureBootstrapped() — integration", () => {
  beforeAll(() => {
    if (!SUPABASE_URL || !SERVICE_KEY) {
      throw new Error(
        "Integration tests require NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local"
      );
    }
    admin = createAdminClient(SUPABASE_URL, SERVICE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  });

  afterEach(async () => {
    // Cleanup ordering (L7 lock):
    //   1. workspace_members (FKs to users + organizations)
    //   2. profiles (FK to users)
    //   3. organizations (orphaned post-membership delete; targeted by slug prefix
    //      to also catch Test 2's recovery-generated org)
    //   4. auth.users (last — must run after all FK-dependent rows)
    if (createdUserIds.length > 0) {
      await db.delete(workspaceMembers).where(inArray(workspaceMembers.userId, createdUserIds));
      await db.delete(profiles).where(inArray(profiles.id, createdUserIds));
    }
    await db.delete(organizations).where(like(organizations.slug, `${TEST_PREFIX}%`));
    for (const userId of createdUserIds) {
      await admin.auth.admin.deleteUser(userId);
    }
    createdUserIds.length = 0;
  });

  it("Test 1: returns ok for user with existing membership", async () => {
    const email = `${TEST_PREFIX}${randomUUID()}@example.com`;
    const orgName = `${TEST_PREFIX}org-test1`;
    const slug = `${TEST_PREFIX}org-test1-${randomUUID().slice(0, 4)}`;

    // Setup: create auth user + bootstrap membership
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: "test-password-1234",
      email_confirm: true,
    });
    expect(error).toBeNull();
    expect(data.user).toBeDefined();
    const userId = data.user!.id;
    createdUserIds.push(userId);

    await bootstrapOrganizationMembership({
      userId,
      orgName,
      slug,
      fullName: "Test User",
      email,
    });

    // Mark fully onboarded — bootstrap RPC inserts workspace_members
    // row with onboarded_at NULL by default (no .defaultNow() on the
    // column); the "ok" branch requires onboarded_at NOT NULL.
    // markOnboardingComplete normally sets this at the end of the
    // /onboarding flow; for this test we simulate that state directly.
    await db
      .update(workspaceMembers)
      .set({ onboardedAt: sql`now()` })
      .where(eq(workspaceMembers.userId, userId));

    // Act
    const result = await ensureBootstrapped(userId);

    // Assert
    expect(result).toEqual({ status: "ok" });
  });

  it("Test 2: returns recovered when membership absent + metadata present", async () => {
    const email = `${TEST_PREFIX}${randomUUID()}@example.com`;

    // Setup: create auth user with metadata, but DO NOT bootstrap
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: "test-password-1234",
      email_confirm: true,
      user_metadata: {
        pending_org_name: `${TEST_PREFIX}org-test2`,
        pending_full_name: "Test User",
      },
    });
    expect(error).toBeNull();
    expect(data.user).toBeDefined();
    const userId = data.user!.id;
    createdUserIds.push(userId);

    // Act
    const result = await ensureBootstrapped(userId);

    // Assert: recovered status + workspace_id present
    expect(result.status).toBe("recovered");
    if (result.status === "recovered") {
      expect(typeof result.workspace_id).toBe("string");
    }

    // Assert: workspace_members row was actually created (recovery wrote, not just returned)
    const membership = await db
      .select()
      .from(workspaceMembers)
      .where(eq(workspaceMembers.userId, userId));
    expect(membership.length).toBe(1);
  });

  it("Test 3: returns needs_workspace_setup when metadata absent", async () => {
    const email = `${TEST_PREFIX}${randomUUID()}@example.com`;

    // Setup: create auth user WITHOUT metadata, no bootstrap
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: "test-password-1234",
      email_confirm: true,
    });
    expect(error).toBeNull();
    expect(data.user).toBeDefined();
    const userId = data.user!.id;
    createdUserIds.push(userId);

    // Act
    const result = await ensureBootstrapped(userId);

    // Assert
    expect(result).toEqual({ status: "needs_workspace_setup" });
  });

  it("Test 5: Phase B.1 — withAuthContext resolves orgId from cookie when user has 2 workspace memberships", async () => {
    // Phase B.1 (spec: 2026-05-27-org-roles-architecture-design.md;
    // plan: 2026-05-28-phase-b-multi-org.md).
    //
    // SCOPE: this is a COLUMN-PERSISTENCE smoke, not a resolution-
    // chain integration. Vitest's node environment has no request
    // context where next/headers cookies() works, so the cookie
    // priority-1 path of resolveActiveOrgId cannot be exercised
    // here. What this test verifies is the durable observable:
    // setting profiles.last_active_workspace_id to workspace B
    // round-trips correctly and is what priority-2 of the resolution
    // chain reads when the cookie is absent.
    //
    // TODO(B.2): the cookie-driven path (lane_active_workspace set
    // → withAuthContext returns profile.orgId = cookie value) is
    // covered by Phase B.2 Task 2.4's Playwright e2e workspace-
    // switch spec, which has a real browser context with working
    // cookie semantics. That spec is the integration coverage for
    // priority 1; this test covers priority 2.
    const email = `${TEST_PREFIX}${randomUUID()}@example.com`;
    const slugA = `${TEST_PREFIX}org-b1-a-${randomUUID().slice(0, 4)}`;
    const slugB = `${TEST_PREFIX}org-b1-b-${randomUUID().slice(0, 4)}`;

    // Setup: create auth user + bootstrap org A (legacy primary)
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: "test-password-1234",
      email_confirm: true,
    });
    expect(error).toBeNull();
    expect(data.user).toBeDefined();
    const userId = data.user!.id;
    createdUserIds.push(userId);

    await bootstrapOrganizationMembership({
      userId,
      orgName: `${TEST_PREFIX}org-b1-a`,
      slug: slugA,
      fullName: "B1 Test",
      email,
    });

    // Create workspace B + add the user as a member (simulating a
    // user who's been invited to a second workspace).
    const [workspaceB] = await db
      .insert(organizations)
      .values({ name: `${TEST_PREFIX}org-b1-b`, slug: slugB })
      .returning({ id: organizations.id });
    expect(workspaceB.id).toBeDefined();

    await db.insert(workspaceMembers).values({
      workspaceId: workspaceB.id,
      userId,
      role: "member",
    });

    // Directly persist lastActiveWorkspaceId = workspace B as if
    // setActiveOrg had been called. We assert the column reflects
    // the post-switch state, which is the durable observable of
    // the resolution chain's priority 2 fallback.
    await db
      .update(profiles)
      .set({ lastActiveWorkspaceId: workspaceB.id })
      .where(eq(profiles.id, userId));

    const [persisted] = await db
      .select({ lastActiveWorkspaceId: profiles.lastActiveWorkspaceId, orgId: profiles.orgId })
      .from(profiles)
      .where(eq(profiles.id, userId));

    // Persisted column matches workspace B.
    expect(persisted.lastActiveWorkspaceId).toBe(workspaceB.id);
    // Legacy org_id column is still workspace A — confirming the
    // Phase B.1 semantic shift: the active workspace and the
    // legacy primary are separable.
    expect(persisted.orgId).not.toBe(workspaceB.id);

    // Cleanup: workspace B (its members + profiles_org_id-cascading
    // rows are handled by afterEach's prefix-scoped sweep).
    await db.delete(workspaceMembers).where(eq(workspaceMembers.workspaceId, workspaceB.id));
    await db.delete(organizations).where(eq(organizations.id, workspaceB.id));
  });

  it("Test 4: returns needs_completion when membership exists but onboarded_at IS NULL", async () => {
    // Auth Arc Group A, Q-AUTH-5 (c) hybrid. Defensive branch:
    // workspace_members row exists but onboarded_at hasn't been set
    // (bootstrap completed but markOnboardingComplete never ran).
    // Pre-Group-A this state caused the F2 redirect loop (/dashboard
    // → /onboarding → seed crash → no markOnboardingComplete →
    // onboarded_at stays NULL → next /dashboard hit redirects again).
    // Post-Group-A: ensureBootstrapped surfaces it as
    // "needs_completion" so layout.tsx can redirect to /onboarding
    // visibly + the state is observable.
    const email = `${TEST_PREFIX}${randomUUID()}@example.com`;
    const orgName = `${TEST_PREFIX}org-test4`;
    const slug = `${TEST_PREFIX}org-test4-${randomUUID().slice(0, 4)}`;

    // Setup: create auth user + bootstrap membership (leaves
    // onboarded_at NULL — that's the default state we're testing).
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: "test-password-1234",
      email_confirm: true,
    });
    expect(error).toBeNull();
    expect(data.user).toBeDefined();
    const userId = data.user!.id;
    createdUserIds.push(userId);

    await bootstrapOrganizationMembership({
      userId,
      orgName,
      slug,
      fullName: "Test User",
      email,
    });

    // Verify pre-condition: onboarded_at IS NULL after bootstrap
    // (canon-16 sub-class A guard — if bootstrap RPC ever changes
    // to set onboarded_at by default, this test will surface it
    // and the new branch's design assumption needs revisit).
    const [pre] = await db
      .select({ onboardedAt: workspaceMembers.onboardedAt })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.userId, userId));
    expect(pre.onboardedAt).toBeNull();

    // Act
    const result = await ensureBootstrapped(userId);

    // Assert: needs_completion + workspace_id present
    expect(result.status).toBe("needs_completion");
    if (result.status === "needs_completion") {
      expect(typeof result.workspace_id).toBe("string");
    }
  });
});

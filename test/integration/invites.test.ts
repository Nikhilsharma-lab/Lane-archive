/**
 * Integration tests for acceptInvite() in app/actions/invites.ts.
 *
 * Scope: 5 branch-coverage tests for end-to-end flows that require
 * real DB transactions (RPC atomicity, team_role propagation,
 * idempotency invariants, sub-path B BLOCK behavior with real
 * auth.users collisions).
 *
 * createInvite() integration tests are intentionally excluded —
 * its withAuthContext gate requires cookie context not available
 * in vitest. createInvite is fully covered by 7 mock-based unit
 * tests at test/invites-actions.test.ts.
 *
 * audit_log Pattern i/ii is intentionally NOT asserted here. RPC
 * contract is verified by 15 pg-tap assertions in
 * test/sql/test_migration_0013.sql. Integration tier focuses on
 * action-layer contract: workspace_members + project_members +
 * invites.accepted_at + redirect.
 *
 * Mocks (justified):
 *   - next/navigation.redirect: requires Next.js runtime; vi.fn()
 *     records call args without aborting test flow
 *   - next/cache.revalidatePath: same reason
 *   - @/lib/supabase/server.createClient: returns vanilla supabase-js
 *     client with anon key (no cookie adapter, no session persistence).
 *     signUp/signInWithPassword still hit real Supabase Auth — this
 *     mock only sidesteps the cookies() requirement of @supabase/ssr.
 *
 * Empirical assumption (verify on first run): lane dev Supabase has
 * email confirmation disabled. If enabled, Tests 1-3 fail at
 * signInWithPassword inside acceptInvite. Disable in Supabase Auth
 * settings if so.
 *
 * Cleanup ordering (FK-leaf-first):
 *   project_members → workspace_members → invites → profiles →
 *   teams → organizations → auth.users
 *
 * Targeted by TEST_PREFIX 'c2-vitest-' on slugs, team names, and
 * emails. UUIDs ensure cross-run isolation. Tracking arrays for
 * userIds and teamIds catch fixtures created during the run;
 * prefix-targeted deletes catch orphans from prior failed runs.
 */

import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { randomUUID, randomBytes } from "node:crypto";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { eq, like, inArray } from "drizzle-orm";

// vi.hoisted block so mocks are accessible inside vi.mock() factories
const { mockRedirect, mockRevalidatePath } = vi.hoisted(() => ({
  mockRedirect: vi.fn(),
  mockRevalidatePath: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));
vi.mock("next/cache", () => ({ revalidatePath: mockRevalidatePath }));

// Bypass @supabase/ssr cookies() requirement. Returns vanilla supabase-js
// client with anon key — auth calls still execute against real Supabase
// Auth, just without cookie-based session persistence.
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => {
    const { createClient: createSupabaseClient } = await import("@supabase/supabase-js");
    return createSupabaseClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { autoRefreshToken: false, persistSession: false } }
    );
  }),
}));

import { db } from "@/db";
import {
  profiles,
  organizations,
  workspaceMembers,
  invites,
  teams,
  projectMembers,
} from "@/db/schema";
import { acceptInvite } from "@/app/actions/invites";
import { bootstrapOrganizationMembership } from "@/lib/bootstrap-access";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const TEST_PREFIX = "c2-vitest-";

let admin: ReturnType<typeof createAdminClient>;
const createdUserIds: string[] = [];
const createdTeamIds: string[] = [];

function makeFormData(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
}

// Shared inviter setup for Tests 1-4. Test 5 uses helper for inviter
// then adds a separate collision-user creation inline.
async function setupInviterContext(testTag: string) {
  const inviterEmail = `${TEST_PREFIX}${testTag}-inviter-${randomUUID()}@example.com`;
  const orgName = `${TEST_PREFIX}org-${testTag}`;
  const slug = `${TEST_PREFIX}org-${testTag}-${randomUUID().slice(0, 4)}`;
  const { data, error } = await admin.auth.admin.createUser({
    email: inviterEmail,
    password: "test-password-1234",
    email_confirm: true,
  });
  if (error) throw error;
  const userId = data.user!.id;
  createdUserIds.push(userId);
  const bootstrap = await bootstrapOrganizationMembership({
    userId,
    orgName,
    slug,
    fullName: `${testTag} Inviter`,
    email: inviterEmail,
  });
  return { inviterUserId: userId, orgId: bootstrap.orgId };
}

describe("acceptInvite() — integration", () => {
  beforeAll(() => {
    if (!SUPABASE_URL || !SERVICE_KEY || !ANON_KEY) {
      throw new Error(
        "Integration tests require NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in .env.local"
      );
    }
    admin = createAdminClient(SUPABASE_URL, SERVICE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  });

  afterEach(async () => {
    // Cleanup ordering (FK-leaf-first):
    //   1. project_members   (FK to teams, profiles, organizations)
    //   2. workspace_members (FK to organizations, auth.users)
    //   3. invites           (FK to organizations, auth.users via invitedBy)
    //   4. teams             (FK to profiles via created_by, organizations via org_id)
    //                        ↑ MUST come before profiles delete
    //   5. profiles          (FK to auth.users)
    //   6. organizations     (no incoming FK after above)
    //   7. auth.users        (last)
    if (createdUserIds.length > 0) {
      await db.delete(projectMembers).where(inArray(projectMembers.userId, createdUserIds));
      await db.delete(workspaceMembers).where(inArray(workspaceMembers.userId, createdUserIds));
      await db.delete(invites).where(inArray(invites.invitedBy, createdUserIds));
    }
    // Teams cleanup BEFORE profiles (teams.created_by → profiles.id FK).
    // Tracking-array delete first, then prefix sweep for orphans.
    if (createdTeamIds.length > 0) {
      await db.delete(teams).where(inArray(teams.id, createdTeamIds));
    }
    await db.delete(teams).where(like(teams.name, `${TEST_PREFIX}%`));
    if (createdUserIds.length > 0) {
      await db.delete(profiles).where(inArray(profiles.id, createdUserIds));
    }
    await db.delete(organizations).where(like(organizations.slug, `${TEST_PREFIX}%`));
    for (const userId of createdUserIds) {
      await admin.auth.admin.deleteUser(userId);
    }
    createdUserIds.length = 0;
    createdTeamIds.length = 0;
    vi.clearAllMocks();
  });

  it("Test 1: team-scoped accept — workspace_members + project_members(team_role='designer') + invites.accepted_at", async () => {
    const { inviterUserId, orgId } = await setupInviterContext("test1");
    const inviteeEmail = `${TEST_PREFIX}invitee-test1-${randomUUID()}@example.com`;
    const teamName = `${TEST_PREFIX}team-test1`;
    const token = randomBytes(32).toString("hex");

    // Setup: team (created_by is NOT NULL — supply inviterUserId)
    const [teamRow] = await db
      .insert(teams)
      .values({ orgId, name: teamName, createdBy: inviterUserId })
      .returning();
    createdTeamIds.push(teamRow.id);

    // Setup: team-scoped invite
    await db.insert(invites).values({
      orgId,
      email: inviteeEmail,
      token,
      role: "designer",
      invitedBy: inviterUserId,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      teamId: teamRow.id,
      teamRole: "designer",
    });

    // Act
    await acceptInvite(
      token,
      makeFormData({
        email: inviteeEmail,
        password: "test-password-5678",
        fullName: "Invitee Test1",
      })
    );

    // Capture invitee userId from workspace_members. Fail-fast on count
    // mismatch — if count is wrong, this assertion surfaces directly with
    // a meaningful message, and the subsequent find is guaranteed non-null.
    const memberships = await db
      .select()
      .from(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, orgId));
    expect(memberships.length).toBe(2);
    const inviteeMembership = memberships.find((m) => m.userId !== inviterUserId)!;
    createdUserIds.push(inviteeMembership.userId);

    // Assert: project_members row with team_role='designer'
    const projMembers = await db
      .select()
      .from(projectMembers)
      .where(eq(projectMembers.userId, inviteeMembership.userId));
    expect(projMembers.length).toBe(1);
    expect(projMembers[0].teamRole).toBe("designer");
    expect(projMembers[0].teamId).toBe(teamRow.id);

    // Assert: invites.accepted_at populated, accepted_by = invitee
    const [updatedInvite] = await db
      .select()
      .from(invites)
      .where(eq(invites.token, token));
    expect(updatedInvite.acceptedAt).not.toBeNull();
    expect(updatedInvite.acceptedBy).toBe(inviteeMembership.userId);

    // Assert: redirect was called with /dashboard
    expect(mockRedirect).toHaveBeenCalledWith("/dashboard");
  });

  it("Test 2: workspace-only accept — workspace_members only, no project_members", async () => {
    const { inviterUserId, orgId } = await setupInviterContext("test2");
    const inviteeEmail = `${TEST_PREFIX}invitee-test2-${randomUUID()}@example.com`;
    const token = randomBytes(32).toString("hex");

    // Setup: workspace-only invite (no team_id, no team_role)
    await db.insert(invites).values({
      orgId,
      email: inviteeEmail,
      token,
      role: "designer",
      invitedBy: inviterUserId,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });

    // Act
    await acceptInvite(
      token,
      makeFormData({
        email: inviteeEmail,
        password: "test-password-5678",
        fullName: "Invitee Test2",
      })
    );

    // Capture invitee userId. Fail-fast on count.
    const memberships = await db
      .select()
      .from(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, orgId));
    expect(memberships.length).toBe(2);
    const inviteeMembership = memberships.find((m) => m.userId !== inviterUserId)!;
    createdUserIds.push(inviteeMembership.userId);

    // Assert: NO project_members row for invitee
    const projMembers = await db
      .select()
      .from(projectMembers)
      .where(eq(projectMembers.userId, inviteeMembership.userId));
    expect(projMembers.length).toBe(0);

    // Assert: invites.accepted_at populated
    const [updatedInvite] = await db
      .select()
      .from(invites)
      .where(eq(invites.token, token));
    expect(updatedInvite.acceptedAt).not.toBeNull();

    expect(mockRedirect).toHaveBeenCalledWith("/dashboard");
  });

  it("Test 3: idempotent re-accept — second call returns 'already used' error", async () => {
    const { inviterUserId, orgId } = await setupInviterContext("test3");
    const inviteeEmail = `${TEST_PREFIX}invitee-test3-${randomUUID()}@example.com`;
    const token = randomBytes(32).toString("hex");

    await db.insert(invites).values({
      orgId,
      email: inviteeEmail,
      token,
      role: "designer",
      invitedBy: inviterUserId,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });

    // Act 1: first accept (succeeds)
    await acceptInvite(
      token,
      makeFormData({
        email: inviteeEmail,
        password: "test-password-5678",
        fullName: "Invitee Test3",
      })
    );

    // Capture invitee userId. Fail-fast on count.
    const memberships1 = await db
      .select()
      .from(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, orgId));
    expect(memberships1.length).toBe(2);
    const inviteeMembership = memberships1.find((m) => m.userId !== inviterUserId)!;
    createdUserIds.push(inviteeMembership.userId);
    const firstAcceptedAt = (
      await db.select().from(invites).where(eq(invites.token, token))
    )[0].acceptedAt;
    expect(firstAcceptedAt).not.toBeNull();

    // Act 2: second accept (returns error from getInviteContext pre-check)
    const result2 = await acceptInvite(
      token,
      makeFormData({
        email: inviteeEmail,
        password: "test-password-5678",
        fullName: "Invitee Test3",
      })
    );

    // Assert: error returned (NOT redirect, NOT BLOCK_ERROR_COPY)
    expect(result2).toEqual({ error: "This invite has already been used" });

    // Assert: workspace_members count unchanged
    const memberships2 = await db
      .select()
      .from(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, orgId));
    expect(memberships2.length).toBe(2);

    // Assert: invites.accepted_at unchanged from first call
    const secondAcceptedAt = (
      await db.select().from(invites).where(eq(invites.token, token))
    )[0].acceptedAt;
    expect(secondAcceptedAt).toEqual(firstAcceptedAt);
  });

  it("Test 4: email mismatch — pre-check fails before signUp", async () => {
    const { inviterUserId, orgId } = await setupInviterContext("test4");
    const inviteEmail = `${TEST_PREFIX}invitee-test4-${randomUUID()}@example.com`;
    const submittedEmail = `${TEST_PREFIX}wrong-test4-${randomUUID()}@example.com`;
    const token = randomBytes(32).toString("hex");

    await db.insert(invites).values({
      orgId,
      email: inviteEmail,
      token,
      role: "designer",
      invitedBy: inviterUserId,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });

    // Act: submit with mismatched email
    const result = await acceptInvite(
      token,
      makeFormData({
        email: submittedEmail,
        password: "test-password-5678",
        fullName: "Wrong Person",
      })
    );

    expect(result).toEqual({
      error: "This invite was sent to a different email address",
    });

    // Assert: no new workspace_members row created (only inviter)
    const memberships = await db
      .select()
      .from(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, orgId));
    expect(memberships.length).toBe(1);

    // Assert: invites.accepted_at remains null
    const [updatedInvite] = await db
      .select()
      .from(invites)
      .where(eq(invites.token, token));
    expect(updatedInvite.acceptedAt).toBeNull();
  });

  it("Test 5: sub-path B (existing account) — BLOCK_ERROR_COPY returned", async () => {
    const { inviterUserId, orgId } = await setupInviterContext("test5");
    const collisionEmail = `${TEST_PREFIX}collide-test5-${randomUUID()}@example.com`;
    const token = randomBytes(32).toString("hex");

    // Pre-create the existing account that the invitee will collide with.
    // email_confirm: true makes Supabase signUp return "User already
    // registered" deterministically (instead of empty-identities ghost
    // path). Both detection paths terminate with BLOCK_ERROR_COPY,
    // but pinning the path makes test behavior stable across runs.
    const { data: existingUser, error: existingErr } =
      await admin.auth.admin.createUser({
        email: collisionEmail,
        password: "different-password-9999",
        email_confirm: true,
      });
    if (existingErr) throw existingErr;
    createdUserIds.push(existingUser.user!.id);

    await db.insert(invites).values({
      orgId,
      email: collisionEmail,
      token,
      role: "designer",
      invitedBy: inviterUserId,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });

    // Act
    const result = await acceptInvite(
      token,
      makeFormData({
        email: collisionEmail,
        password: "test-password-5678",
        fullName: "Collision Person",
      })
    );

    expect(result).toEqual({
      error:
        "An account with this email already exists. Ask your team admin to add you directly via team settings.",
    });

    // Assert: no new workspace_members row for collision user
    const collisionMembership = await db
      .select()
      .from(workspaceMembers)
      .where(eq(workspaceMembers.userId, existingUser.user!.id));
    expect(collisionMembership.length).toBe(0);

    // Assert: invites.accepted_at remains null
    const [updatedInvite] = await db
      .select()
      .from(invites)
      .where(eq(invites.token, token));
    expect(updatedInvite.acceptedAt).toBeNull();
  });
});

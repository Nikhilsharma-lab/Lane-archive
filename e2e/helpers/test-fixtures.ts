/**
 * Shared test fixtures for D-arc Playwright specs (D1-D5).
 *
 * Productionizes the create-fresh-user-per-test pattern empirically
 * validated at D4 (Path B + C smoke) and D5 (State A + B + C smoke +
 * latent C1 middleware bug catch).
 *
 * Architectural rules:
 *   - Every test user MUST use the @e2e.lane.test domain so global-teardown
 *     can sweep them at session end (defense-in-depth against flaky cleanup).
 *   - Every test creates fresh users via supabase.auth.admin.createUser.
 *     We do NOT promote test-seed.sql FK-stub fixtures (D2 PART 0 finding:
 *     those rows are not real GoTrue users; auth.admin can't see them).
 *   - cleanupTestUser is the per-test cleanup primitive. Call it in
 *     test.afterEach for any user created via createTestUser.
 *
 * Working Rule 9 (sharpened at D5 close) codifies this pattern as the
 * preferred default for smoke verification. This file is its durable home.
 */

import { createClient as createSupabaseAdminClient } from "@supabase/supabase-js";
import { db } from "@/db";
import {
  profiles,
  organizations,
  workspaceMembers,
  invites,
} from "@/db/schema";
import { eq } from "drizzle-orm";
import { randomBytes } from "crypto";

const TEST_EMAIL_DOMAIN = "@e2e.lane.test";

// ─── Admin client ─────────────────────────────────────────────────────

/**
 * Factory for the Supabase admin (service-role) client. Fail-loud if
 * SUPABASE_SERVICE_ROLE_KEY is missing — tests can't function without it,
 * and silent fallback would mask configuration drift.
 */
export function createSupabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error(
      "test-fixtures: NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY missing. " +
        "Local: check .env.local. CI: check the e2e job env block in ci.yml " +
        "and the GitHub Secrets that back it.",
    );
  }
  return createSupabaseAdminClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

// ─── Random helpers ───────────────────────────────────────────────────

function randomSuffix(): string {
  return randomBytes(4).toString("hex");
}

// ─── User creation ────────────────────────────────────────────────────

export interface TestUser {
  user: {
    id: string;
    email: string;
  };
  password: string;
}

/**
 * Creates a fresh real GoTrue user via admin.createUser. Email defaults
 * to e2e-{randomSuffix}@e2e.lane.test (caller can override). Password is
 * random 32-hex-char unless overridden. Returns the user + password so
 * the caller can drive Playwright sign-in.
 */
export async function createTestUser(opts: {
  email?: string;
  password?: string;
  fullName?: string;
  metadata?: Record<string, unknown>;
} = {}): Promise<TestUser> {
  const supabase = createSupabaseAdmin();
  const email = opts.email ?? `e2e-${randomSuffix()}${TEST_EMAIL_DOMAIN}`;
  const password = opts.password ?? randomBytes(16).toString("hex");
  const metadata = {
    full_name: opts.fullName ?? "Test User",
    ...(opts.metadata ?? {}),
  };

  const { data, error } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: metadata,
  });

  if (error || !data?.user) {
    throw new Error(
      `createTestUser failed: ${error?.message ?? "no user returned"}`,
    );
  }

  return {
    user: { id: data.user.id, email },
    password,
  };
}

// ─── Workspace bootstrap ──────────────────────────────────────────────

export interface TestWorkspace {
  orgId: string;
  ownerId: string;
}

/**
 * Bootstraps a workspace for an existing test user — creates organization,
 * profile, and workspace_members row in a single helper call. Use after
 * createTestUser when the test needs the user to be a workspace owner
 * (most settings tests). For tests that exercise the bootstrap-RPC
 * recovery path (D5 State C), skip this helper and let the action layer
 * run bootstrap via the signup flow.
 */
export async function createTestWorkspace(
  userId: string,
  opts: {
    orgName?: string;
    fullName?: string;
    email?: string;
    structuralRole?: "owner" | "admin" | "member" | "guest";
    functionalRole?: "pm" | "designer" | "developer" | "lead" | "admin";
    /**
     * Auth Arc Group A (2026-05-08) contract: default `false` means
     * workspace_members.onboarded_at is set to NOW(), making the user
     * a fully-onboarded fixture. Most e2e tests assume this state for
     * access checks. Set `true` to leave onboarded_at NULL — only
     * useful for tests that explicitly verify the needs_completion
     * redirect (e.g., auth-bootstrap.spec.ts Test 2).
     *
     * Pre-Group-A this helper left onboarded_at NULL; Step 6's
     * `ensureBootstrapped` change made every layout-rendered route
     * intercept NULL → /onboarding redirect, breaking 6+ D-arc specs.
     * Default-true onboarded matches caller intent ("create a usable
     * workspace fixture") while preserving the explicit not-yet-
     * onboarded path via the opt-out.
     */
    skipOnboarded?: boolean;
  } = {},
): Promise<TestWorkspace> {
  const orgName = opts.orgName ?? `Test Org ${randomSuffix()}`;
  const slug = `${orgName.toLowerCase().replace(/\s+/g, "-")}-${randomSuffix()}`;
  const fullName = opts.fullName ?? "Test User";
  const email = opts.email ?? "";
  const structuralRole = opts.structuralRole ?? "owner";
  const functionalRole = opts.functionalRole ?? "lead";
  const skipOnboarded = opts.skipOnboarded ?? false;

  const [org] = await db
    .insert(organizations)
    .values({ name: orgName, slug, ownerUserId: userId, plan: "free" })
    .returning({ id: organizations.id });

  await db.insert(profiles).values({
    id: userId,
    orgId: org.id,
    fullName,
    email,
    role: functionalRole,
  });

  await db.insert(workspaceMembers).values({
    workspaceId: org.id,
    userId,
    role: structuralRole,
    ...(skipOnboarded ? {} : { onboardedAt: new Date() }),
  });

  return { orgId: org.id, ownerId: userId };
}

// ─── Multi-workspace helpers (Phase B.2) ──────────────────────────────

/**
 * Adds an existing test user to an additional workspace. Pair with
 * createTestWorkspace when a test needs the same user to belong to two
 * (or more) workspaces — e.g. multi-org switcher tests.
 *
 * The user must already have a profile row (createTestWorkspace creates
 * it for the first workspace). This helper does NOT touch the profile,
 * only inserts a workspace_members row.
 */
export async function addUserToWorkspace(opts: {
  userId: string;
  workspaceId: string;
  role?: "owner" | "admin" | "member" | "guest";
  skipOnboarded?: boolean;
}): Promise<void> {
  const role = opts.role ?? "admin";
  const skipOnboarded = opts.skipOnboarded ?? false;
  await db.insert(workspaceMembers).values({
    workspaceId: opts.workspaceId,
    userId: opts.userId,
    role,
    ...(skipOnboarded ? {} : { onboardedAt: new Date() }),
  });
}

/**
 * Creates a second standalone workspace owned by `ownerUserId` (which
 * may differ from any test user that will be added later via
 * addUserToWorkspace). Mirrors the org/workspace_members bootstrap that
 * createTestWorkspace does, minus the profile insert — that profile
 * already exists from the user's primary workspace.
 */
export async function createSecondTestWorkspace(opts: {
  ownerUserId: string;
  orgName?: string;
  structuralRole?: "owner" | "admin" | "member" | "guest";
}): Promise<{ orgId: string }> {
  const orgName = opts.orgName ?? `Test Org 2 ${randomSuffix()}`;
  const slug = `${orgName.toLowerCase().replace(/\s+/g, "-")}-${randomSuffix()}`;
  const structuralRole = opts.structuralRole ?? "admin";

  const [org] = await db
    .insert(organizations)
    .values({
      name: orgName,
      slug,
      ownerUserId: opts.ownerUserId,
      plan: "free",
    })
    .returning({ id: organizations.id });

  await db.insert(workspaceMembers).values({
    workspaceId: org.id,
    userId: opts.ownerUserId,
    role: structuralRole,
    onboardedAt: new Date(),
  });

  return { orgId: org.id };
}

// ─── Invite creation ──────────────────────────────────────────────────

export interface TestInvite {
  id: string;
  token: string;
  email: string;
}

/**
 * Inserts a pending invite row for D1's invite-flow tests + D4's
 * acceptance-flow tests.
 */
export async function createTestInvite(opts: {
  workspaceId: string;
  email: string;
  invitedById: string;
  role?: string;
  expiresInDays?: number;
}): Promise<TestInvite> {
  const token = randomBytes(16).toString("hex");
  const expiresAt = new Date(
    Date.now() + (opts.expiresInDays ?? 7) * 24 * 60 * 60 * 1000,
  );

  const [row] = await db
    .insert(invites)
    .values({
      orgId: opts.workspaceId,
      email: opts.email,
      token,
      role: opts.role ?? "designer",
      invitedBy: opts.invitedById,
      expiresAt,
    })
    .returning({ id: invites.id });

  return { id: row.id, token, email: opts.email };
}

// ─── Sign-in driver ───────────────────────────────────────────────────

import type { Page } from "@playwright/test";

/**
 * Drives Playwright through /login. Fills email + password, submits,
 * waits for redirect. Default expectedUrl is /dashboard (matches the
 * normal post-login flow). Pass a different expectedUrl for tests that
 * exercise post-login redirects (e.g., D5 State C bounces to /signup).
 */
export async function signIn(
  page: Page,
  email: string,
  password: string,
  expectedUrl: RegExp = /\/dashboard/,
): Promise<void> {
  await page.goto("/login");
  await page.fill('input#email', email);
  await page.fill('input#password', password);
  await page.click('button[type="submit"]');
  await page.waitForURL(expectedUrl, { timeout: 15000 });
}

// ─── Cleanup primitives ───────────────────────────────────────────────

/**
 * afterEach cleanup for a single test user. Deletes any invites this
 * user created, then the profile (CASCADE wipes workspace_members +
 * project_members), then the auth.users row via admin API (CASCADE wipes
 * organizations they own). Each step wrapped in try/catch so a single
 * cleanup failure doesn't cascade into the next.
 *
 * Idempotent: safe to call even if the user was partially deleted by a
 * mid-test failure.
 */
export async function cleanupTestUser(userId: string): Promise<void> {
  // Invites the user created (invitedBy reference)
  try {
    await db.delete(invites).where(eq(invites.invitedBy, userId));
  } catch (e) {
    console.warn("[cleanup] invites delete failed (non-fatal):", e);
  }

  // Find the org this user owns (if any) so we can clean it up after
  // the profile is gone
  let ownedOrgId: string | null = null;
  try {
    const [profile] = await db
      .select({ orgId: profiles.orgId })
      .from(profiles)
      .where(eq(profiles.id, userId));
    if (profile) ownedOrgId = profile.orgId;
  } catch (e) {
    console.warn("[cleanup] profile lookup failed (non-fatal):", e);
  }

  // Profile (CASCADE removes workspace_members + project_members)
  try {
    await db.delete(profiles).where(eq(profiles.id, userId));
  } catch (e) {
    console.warn("[cleanup] profile delete failed (non-fatal):", e);
  }

  // Owned organization (no CASCADE from profiles → organizations; explicit)
  if (ownedOrgId) {
    try {
      await db.delete(organizations).where(eq(organizations.id, ownedOrgId));
    } catch (e) {
      console.warn("[cleanup] organization delete failed (non-fatal):", e);
    }
  }

  // auth.users row
  try {
    const supabase = createSupabaseAdmin();
    await supabase.auth.admin.deleteUser(userId);
  } catch (e) {
    console.warn("[cleanup] auth.users delete failed (non-fatal):", e);
  }
}

/**
 * Cleanup an organization and its dependencies. Use when a test creates
 * additional workspaces beyond the per-user one (rare; D2 sole-owner
 * test variation might).
 */
export async function cleanupTestWorkspace(orgId: string): Promise<void> {
  try {
    await db.delete(invites).where(eq(invites.orgId, orgId));
  } catch (e) {
    console.warn("[cleanup] invites delete failed (non-fatal):", e);
  }
  try {
    await db.delete(organizations).where(eq(organizations.id, orgId));
  } catch (e) {
    console.warn("[cleanup] organization delete failed (non-fatal):", e);
  }
}

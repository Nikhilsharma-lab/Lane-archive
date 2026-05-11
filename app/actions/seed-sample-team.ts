"use server";

import { randomBytes, randomUUID } from "crypto";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { db } from "@/db";
import {
  profiles,
  projectMembers,
  requests,
  teams,
} from "@/db/schema";
import { and, eq } from "drizzle-orm";

type SeedRequest = {
  title: string;
  description: string;
  phase: "predesign" | "design" | "dev" | "track";
  predesignStage: "intake" | "context" | "shape" | "bet" | null;
  designStage: "sense" | "frame" | "diverge" | "converge" | "prove" | null;
  kanbanState: "todo" | "in_progress" | "in_review" | "qa" | "done" | null;
  assignToUser: boolean;
  fakeOwnerIndex: number | null;
};

const FAKE_MEMBERS = [
  { fullName: "Alex Rivera", emailPrefix: "alex-rivera" },
  { fullName: "Riya Patel", emailPrefix: "riya-patel" },
  { fullName: "Sam Torres", emailPrefix: "sam-torres" },
];

const SAMPLE_REQUESTS: SeedRequest[] = [
  {
    title: "Checkout drop-off on mobile",
    description:
      "40% of users abandon checkout on mobile between payment selection and confirmation. We need to understand why and fix it.",
    phase: "predesign",
    predesignStage: "shape",
    designStage: null,
    kanbanState: null,
    assignToUser: false,
    fakeOwnerIndex: 0,
  },
  {
    title: "Onboarding flow for first-time users",
    description:
      "First-time users take 4x longer than returning users to complete their first action. The current onboarding doesn't teach the mental model.",
    phase: "design",
    predesignStage: null,
    designStage: "diverge",
    kanbanState: null,
    assignToUser: true,
    fakeOwnerIndex: null,
  },
  {
    title: "Filter UI for search results",
    description:
      "Users report that finding specific items requires too many clicks. The current filter panel is buried and doesn't surface the most-used filters.",
    phase: "dev",
    predesignStage: null,
    designStage: null,
    kanbanState: "in_progress",
    assignToUser: true,
    fakeOwnerIndex: null,
  },
  {
    title: "Pricing page redesign",
    description:
      "The pricing page has a 12% conversion rate. Competitors average 18%. We redesigned it last quarter — measuring impact now.",
    phase: "track",
    predesignStage: null,
    designStage: null,
    kanbanState: null,
    assignToUser: false,
    fakeOwnerIndex: 2,
  },
];

/**
 * Find an existing auth.users entry by email via paginated listUsers.
 * Supabase Auth admin API exposes only page+perPage on listUsers; no
 * server-side email filter, so we scan client-side. Lane Dev's user
 * count is small enough that 1-2 pages cover it.
 */
async function findAuthUserByEmail(email: string): Promise<string | null> {
  const admin = createAdminClient();
  const PER_PAGE = 100;
  let page = 1;
  // Bounded loop: 50 pages = 5000 users, far above any real Lane Dev
  // population. Hard ceiling protects against infinite loops if the
  // API ever returns an unbounded count.
  for (let i = 0; i < 50; i++) {
    const { data, error } = await admin.auth.admin.listUsers({
      page,
      perPage: PER_PAGE,
    });
    if (error) {
      console.error("[seedSampleTeam] listUsers failed:", {
        page,
        error: error.message,
      });
      return null;
    }
    const found = data.users.find((u) => u.email === email);
    if (found) return found.id;
    if (data.users.length < PER_PAGE) return null;
    page++;
  }
  return null;
}

/**
 * Get-or-create a real auth.users entry for a sample fake teammate.
 *
 * Per Q-AUTH-4 LOCKED option (c) (Auth Arc spec §3 + §4.2): every
 * sample profile must have a real auth.users backing to satisfy
 * migration 0011's profiles.id → auth.users(id) FK invariant.
 *
 * Idempotency: if an auth.users entry with this email already exists
 * (from a prior partial-seed where the auth call succeeded but a
 * later DB insert failed), reuse it instead of hitting the unique-
 * email constraint.
 *
 * `email_confirm: true` skips Supabase's email verification step;
 * sample users never sign in, so we don't need real verification.
 * `user_metadata.is_sample = true` mirrors the profiles.is_sample
 * flag on the auth side for future filtering.
 */
async function ensureFakeAuthUser(
  email: string,
  fullName: string,
): Promise<string> {
  const existing = await findAuthUserByEmail(email);
  if (existing) return existing;

  const admin = createAdminClient();
  const password = randomBytes(24).toString("hex");
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: {
      is_sample: true,
      full_name: fullName,
    },
  });
  if (error || !data.user) {
    console.error("[seedSampleTeam] admin.createUser failed:", {
      email,
      error: error?.message ?? "unknown",
      timestamp: new Date().toISOString(),
    });
    throw new Error(
      `Failed to create sample auth user for ${fullName}: ${
        error?.message ?? "unknown error"
      }`,
    );
  }
  return data.user.id;
}

/**
 * Create a sample "Consumer app" team with 3 fake teammates and 4
 * Requests distributed across the 4 phases. Ownership mix: 2
 * assigned to the current user (so My requests has content), 2
 * assigned to fake teammates (so the team feels populated).
 *
 * Per Q-AUTH-4 (Auth Arc spec §4.2): each fake teammate is backed
 * by a real auth.users entry created via admin.createUser. This
 * preserves the profiles.id → auth.users(id) FK from migration 0011
 * (the F1 root cause: prior versions used randomUUID() for the
 * profile id, which had no auth.users backing, causing FK violation
 * on the next dashboard hit).
 *
 * Idempotency:
 *   - Team-level: if a sample team already exists for this org
 *     (workspace), return its id without re-seeding. Use
 *     clearSampleTeam() (which calls public.cleanup_sample_profiles
 *     RPC at migration 0020) to remove + re-seed.
 *   - User-level: ensureFakeAuthUser checks listUsers for an
 *     existing email match before createUser.
 *   - Profile-level: insert uses ON CONFLICT (id) DO NOTHING so a
 *     partial prior seed where auth.users got created but profile
 *     insert failed can recover.
 *
 * Note: we do NOT insert into `request_stages` — its `stage` column
 * uses the legacy stageEnum (intake/context/shape/bet/explore/
 * validate/handoff/build/impact) which doesn't cover the new
 * design-stage and kanban values. Sample Requests render from the
 * phase/designStage/kanbanState columns on `requests` directly.
 */
export async function seedSampleTeam() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const [profile] = await db
    .select()
    .from(profiles)
    .where(eq(profiles.id, user.id));
  if (!profile) throw new Error("No profile");

  const orgId = profile.orgId;

  // Team-level idempotency: if a sample team already exists for this
  // org, return its id without re-seeding. The clear-sample-team
  // action is the documented path to remove + re-seed.
  const [existingSampleTeam] = await db
    .select()
    .from(teams)
    .where(and(eq(teams.orgId, orgId), eq(teams.isSample, true)));

  if (existingSampleTeam) {
    return { teamId: existingSampleTeam.id, alreadySeeded: true as const };
  }

  // 1. Create the sample team
  const [sampleTeam] = await db
    .insert(teams)
    .values({
      orgId,
      name: "Consumer app",
      slug: `consumer-app-sample-${randomUUID().slice(0, 8)}`,
      description: "A sample team to explore Lane. Clear it anytime.",
      createdBy: user.id,
      isSample: true,
    })
    .returning();

  // 2. Create 3 fake profiles, each backed by a real auth.users entry
  // (Q-AUTH-4 option (c) impl). FK invariant from migration 0011
  // (profiles.id → auth.users(id)) preserved per Group A.
  const fakeProfileIds: string[] = [];
  for (const member of FAKE_MEMBERS) {
    const email = `${member.emailPrefix}-${randomUUID().slice(
      0,
      8,
    )}@lane-sample.invalid`;
    const userId = await ensureFakeAuthUser(email, member.fullName);

    // ON CONFLICT (id) DO NOTHING: idempotent on profile insert in
    // case a prior partial-seed left an auth.users entry without a
    // matching profile row.
    await db
      .insert(profiles)
      .values({
        id: userId,
        email,
        fullName: member.fullName,
        orgId,
        role: "designer",
        isSample: true,
      })
      .onConflictDoNothing({ target: profiles.id });
    fakeProfileIds.push(userId);
  }

  // 3. Team memberships: current user is lead, fake members are designers
  await db.insert(projectMembers).values({
    teamId: sampleTeam.id,
    userId: user.id,
    teamRole: "lead",
  });

  for (const fakeId of fakeProfileIds) {
    await db.insert(projectMembers).values({
      teamId: sampleTeam.id,
      userId: fakeId,
      teamRole: "designer",
    });
  }

  // 4. Create 4 sample requests across the 4 phases
  for (const req of SAMPLE_REQUESTS) {
    const designerOwnerId = req.assignToUser
      ? user.id
      : req.fakeOwnerIndex !== null
        ? fakeProfileIds[req.fakeOwnerIndex]
        : null;

    await db.insert(requests).values({
      orgId,
      requesterId: user.id,
      projectId: sampleTeam.id,
      title: req.title,
      description: req.description,
      phase: req.phase,
      predesignStage: req.predesignStage,
      designStage: req.designStage,
      kanbanState: req.kanbanState,
      designerOwnerId,
      status: "triaged",
      stage: "intake",
    });
  }

  return { teamId: sampleTeam.id, alreadySeeded: false as const };
}

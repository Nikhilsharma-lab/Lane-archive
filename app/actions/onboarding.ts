"use server";

import { createClient } from "@/lib/supabase/server";
import { db } from "@/db";
import { profiles, workspaceMembers } from "@/db/schema";
import { eq, and } from "drizzle-orm";
import { resolveActiveOrgId } from "@/lib/active-org";
import { ensureDefaultProject } from "@/lib/ensure-default-project";

/**
 * Mark the current user's ACTIVE workspace membership as onboarded.
 *
 * Called on:
 *   - skip ("I'll explore on my own") on Screen 1
 *   - dismiss (×) on Screen 4's first-action card
 *   - completion of the final step
 *
 * Phase B.3: scopes to the cookie-resolved active workspace, NOT
 * profiles.org_id. A multi-org user onboarding their 2nd workspace has
 * the cookie pointed at the new org (createAnotherWorkspace flipped it);
 * marking profiles.org_id's membership would flag the wrong (already-
 * onboarded primary) workspace and leave the new one perpetually
 * un-onboarded.
 */
export async function finishOnboarding() {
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

  const activeOrgId = await resolveActiveOrgId({ userId: user.id, profile, db });
  if (!activeOrgId) throw new Error("No active workspace");

  await db
    .update(workspaceMembers)
    .set({ onboardedAt: new Date() })
    .where(
      and(
        eq(workspaceMembers.workspaceId, activeOrgId),
        eq(workspaceMembers.userId, user.id)
      )
    );

  // Guarantee the workspace is never a dead-end: both creation paths (first
  // signup and the switcher's create-another-workspace) funnel through here,
  // so ensuring a starter project at completion covers both. Idempotent — a
  // no-op if the optional onboarding sample team already seeded one. Uses the
  // system db (RLS-bypass), consistent with this action's other writes.
  //
  // onboardedAt is already committed above, so a seeding failure must NOT fail
  // onboarding completion (it would surface an error to the user even though
  // they're onboarded, and a retry wouldn't re-run cleanly). Degrade
  // gracefully: log and continue — the starter project is idempotent and
  // re-attemptable, and the user can always create one from Settings.
  try {
    await ensureDefaultProject(db, { orgId: activeOrgId, userId: user.id });
  } catch (err) {
    console.error("[finishOnboarding] ensureDefaultProject failed (non-fatal):", {
      orgId: activeOrgId,
      userId: user.id,
      error: err instanceof Error ? err.message : String(err),
      timestamp: new Date().toISOString(),
    });
  }
}

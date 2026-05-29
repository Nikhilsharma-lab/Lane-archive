"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { organizations } from "@/db/schema";
import { withAuthContext, isAuthContextError } from "@/lib/auth-context";
import { createAdditionalWorkspace } from "@/lib/bootstrap-access";
import { setActiveOrg } from "@/app/actions/active-org";

// Phase B.3 — create-another-workspace action.
//
// Spec: 2026-05-27-org-roles-architecture-design.md (Multi-org model, line 203)
// Plan: 2026-05-28-phase-b-multi-org.md (Task 3.1)
//
// Calls the create_additional_workspace RPC (migration 0027), NOT
// bootstrap_organization_membership. The bootstrap RPC has a single-org
// idempotency guard (migration 0011 lines 99-111) that early-returns the
// caller's EXISTING primary org for any user who already has a profile —
// it cannot mint a second workspace. create_additional_workspace always
// creates a new org, makes the caller Admin + Billing Contact, and leaves
// profiles.org_id untouched (the legacy primary pointer; Phase B.1
// resolveActiveOrgId priority 4).
//
// Flow:
//   1. Pre-flight slug uniqueness probe (read-only; user-friendly error
//      when the derived slug already exists — the RPC would otherwise hit
//      the org-slug unique constraint and surface a generic Postgres error)
//   2. create_additional_workspace RPC — creates org + workspace_members
//      (admin + is_billing_contact) + audit_log in one SECURITY DEFINER call
//   3. setActiveOrg({workspaceId: newOrgId}) — flips the cookie + the
//      lastActiveWorkspaceId column so the post-redirect onboarding page
//      renders against the NEW workspace, not the user's prior primary org.
//      The setActiveOrg action validates membership via the user-scoped db;
//      the membership row was just created by step 2 so the check passes.
//   4. revalidatePath('/dashboard', 'layout') — caches that depend on the
//      active org (including the dashboard layout's shell-data fetch) invalidate
//   5. redirect('/onboarding?recovery=needs_completion') — Phase A's
//      ensureBootstrapped handles this branch; the onboarding page +
//      finishOnboarding were made cookie-aware in this sub-phase (they
//      resolve the active org from the cookie instead of reading
//      profiles.org_id) so the wizard scopes to the new workspace.

export type CreateAnotherWorkspaceInput = {
  workspaceName: string;
};

export type CreateAnotherWorkspaceResult =
  | { success: true; workspaceId: string }
  | { error: string };

const MIN_NAME_LENGTH = 2;
const MAX_NAME_LENGTH = 50;
const SLUG_RANDOM_LENGTH = 4;

function deriveSlug(name: string): string {
  // Match signup()'s slug derivation pattern (lowercase + dash-collapse +
  // 4-char random suffix). Inlined rather than extracted because Lane
  // has no slugify helper and the pattern is short.
  const base = name
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/^-|-$/g, "");
  const suffix = Math.random().toString(36).slice(2, 2 + SLUG_RANDOM_LENGTH);
  return base.length > 0 ? `${base}-${suffix}` : `workspace-${suffix}`;
}

export async function createAnotherWorkspace(
  input: CreateAnotherWorkspaceInput,
): Promise<CreateAnotherWorkspaceResult> {
  const trimmed = input.workspaceName?.trim() ?? "";

  if (trimmed.length < MIN_NAME_LENGTH) {
    return { error: "Workspace name must be at least 2 characters." };
  }
  if (trimmed.length > MAX_NAME_LENGTH) {
    return { error: "Workspace name must be 50 characters or fewer." };
  }

  const slug = deriveSlug(trimmed);

  const result = await withAuthContext(async ({ user, db: userDb }) => {
    // Pre-flight slug-uniqueness probe via the user-scoped db. The
    // random suffix makes practical collisions vanishingly small;
    // the probe is here mainly so a user who somehow picks a colliding
    // name sees "Try a different name" instead of a generic 500 from
    // the org-slug unique constraint inside the bootstrap RPC.
    const existing = await userDb
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, slug))
      .limit(1);
    if (existing.length > 0) {
      return {
        error: "A workspace with that name already exists. Try a different name.",
      };
    }

    let newOrgId: string;
    try {
      const created = await createAdditionalWorkspace({
        userId: user.id,
        orgName: trimmed,
        slug,
      });
      if (!created?.orgId) {
        throw new Error("create_additional_workspace returned no orgId");
      }
      newOrgId = created.orgId;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[createAnotherWorkspace] create_additional_workspace failed:", {
        actor_user_id: user.id,
        workspace_name: trimmed,
        slug,
        error: msg,
        timestamp: new Date().toISOString(),
      });
      return {
        error: "Something went wrong creating your workspace. Please try again.",
      };
    }

    return { success: true as const, workspaceId: newOrgId };
  });

  if (isAuthContextError(result)) {
    return { error: result.error };
  }
  if ("error" in result) {
    return result;
  }

  // Step 3-5 happen OUTSIDE withAuthContext because (a) setActiveOrg
  // opens its own withAuthContext and (b) redirect() throws NEXT_REDIRECT
  // which we don't want to fire inside an in-progress transaction.
  const flip = await setActiveOrg({ workspaceId: result.workspaceId });
  if ("error" in flip) {
    // setActiveOrg failure post-create is salvageable: the org exists
    // and the caller is a member; resolveActiveOrgId's priority-3
    // fallback (earliest workspace_members row) covers them on next
    // request. Surface the error so the UI can show "created but
    // couldn't switch; refresh to use it" rather than redirecting to
    // an out-of-context onboarding page.
    console.error("[createAnotherWorkspace] setActiveOrg post-create failed:", {
      workspace_id: result.workspaceId,
      error: flip.error,
      timestamp: new Date().toISOString(),
    });
    return { error: flip.error };
  }

  revalidatePath("/dashboard", "layout");
  redirect("/onboarding?recovery=needs_completion");
}

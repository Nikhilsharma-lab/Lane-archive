import type { User } from "@supabase/supabase-js";
import { eq } from "drizzle-orm";
import { profiles, type Profile } from "@/db/schema";
import type { UserDb } from "@/db/user";
import { withUserDb } from "@/db/user";
import { createClient } from "@/lib/supabase/server";
import { resolveActiveOrgId } from "@/lib/active-org";
import { getUserOrgs } from "@/lib/queries/user-orgs";
import type { WorkspaceRole } from "@/db/schema";

// Phase B.1 semantic shift (spec: 2026-05-27-org-roles-architecture-design.md):
// `profile.orgId` is no longer sourced directly from the `profiles.org_id`
// column. It's now resolved by `resolveActiveOrgId()` which honours the
// `lane_active_workspace` cookie first, then falls back to
// `profiles.last_active_workspace_id` (migration 0026), then the earliest
// workspace_members row, then the legacy `profiles.org_id`. The field
// name stays stable so the ~50 downstream consumers continue to work
// unchanged — only the source-of-truth shifts.
//
// `profile.availableWorkspaces` is a stub array in B.1. Task 2.1 wires
// the real userOrgs query that powers the workspace switcher UI.

export interface AuthContextError {
  error: string;
  status: number;
}

export interface AvailableWorkspace {
  id: string;
  name: string;
  slug: string;
  role: WorkspaceRole;
  // Phase B.2 — full shape per plan Task 2.1. The switcher UI itself
  // (components/shell/workspace-switcher.tsx) doesn't render these two
  // fields; they're in the type contract for downstream B-arc consumers:
  //   - B.3 "+ Create another workspace" gates the create-action on
  //     isBillingContact (or admin role) to surface only to users who
  //     can actually administer the resulting workspace
  //   - B.5 notification feed can group/order by joinedAt to highlight
  //     fresh memberships
  isBillingContact: boolean;
  // `Date | null` matches workspace_members.createdAt's Drizzle type
  // (the column has DEFAULT now() in production so null is in practice
  // unreachable, but the schema column allows null and the typing
  // honours that). Consumers that order/filter by joinedAt should
  // handle the null case explicitly.
  joinedAt: Date | null;
}

export interface AuthContextProfile extends Profile {
  // Phase B.1: orgId stays typed as `string` (the pre-B.1 contract)
  // because withAuthContext returns AuthContextError when the
  // resolution chain bottoms out at null — fn() never runs against a
  // null orgId. Preserving the non-null type means the ~50 downstream
  // consumers stay source-compatible with no narrowing churn.
  availableWorkspaces: AvailableWorkspace[];
}

export interface AuthContext {
  user: User;
  profile: AuthContextProfile;
  db: UserDb;
}

export async function withAuthContext<T>(
  fn: (ctx: AuthContext) => Promise<T>,
): Promise<T | AuthContextError> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "Unauthorized", status: 401 };
  }

  return withUserDb(user.id, async (db) => {
    const [profileRow] = await db.select().from(profiles).where(eq(profiles.id, user.id));
    if (!profileRow) {
      return { error: "Profile not found", status: 404 };
    }

    const activeOrgId = await resolveActiveOrgId({
      userId: user.id,
      profile: {
        orgId: profileRow.orgId,
        lastActiveWorkspaceId: profileRow.lastActiveWorkspaceId,
      },
      db,
    });

    if (!activeOrgId) {
      // Mirror the existing missing-org failure shape (404 Profile not
      // found is the closest pre-Phase-B analog; "Workspace not
      // found" is the post-Phase-B-correct semantic).
      return { error: "Workspace not found", status: 404 };
    }

    // Phase B.2 — populated from workspace_members ⨝ organizations.
    // Source: lib/queries/user-orgs.ts. Empty array means the user
    // belongs to no workspace (orphaned state; resolveActiveOrgId
    // would have returned null above, so we never reach here in that
    // case, but the type still allows []).
    const availableWorkspaces: AvailableWorkspace[] = await getUserOrgs(
      user.id,
      db,
    );

    const profile: AuthContextProfile = {
      ...profileRow,
      orgId: activeOrgId,
      availableWorkspaces,
    };

    return fn({ user, profile, db });
  });
}

export function isAuthContextError(value: unknown): value is AuthContextError {
  return (
    typeof value === "object" &&
    value !== null &&
    "error" in value &&
    "status" in value
  );
}

import type { User } from "@supabase/supabase-js";
import { eq } from "drizzle-orm";
import { profiles, type Profile } from "@/db/schema";
import type { UserDb } from "@/db/user";
import { withUserDb } from "@/db/user";
import { createClient } from "@/lib/supabase/server";
import { resolveActiveOrgId } from "@/lib/active-org";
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

    // TODO(B.2): wire real userOrgs query so the switcher has
    // something to render. B.1 ships the stub so the type contract
    // is locked early + downstream B.2 work is a pure-query swap.
    const availableWorkspaces: AvailableWorkspace[] = [];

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

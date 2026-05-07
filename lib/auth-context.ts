import type { User } from "@supabase/supabase-js";
import { eq, sql } from "drizzle-orm";
import { profiles, type Profile } from "@/db/schema";
import type { UserDb } from "@/db/user";
import { withUserDb } from "@/db/user";
import { createClient } from "@/lib/supabase/server";
import { tier3log } from "@/lib/debug-tier3";

export interface AuthContextError {
  error: string;
  status: number;
}

export interface AuthContext {
  user: User;
  profile: Profile;
  db: UserDb;
}

export async function withAuthContext<T>(
  fn: (ctx: AuthContext) => Promise<T>,
): Promise<T | AuthContextError> {
  tier3log("withAuthContext:entry", {});
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  tier3log("withAuthContext:get-user", {
    has_user: !!user,
    user_id: user?.id ?? null,
  });

  if (!user) {
    return { error: "Unauthorized", status: 401 };
  }

  return withUserDb(user.id, async (db) => {
    // Runtime-state probe: ground-truth what PR #94's role swap +
    // GUC set are doing inside this exact transaction. Captures
    // current_user (role identity), app.current_user_id GUC value,
    // and resolved helper outputs. Critical for Tier 3 diagnostic.
    try {
      const probeRows = await db.execute(sql`
        SELECT
          current_user::text as runtime_role,
          current_setting('app.current_user_id', true) as guc_user_id,
          public.current_app_user_id()::text as resolved_user_id,
          public.current_app_org_id()::text as resolved_org_id
      `);
      tier3log("withAuthContext:runtime-state", {
        probe: (probeRows as unknown as Array<Record<string, unknown>>)[0] ?? null,
      });
    } catch (probeErr) {
      tier3log("withAuthContext:runtime-state-probe-failed", {
        error: probeErr instanceof Error ? probeErr.message : String(probeErr),
      });
    }

    const [profile] = await db.select().from(profiles).where(eq(profiles.id, user.id));
    tier3log("withAuthContext:profile-fetch", {
      found: !!profile,
      profile_id: profile?.id ?? null,
      profile_role: profile?.role ?? null,
      profile_org_id: profile?.orgId ?? null,
      profile_left_at: profile?.leftAt ?? null,
    });

    if (!profile) {
      return { error: "Profile not found", status: 404 };
    }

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

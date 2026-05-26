"use server";

import { revalidatePath } from "next/cache";
import { eq, and } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { withUserDb } from "@/db/user";
import {
  userFunctionalTags,
  profiles,
  VALID_FUNCTIONAL_TAGS,
  type FunctionalTag,
} from "@/db/schema";

async function getAuthedUserId(): Promise<string | null> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    return user?.id ?? null;
  } catch {
    return null;
  }
}

export async function setFunctionalTags(tags: FunctionalTag[]) {
  if (!Array.isArray(tags) || tags.length === 0) {
    return { error: "Pick at least one role tag." };
  }
  for (const tag of tags) {
    if (!VALID_FUNCTIONAL_TAGS.includes(tag)) {
      return { error: `Invalid tag: ${tag}` };
    }
  }

  const userId = await getAuthedUserId();
  if (!userId) return { error: "Not authenticated" };

  return withUserDb(userId, async (db) => {
    const [profile] = await db.select().from(profiles).where(eq(profiles.id, userId));
    if (!profile?.orgId) return { error: "No workspace" };

    // Clear existing tags for this user+workspace
    await db
      .delete(userFunctionalTags)
      .where(
        and(
          eq(userFunctionalTags.userId, userId),
          eq(userFunctionalTags.workspaceId, profile.orgId),
        ),
      );

    // Insert the new set
    await db.insert(userFunctionalTags).values(
      tags.map((tag) => ({
        userId,
        workspaceId: profile.orgId!,
        tag,
      })),
    );

    // Settings route group is `(settings)`, not `(dashboard)/settings` —
    // the route URL is `/settings/profile`. Same revalidatePath silent-no-op
    // bug class as D1 (see WORKING-RULES "Route-group revalidatePath verification").
    revalidatePath("/settings/profile");
    revalidatePath("/onboarding");
    return { success: true };
  });
}

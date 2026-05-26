import "server-only";

import { eq, and } from "drizzle-orm";
import { db } from "@/db";
import { userFunctionalTags, type FunctionalTag } from "@/db/schema";

export async function getUserTags(
  userId: string,
  workspaceId: string,
): Promise<FunctionalTag[]> {
  const rows = await db
    .select({ tag: userFunctionalTags.tag })
    .from(userFunctionalTags)
    .where(
      and(
        eq(userFunctionalTags.userId, userId),
        eq(userFunctionalTags.workspaceId, workspaceId),
      ),
    );
  return rows.map((r) => r.tag as FunctionalTag);
}

export async function hasTag(
  userId: string,
  workspaceId: string,
  tag: FunctionalTag,
): Promise<boolean> {
  const tags = await getUserTags(userId, workspaceId);
  return tags.includes(tag);
}

export async function hasAnyTag(
  userId: string,
  workspaceId: string,
  tags: FunctionalTag[],
): Promise<boolean> {
  const userTags = await getUserTags(userId, workspaceId);
  return tags.some((t) => userTags.includes(t));
}

// Server-only helpers for creating projects, shared by app/actions/projects.ts
// (the user-driven createProject) and app/actions/onboarding.ts (the auto
// starter-project on workspace creation). Lives in lib/ — NOT a "use server"
// module — so it can take a Drizzle `db` handle as an argument (server actions
// can only accept serializable args). Imports server-only db schema, so never
// import this from a client component.

import { eq } from "drizzle-orm";
import { projects, projectMembers } from "@/db/schema";
import type { UserDb } from "@/db/user";

/** Founder-chosen default name for the auto-created starter project. Renameable. */
export const DEFAULT_PROJECT_NAME = "New project";
const DEFAULT_PROJECT_COLOR = "#71717a";

export interface InsertProjectInput {
  orgId: string;
  userId: string;
  name: string;
  description?: string | null;
  color?: string;
  targetDate?: string | null;
}

/**
 * Inserts a project and adds the creator as its lead member — the single insert
 * path reused by createProject and ensureDefaultProject. Takes an explicit
 * `db` handle (works with withUserDb or the system db) and an explicit `orgId`
 * so callers that aren't acting against the user's primary org (new-workspace
 * bootstrap) target the right workspace.
 */
export async function insertProjectWithLead(db: UserDb, input: InsertProjectInput) {
  const [project] = await db
    .insert(projects)
    .values({
      orgId: input.orgId,
      name: input.name,
      description: input.description ?? null,
      color: input.color ?? DEFAULT_PROJECT_COLOR,
      targetDate: input.targetDate ?? null,
      leadId: input.userId,
      createdBy: input.userId,
    })
    .returning();

  // Add the creator as lead member. teamRole is the column every consumer reads
  // (nav, order, onboarding persona); the text `role` has no readers. Set
  // teamRole: "lead" to match the sample-seed pattern — without it the column
  // would default to "designer" and mis-record the creator. (Also fixes the
  // same latent gap in createProject, which now routes through this helper.)
  await db.insert(projectMembers).values({
    teamId: project.id,
    userId: input.userId,
    role: "lead",
    teamRole: "lead",
  });

  return project;
}

/**
 * Idempotently guarantees a workspace has at least one project, so the
 * New-request form always has a selectable option (no "Project is required"
 * dead-end on a brand-new workspace). No-op if the org already has any project
 * (e.g. the optional onboarding sample team already seeded one). Returns whether
 * a project was created.
 */
export async function ensureDefaultProject(
  db: UserDb,
  opts: { orgId: string; userId: string; name?: string },
): Promise<{ created: boolean }> {
  const [existing] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.orgId, opts.orgId))
    .limit(1);
  if (existing) return { created: false };

  await insertProjectWithLead(db, {
    orgId: opts.orgId,
    userId: opts.userId,
    name: opts.name ?? DEFAULT_PROJECT_NAME,
  });
  return { created: true };
}

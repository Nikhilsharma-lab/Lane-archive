import { pgTable, uuid, text, timestamp, primaryKey, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { profiles, organizations } from "./users";

/**
 * Functional tags are orthogonal to `profiles.role` (defined in users.ts).
 *
 * - `profiles.role` is a single-valued legacy enum (pm | designer | developer | lead | admin)
 *   used by 62 pre-existing call sites for permission gating and AI prompts.
 * - `user_functional_tags.tag` is multi-valued (a user can hold both `pm` and
 *   `designer` simultaneously) and drives GTM v1 feature routing (who sees
 *   the intake form, who can assign, who marks impact).
 *
 * The two systems coexist permanently per the GTM v1 spec
 * (DOCS BIG/docs/superpowers/specs/2026-05-26-gtm-pm-intake-launch-design.md).
 *
 * Phase A (org/roles spec at DOCS BIG/docs/superpowers/specs/2026-05-27-org-roles-architecture-design.md)
 * collapsed the original 5-value set down to 3 universal job functions:
 *   `design_head` → `pm`
 *   `lead_designer` → `designer`
 * Migration 0025 narrowed the CHECK constraint accordingly. Project-level roles
 * (e.g., who leads a specific project) belong in Phase B `project_members`, not
 * as global functional tags.
 */
export const userFunctionalTags = pgTable(
  "user_functional_tags",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    tag: text("tag").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.userId, table.workspaceId, table.tag] }),
    tagCheck: check(
      "user_functional_tags_tag_check",
      sql`${table.tag} IN ('pm', 'designer', 'developer')`,
    ),
  }),
);

export type UserFunctionalTag = typeof userFunctionalTags.$inferSelect;
export type NewUserFunctionalTag = typeof userFunctionalTags.$inferInsert;
export type FunctionalTag = "pm" | "designer" | "developer";

export const VALID_FUNCTIONAL_TAGS: FunctionalTag[] = [
  "pm",
  "designer",
  "developer",
];

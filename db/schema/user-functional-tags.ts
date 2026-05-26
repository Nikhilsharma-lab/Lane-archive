import { pgTable, uuid, text, timestamp, primaryKey, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { profiles, organizations } from "./users";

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
      sql`${table.tag} IN ('pm', 'design_head', 'lead_designer', 'designer', 'developer')`,
    ),
  }),
);

export type UserFunctionalTag = typeof userFunctionalTags.$inferSelect;
export type NewUserFunctionalTag = typeof userFunctionalTags.$inferInsert;
export type FunctionalTag = "pm" | "design_head" | "lead_designer" | "designer" | "developer";

export const VALID_FUNCTIONAL_TAGS: FunctionalTag[] = [
  "pm",
  "design_head",
  "lead_designer",
  "designer",
  "developer",
];

import { pgTable, uuid, text, timestamp, check, index } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { profiles, organizations } from "./users";

export const gateOverrideRequests = pgTable(
  "gate_override_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    requesterUserId: uuid("requester_user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    originalTitle: text("original_title").notNull(),
    originalDescription: text("original_description").notNull(),
    aiExtractedProblem: text("ai_extracted_problem"),
    aiClassification: text("ai_classification").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: uuid("resolved_by").references(() => profiles.id),
    resolution: text("resolution"),
  },
  (table) => ({
    workspaceIdx: index("gate_override_requests_workspace_idx").on(table.workspaceId),
    resolutionCheck: check(
      "gate_override_requests_resolution_check",
      sql`${table.resolution} IS NULL OR ${table.resolution} IN ('approved', 'denied', 'withdrawn')`,
    ),
  }),
);

export type GateOverrideRequest = typeof gateOverrideRequests.$inferSelect;
export type NewGateOverrideRequest = typeof gateOverrideRequests.$inferInsert;

import {
  pgTable,
  uuid,
  text,
  timestamp,
  boolean,
  pgEnum,
  index,
} from "drizzle-orm/pg-core";
import { profiles } from "./users";
import { requests } from "./requests";

// Linear-style notification types
export const notificationTypeEnum = pgEnum("notification_type", [
  "assigned",
  "unassigned",
  "comment",
  "mention",
  "stage_change",
  "signoff_requested",
  "signoff_submitted",
  "request_approved",
  "request_rejected",
  "figma_update",
  "idea_vote",
  "idea_approved",
  "nudge",
  "project_update",
  "weekly_digest",
  // GTM v1 additions
  "request_assigned",
  "go_live_approaching",
  "impact_due_approaching",
  "impact_overdue",
  "override_requested",
  "override_resolved",
]);

export const notifications = pgTable("notifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),

  // Who receives this notification
  recipientId: uuid("recipient_id")
    .notNull()
    .references(() => profiles.id, { onDelete: "cascade" }),

  // Who triggered this notification (null for system/AI)
  actorId: uuid("actor_id").references(() => profiles.id, {
    onDelete: "set null",
  }),

  type: notificationTypeEnum("type").notNull(),

  // The request this is about (optional — idea votes won't have one)
  requestId: uuid("request_id").references(() => requests.id, {
    onDelete: "cascade",
  }),

  // Human-readable content
  title: text("title").notNull(),           // e.g. "Alex commented on LANE-42"
  body: text("body"),                        // Preview text (comment snippet, etc.)
  url: text("url").notNull(),               // Where clicking takes you

  // Linear-style states
  readAt: timestamp("read_at", { withTimezone: true }),         // When marked as read
  archivedAt: timestamp("archived_at", { withTimezone: true }), // When marked as done / archived
  snoozedUntil: timestamp("snoozed_until", { withTimezone: true }), // Snooze until this time

  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
}, (table) => ({
  recipientIdIdx: index("notifications_recipient_id_idx").on(table.recipientId),
}));

export type Notification = typeof notifications.$inferSelect;
export type NewNotification = typeof notifications.$inferInsert;

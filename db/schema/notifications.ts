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
  "assigned",           // You were assigned to a request
  "unassigned",         // You were removed from a request
  "comment",            // Someone commented on a request you're subscribed to
  "mention",            // Someone @mentioned you
  "stage_change",       // Request moved to a new stage/phase
  "signoff_requested",  // Your sign-off is needed (prove gate)
  "signoff_submitted",  // Someone submitted a sign-off on your request
  "request_approved",   // All sign-offs received, moving to dev
  "request_rejected",   // Sign-off rejected, sent back
  "figma_update",       // Figma file updated (especially post-handoff)
  "idea_vote",          // Someone voted on your idea
  "idea_approved",      // Your idea was approved and became a request
  "nudge",              // AI nudge (private to designer)
  "project_update",     // Project you're a member of has updates
  "weekly_digest",      // Weekly AI digest landed (Fridays)
  // GTM v1 — simplified lifecycle notifications. `request_assigned` is the
  // GTM-era event fired by app/actions/lifecycle.ts:assignRequest (Phase 7).
  // The pre-existing `assigned` is kept for older v2 design-stage assignment
  // paths that remain dormant per DORMANT.md.
  "request_assigned",       // Design Head assigned this request to you (GTM v1)
  "go_live_approaching",    // Request's go_live_date is 1 or 3 days away
  "impact_due_approaching", // Request's impact_due_date is 1 or 3 days away
  "impact_overdue",         // Request's impact_due_date has passed without impactActual set
  "override_requested",     // A PM requested admin override of the AI intake gate
  "override_resolved",      // Your override request was approved or denied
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

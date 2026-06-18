// Public changelog — the single source of truth for what's planned and shipped.
//
// Write the entry here once. The /changelog page and the marketing site
// (uselane.app) both render it, and you copy the same bullets into the weekly
// X post. Newest entry FIRST.
//
// Weekly ritual:
//   Monday  — add the current week with status: "planned" (the roadmap).
//   Friday  — flip that week's status to "shipped" and past-tense the bullets.
// The marketing site shows "planned" weeks under "Building now" and "shipped"
// weeks under "What's new", so one status flip moves a week from roadmap to
// changelog. No retyping.
//
// Keep it human: a PM or designer reading this should understand what changed
// without knowing anything about the codebase. No issue numbers, no "canon",
// no internal jargon.

export type ChangelogStatus = "planned" | "shipped";

export type ChangelogEntry = {
  /** e.g. "Week of May 30, 2026" */
  week: string;
  /**
   * "planned" = on the roadmap for this week, not shipped yet.
   * "shipped" = done and live.
   * Optional for backward-compat: a missing status is treated as "shipped".
   */
  status?: ChangelogStatus;
  /** Plain-English, user-facing bullets. 2–4 per week is plenty. */
  items: string[];
};

export const changelog: ChangelogEntry[] = [
  {
    week: "Week of May 30, 2026",
    status: "shipped",
    items: [
      "You can now start a new request right from a team's Active requests page — when the queue is empty, there's a clear button to add the first one, so you never have to hunt for where work begins.",
      "Submitting a request is more forgiving: if the AI quality check is briefly unavailable, you'll see a clear message and can simply try again, instead of hitting a dead end.",
      "Workspace owners can once again revoke pending invites — a permission check was wrongly blocking them.",
      "We started sharing what we ship, every week, right here. This is the first entry.",
    ],
  },
];

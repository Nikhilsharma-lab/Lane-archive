// Public changelog — the single source of truth for what shipped.
//
// Write the entry here once. The /changelog page renders it, and you copy the
// same bullets into the weekly X post. Newest entry FIRST.
//
// Keep it human: a PM or designer reading this should understand what changed
// without knowing anything about the codebase. No issue numbers, no "canon",
// no internal jargon.

export type ChangelogEntry = {
  /** e.g. "Week of May 30, 2026" */
  week: string;
  /** Plain-English, user-facing bullets. 2–4 per week is plenty. */
  items: string[];
};

export const changelog: ChangelogEntry[] = [
  {
    week: "Week of May 30, 2026",
    items: [
      "Started shipping Lane in public — a weekly changelog you're reading right now.",
      "Fixed a bug where a team's Active requests and Commitments pages showed a “not found” error instead of the work in them.",
    ],
  },
];

/**
 * Tier 3 diagnostic instrumentation. Single-purpose debug logger
 * gated behind LANE_DEBUG_TIER3 env flag. Logs to console.error
 * (Playwright captures stderr) with [TIER3:<tag>] prefix matching
 * Lane's existing rich-payload console.error pattern (see members.ts,
 * ownership.ts, invites.ts, auth.ts).
 *
 * Default behavior (LANE_DEBUG_TIER3 unset): byte-identical no-op
 * for the tier3log/tier3errorPayload calls themselves.
 *
 * NOTE on wire-shape changes: this commit also adds .returning({ id: ... })
 * to mutation sites in app/actions/members.ts + app/actions/ownership.ts
 * for rows-affected capture. Semantically equivalent (Drizzle treats the
 * RETURNING clause as a side channel; the action's behavior is unchanged
 * post-mutation), but the SQL wire shape changes to include RETURNING id.
 *
 * Revert plan: `git revert` the instrumentation commit. Single-commit
 * scope keeps revert clean.
 */
export function tier3log(tag: string, payload: Record<string, unknown>): void {
  if (process.env.LANE_DEBUG_TIER3 !== "1") return;
  console.error(`[TIER3:${tag}]`, payload);
}

/**
 * Catch-block payload formatter. Captures class + message + code +
 * stack — distinguishes NEXT_REDIRECT vs PostgresError vs etc.
 * Stack truncated to 8 lines for log readability.
 */
export function tier3errorPayload(err: unknown): Record<string, unknown> {
  if (err instanceof Error) {
    return {
      class: err.constructor.name,
      message: err.message,
      code: (err as Error & { code?: string }).code,
      stack: err.stack?.split("\n").slice(0, 8).join("\n"),
    };
  }
  return { class: typeof err, value: String(err) };
}

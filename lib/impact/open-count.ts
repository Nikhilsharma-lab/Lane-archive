import { eq, and, isNull, inArray, sql, type SQL } from "drizzle-orm";
import { requests } from "@/db/schema";
import type { PgDatabase } from "drizzle-orm/pg-core";

/**
 * Count open requests per PM (requester).
 *
 * "Open" = in the PM's court (phase IN dev, track) AND not closed (closedAt IS NULL).
 * Predesign and design phase requests are the designer's responsibility, not the PM's.
 *
 * Usage:
 *   const counts = await getOpenRequestCountsByPM(db, orgId);
 *   // returns Map<userId, count>
 *
 *   const myCount = await getOpenRequestCountForPM(db, orgId, userId);
 *   // returns number
 */

const PM_COURT_PHASES = ["dev", "track"] as const;

/** Returns a Map of requesterId → open request count for all PMs in the org. */
export async function getOpenRequestCountsByPM(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: PgDatabase<any, any, any>,
  orgId: string,
): Promise<Map<string, number>> {
  const rows = await db
    .select({
      requesterId: requests.requesterId,
      count: sql<number>`count(*)::int`,
    })
    .from(requests)
    .where(
      and(
        eq(requests.orgId, orgId),
        inArray(requests.phase, [...PM_COURT_PHASES]),
        isNull(requests.closedAt),
      ),
    )
    .groupBy(requests.requesterId);

  return new Map(rows.map((r) => [r.requesterId, r.count]));
}

/** Returns the open request count for a single PM. */
export async function getOpenRequestCountForPM(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: PgDatabase<any, any, any>,
  orgId: string,
  pmUserId: string,
): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(requests)
    .where(
      and(
        eq(requests.orgId, orgId),
        eq(requests.requesterId, pmUserId),
        inArray(requests.phase, [...PM_COURT_PHASES]),
        isNull(requests.closedAt),
      ),
    );
  return row?.count ?? 0;
}

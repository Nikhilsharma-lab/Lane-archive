// app/api/cron/cleanup-invites/route.ts
// Nightly cleanup of stale expired invites per spec §12.3 / E2 line 1319:
// "DELETE FROM invites WHERE expires_at < now() - interval '30 days'."
//
// Hard DELETE is safe: no FKs target the invites table (verified via
// db/schema/ + db/migrations/ greps at PART 0). Idempotent — running twice
// against the same set is a no-op the second time because the WHERE clause
// re-filters the live state.
//
// Predicate uses a database-side `now() - interval '30 days'` SQL fragment
// (Postgres-native interval arithmetic) rather than a JS-computed Date so
// the cutoff is evaluated against the same clock as the row's expires_at,
// avoiding any cron-runner-vs-database clock skew. Q-E2-3 lock.
//
// Schedule: 0 3 * * * (daily 3am UTC) per Q-E2-2 lock — off-peak hour, no
// overlap with other crons clustered at 8-9am UTC.

import { NextRequest, NextResponse } from "next/server";
import { lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { invites } from "@/db/schema";
import { isCronRequestAuthorized } from "@/lib/cron/auth";

export async function GET(req: NextRequest) {
  if (!isCronRequestAuthorized(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const deleted = await db
      .delete(invites)
      .where(lt(invites.expiresAt, sql`now() - interval '30 days'`))
      .returning({ id: invites.id });

    const deletedCount = deleted.length;
    const firedAt = new Date().toISOString();

    console.log(
      `[cron/cleanup-invites] deleted ${deletedCount} expired invite(s) at ${firedAt}`,
    );

    return NextResponse.json({
      ok: true,
      deletedCount,
      firedAt,
    });
  } catch (err) {
    console.error("[cron/cleanup-invites] DB error:", err);
    return NextResponse.json(
      { ok: false, error: "db_unavailable" },
      { status: 500 },
    );
  }
}

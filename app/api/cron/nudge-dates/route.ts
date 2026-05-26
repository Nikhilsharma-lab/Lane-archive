// app/api/cron/nudge-dates/route.ts
// Daily cron scanning requests for upcoming go_live_date / impact_due_date
// approaching dates and overdue impact tracking. Inserts notification rows
// for the requester (PM) so the in-app notification bell surfaces them.
//
// Schedule: 0 5 * * * (daily 5am UTC) per vercel.json — 1h after
// resolve-orphans at 4am UTC, sequential nightly batch.
//
// Three scan branches:
//   1. go_live_approaching   — goLiveDate is (current_date + 3) or +1
//   2. impact_due_approaching — impactDueDate is (current_date + 3) or +1
//                                AND impactActual not yet logged
//   3. impact_overdue         — impactDueDate < current_date
//                                AND impactActual not yet logged
//
// Notifications go to requests.requesterId (the PM who opened the request).
// All routed through createNotification helper (per Phase 6 convention)
// which provides title/body/url notNull values and swallows insert failures
// so cron processing continues on individual notification errors.
//
// Timezone caveat (Phase 4 review): HTML <input type="date"> returns
// "YYYY-MM-DD" which `new Date(...)` parses as UTC midnight per ECMA-262.
// PMs in non-UTC timezones may see notifications fire ~1 day early or
// late relative to their local sense of "3 days before". For a PM in
// San Francisco (UTC-7/-8), the day-offset comparison can be ~7-10 hours
// off in local time. Acceptable for in-app GTM v1 notifications (no SLA,
// no business impact). Proper workspace-timezone fix deferred post-GTM.
//
// Idempotency: re-running the same day produces duplicate notifications.
// Acceptable for v1 — cron runs at a single off-peak hour. Dedup can be
// added later via a (request_id, type, fired_date) unique index when
// notification volume becomes a UX issue.

import { NextRequest, NextResponse } from "next/server";
import { and, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { requests } from "@/db/schema";
import { isCronRequestAuthorized } from "@/lib/cron/auth";
import { createNotification } from "@/lib/notifications";

const APPROACHING_DAY_OFFSETS = [3, 1] as const; // notify 3 days and 1 day before

export async function GET(req: NextRequest) {
  if (
    !isCronRequestAuthorized(
      req.headers.get("authorization"),
      process.env.CRON_SECRET,
    )
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const firedAt = new Date().toISOString();

  try {
    let inserted = 0;

    // 1. go_live_approaching (3 days + 1 day out).
    //    Cast to ::date on both sides to compare day-only (ignoring time)
    //    since goLiveDate is stored as UTC midnight but the comparison
    //    should match the same calendar day.
    for (const days of APPROACHING_DAY_OFFSETS) {
      const rows = await db
        .select({
          id: requests.id,
          orgId: requests.orgId,
          requesterId: requests.requesterId,
          title: requests.title,
        })
        .from(requests)
        .where(
          and(
            isNotNull(requests.goLiveDate),
            sql`${requests.goLiveDate}::date = (current_date + ${days})::date`,
          ),
        );

      for (const row of rows) {
        await createNotification(db, {
          orgId: row.orgId,
          recipientId: row.requesterId,
          actorId: null, // system-driven, no actor
          type: "go_live_approaching",
          requestId: row.id,
          title:
            days === 1
              ? "Go-live is tomorrow"
              : `Go-live in ${days} days`,
          body: row.title,
          url: `/dashboard/requests/${row.id}`,
        });
        inserted += 1;
      }
    }

    // 2. impact_due_approaching (3 days + 1 day out, not yet logged).
    for (const days of APPROACHING_DAY_OFFSETS) {
      const rows = await db
        .select({
          id: requests.id,
          orgId: requests.orgId,
          requesterId: requests.requesterId,
          title: requests.title,
        })
        .from(requests)
        .where(
          and(
            isNotNull(requests.impactDueDate),
            isNull(requests.impactActual),
            sql`${requests.impactDueDate}::date = (current_date + ${days})::date`,
          ),
        );

      for (const row of rows) {
        await createNotification(db, {
          orgId: row.orgId,
          recipientId: row.requesterId,
          actorId: null,
          type: "impact_due_approaching",
          requestId: row.id,
          title:
            days === 1
              ? "Impact log due tomorrow"
              : `Impact log due in ${days} days`,
          body: row.title,
          url: `/dashboard/requests/${row.id}`,
        });
        inserted += 1;
      }
    }

    // 3. impact_overdue (every day after impact_due_date passes, until
    //    impact_actual is set). Note: this fires daily until logged, by
    //    design — acceptable for v1 nudge cadence.
    const overdueRows = await db
      .select({
        id: requests.id,
        orgId: requests.orgId,
        requesterId: requests.requesterId,
        title: requests.title,
      })
      .from(requests)
      .where(
        and(
          isNotNull(requests.impactDueDate),
          isNull(requests.impactActual),
          sql`${requests.impactDueDate}::date < current_date`,
        ),
      );

    for (const row of overdueRows) {
      await createNotification(db, {
        orgId: row.orgId,
        recipientId: row.requesterId,
        actorId: null,
        type: "impact_overdue",
        requestId: row.id,
        title: "Impact log is overdue",
        body: row.title,
        url: `/dashboard/requests/${row.id}`,
      });
      inserted += 1;
    }

    console.log(
      `[cron/nudge-dates] inserted ${inserted} notification(s) at ${firedAt}`,
    );

    return NextResponse.json({ ok: true, inserted, firedAt });
  } catch (err) {
    console.error("[cron/nudge-dates] DB error:", err);
    return NextResponse.json(
      { ok: false, error: "db_unavailable" },
      { status: 500 },
    );
  }
}

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { withUserDb } from "@/db/user";
import { profiles, impactRecords, requests } from "@/db/schema";
import { eq, inArray } from "drizzle-orm";
import { getOpenRequestCountsByPM } from "@/lib/impact/open-count";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  return withUserDb(user.id, async (db) => {
    const [profile] = await db.select().from(profiles).where(eq(profiles.id, user.id));
    if (!profile) return NextResponse.json({ error: "Profile not found" }, { status: 404 });

    const orgMembers = await db
      .select()
      .from(profiles)
      .where(eq(profiles.orgId, profile.orgId));

    const orgRequests = await db
      .select()
      .from(requests)
      .where(eq(requests.orgId, profile.orgId));

    // Per-PM open-request counts (phase IN dev/track AND not closed) — the
    // "in the PM's court" workload signal, shown next to calibration data.
    const openCounts = await getOpenRequestCountsByPM(db, profile.orgId);

    const orgReqIds = orgRequests.map((r) => r.id);
    if (!orgReqIds.length) return NextResponse.json({ calibrations: [] });

    const allRecords = await db
      .select()
      .from(impactRecords)
      .where(inArray(impactRecords.requestId, orgReqIds));

    // Index requests by id once — avoids O(records × requests) linear scans in
    // both the grouping loop below and the `recent` map further down.
    const requestsById = new Map(orgRequests.map((r) => [r.id, r]));

    const byPm: Record<string, typeof allRecords> = {};
    for (const rec of allRecords) {
      const req = requestsById.get(rec.requestId);
      // Key by the request's requester (the PM who entered the prediction at
      // intake), NOT the impact logger (rec.pmId). canRecordImpact lets any PM
      // log impact on another PM's request, so rec.pmId can diverge from
      // requesterId. Calibration measures predictor accuracy, and the openCount
      // map (getOpenRequestCountsByPM) is keyed by requesterId — keying here by
      // requesterId keeps both consistent so openCounts.get(pmId) always hits.
      const pmId = req?.requesterId ?? rec.pmId;
      if (!pmId) continue;
      if (!byPm[pmId]) byPm[pmId] = [];
      byPm[pmId].push(rec);
    }

    const calibrations = Object.entries(byPm)
      .map(([pmId, records]) => {
        const member = orgMembers.find((m) => m.id === pmId);
        if (!member) return null;

        const measured = records.filter((r) => r.actualValue && r.variancePercent !== null);
        if (!measured.length) return null;

        const variances = measured.map((r) => parseFloat(r.variancePercent as string));
        const avgVariance = variances.reduce((s, v) => s + v, 0) / variances.length;

        let trend: "improving" | "worsening" | "stable" = "stable";
        if (measured.length >= 4) {
          const mid = Math.floor(measured.length / 2);
          const firstHalfAvg =
            measured.slice(0, mid).reduce((s, r) => s + Math.abs(parseFloat(r.variancePercent as string)), 0) / mid;
          const secondHalfAvg =
            measured.slice(mid).reduce((s, r) => s + Math.abs(parseFloat(r.variancePercent as string)), 0) / (measured.length - mid);
          if (secondHalfAvg < firstHalfAvg - 5) trend = "improving";
          else if (secondHalfAvg > firstHalfAvg + 5) trend = "worsening";
        }

        const label =
          Math.abs(avgVariance) <= 10
            ? "well_calibrated"
            : avgVariance < -10
            ? "over_optimistic"
            : "under_optimistic";

        const recent = measured.slice(-5).reverse().map((r) => {
          const req = requestsById.get(r.requestId);
          return {
            requestId: r.requestId,
            requestTitle: req?.title ?? "Unknown request",
            predictedValue: r.predictedValue,
            actualValue: r.actualValue,
            variancePercent: parseFloat(r.variancePercent as string),
            measuredAt: r.measuredAt,
          };
        });

        return {
          pmId,
          fullName: member.fullName ?? "Unknown",
          role: member.role,
          predictionCount: measured.length,
          avgVariancePercent: Math.round(avgVariance * 10) / 10,
          trend,
          label,
          recent,
          openCount: openCounts.get(pmId) ?? 0,
        };
      })
      .filter(Boolean)
      .sort((a, b) => Math.abs(a!.avgVariancePercent) - Math.abs(b!.avgVariancePercent));

    return NextResponse.json({ calibrations });
  });
}

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { withUserDb } from "@/db/user";
import { requests, profiles, impactRecords, comments, auditLog } from "@/db/schema";
import { eq } from "drizzle-orm";
import { canRecordImpact } from "@/lib/request-permissions";

/** Extract the first number (with optional sign/decimal) from a free-text string. */
function extractNumber(text: string): number | null {
  const match = text.match(/([+-]?\d+(?:\.\d+)?)/);
  return match ? parseFloat(match[1]) : null;
}

/** variance% = ((actual - predicted) / |predicted|) * 100 */
function calcVariance(predicted: number, actual: number): number | null {
  if (predicted === 0) return null;
  return ((actual - predicted) / Math.abs(predicted)) * 100;
}

// GET /api/requests/[id]/impact-record — fetch the structured impact record
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: requestId } = await params;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  return withUserDb(user.id, async (db) => {
    const [profile] = await db.select().from(profiles).where(eq(profiles.id, user.id));
    if (!profile) return NextResponse.json({ error: "Profile not found" }, { status: 404 });

    const [request] = await db.select().from(requests).where(eq(requests.id, requestId));
    if (!request || request.orgId !== profile.orgId) {
      return NextResponse.json({ error: "Request not found" }, { status: 404 });
    }

    // All org members can read impact records (CLAUDE.md visibility table: ✅ for every role)
    const [record] = await db
      .select()
      .from(impactRecords)
      .where(eq(impactRecords.requestId, requestId));

    return NextResponse.json({ record: record ?? null });
  });
}

// POST /api/requests/[id]/impact-record — the SINGLE path for logging actual impact.
//
// This is the unified impact-logging endpoint. It:
// 1. Captures the actual numeric value (+ optional text description + notes)
// 2. Creates/updates the impact_records row with numeric variance
// 3. Syncs back to requests.impactActual + impactActualValue + impactLoggedAt
// 4. Sets trackStage = "complete" (terminal state)
// 5. Adds audit log entry + system comment
//
// The old LifecycleActions "Mark impact" path (lifecycle.ts markImpact action) has been
// removed to ensure there is exactly ONE way to log impact, guaranteeing the
// impact_records row always exists for the PM calibration dashboard.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: requestId } = await params;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  const body = await req.json();
  const { actualValue, actualValueNumeric, notes } = body as {
    actualValue: string;
    actualValueNumeric?: number | null;
    notes?: string;
  };

  if (!actualValue?.trim()) {
    return NextResponse.json({ error: "Actual value is required" }, { status: 400 });
  }

  return withUserDb(user.id, async (db) => {
    const [profile] = await db.select().from(profiles).where(eq(profiles.id, user.id));
    if (!profile) return NextResponse.json({ error: "Profile not found" }, { status: 404 });

    const [request] = await db.select().from(requests).where(eq(requests.id, requestId));
    if (!request || request.orgId !== profile.orgId) {
      return NextResponse.json({ error: "Request not found" }, { status: 404 });
    }
    if (
      !canRecordImpact({
        userId: user.id,
        profileRole: profile.role,
        requesterId: request.requesterId,
      })
    ) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Gate: must be in track phase and not already complete
    if (request.phase !== "track" || request.trackStage === "complete") {
      return NextResponse.json(
        { error: "Impact has already been recorded or the request is not launched." },
        { status: 422 },
      );
    }

    // Resolve numeric values — prefer explicit numeric input, fall back to regex extraction
    const predictedMetric = request.impactMetric ?? "Impact";
    const predictedValueText = request.impactPrediction ?? "";
    const predictedNum = request.impactPredictedValue != null
      ? Number(request.impactPredictedValue)
      : extractNumber(predictedValueText);
    const actualNum = actualValueNumeric != null
      ? actualValueNumeric
      : extractNumber(actualValue.trim());

    const variancePercent = (predictedNum != null && actualNum != null)
      ? calcVariance(predictedNum, actualNum)
      : null;

    // Create or update impact_records row
    const [existing] = await db
      .select()
      .from(impactRecords)
      .where(eq(impactRecords.requestId, requestId));

    if (existing) {
      await db
        .update(impactRecords)
        .set({
          actualValue: actualValue.trim(),
          actualValueNumeric: actualNum != null ? String(actualNum) : null,
          variancePercent: variancePercent !== null ? String(variancePercent.toFixed(1)) : null,
          notes: notes ?? null,
          measuredAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(impactRecords.id, existing.id));
    } else {
      await db.insert(impactRecords).values({
        requestId,
        pmId: user.id,
        predictedMetric,
        predictedValue: predictedValueText,
        predictedValueNumeric: predictedNum != null ? String(predictedNum) : null,
        actualValue: actualValue.trim(),
        actualValueNumeric: actualNum != null ? String(actualNum) : null,
        variancePercent: variancePercent !== null ? String(variancePercent.toFixed(1)) : null,
        notes: notes ?? null,
        measuredAt: new Date(),
      });
    }

    // Sync back to requests table — mark measurement complete but leave request OPEN.
    // The request stays active (status unchanged) until the requester explicitly closes
    // it via the closeRequest action, which sets closedAt + status = "shipped".
    await db
      .update(requests)
      .set({
        impactActual: actualValue.trim(),
        impactActualValue: actualNum != null ? String(actualNum) : null,
        impactLoggedAt: new Date(),
        trackStage: "complete",
        updatedAt: new Date(),
      })
      .where(eq(requests.id, requestId));

    // Audit log
    await db.insert(auditLog).values({
      workspaceId: profile.orgId,
      actorUserId: user.id,
      eventType: "request.impact_marked",
      eventData: { request_id: requestId },
    });

    // System comment with variance
    const varianceNote = variancePercent !== null
      ? ` (${variancePercent > 0 ? "+" : ""}${variancePercent.toFixed(1)}% vs prediction)`
      : "";

    await db.insert(comments).values({
      requestId,
      authorId: user.id,
      body: `📊 Impact logged: ${actualValue.trim()}${varianceNote}`,
      isSystem: true,
    });

    return NextResponse.json({ success: true, variancePercent });
  });
}

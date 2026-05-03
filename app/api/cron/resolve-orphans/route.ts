// app/api/cron/resolve-orphans/route.ts
// Nightly cron per spec §12.5 (Orphaned workspace edge case).
// Detects workspaces with no `workspace_members` row of role='owner'.
// For each such workspace:
//   - If ANY admin exists → auto-promote the earliest-joined admin to owner,
//     write audit_log entry with alternatives, send notification email.
//   - If NO admin exists → skip silently. The workspace falls into the
//     existing `orphaned_workspaces` view (migration 0015 B4) which surfaces
//     it for manual intervention. Q-E3-2 lock.
//
// Detection uses raw SQL `EXISTS / NOT EXISTS` subqueries inside Drizzle's
// `sql\`...\`` template — Drizzle's typed `exists()`/`notExists()` helpers
// would also work but raw SQL matches Lane's existing pattern (cleanup-invites
// uses `sql\`now() - interval '30 days'\`` similarly).
//
// "Earliest-joined" maps to `workspace_members.created_at` ASC (Lane has no
// `joined_at` column; createdAt is the join timestamp per schema). Q-E3-7
// captures `event_data.alternatives` as the full joined-order array of
// remaining admin user_ids (excluding the promoted user) for retrospective
// audit per spec §12.5 honesty note (lines 1087-1094).
//
// Per-workspace try/catch isolation per Q-E3-5: failure of one orphan's
// promotion doesn't cascade — cron continues processing remaining orphans.
// Final response includes per-orphan outcomes for monitoring.
//
// Email failure handling per Q-E3-4: `await + .catch()` on the email send.
// Email is awaited (cron blocks until email returns/throws), but errors
// are caught inline so they don't fail the per-workspace processing block.
// Subtly different from signup_notification's true `void` fire-and-forget.
//
// Schedule: 0 4 * * * (daily 4am UTC) per Q-E3-1 lock — 1h after
// cleanup-invites at 3am, sequential nightly batch.

import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  auditLog,
  organizations,
  profiles,
  workspaceMembers,
} from "@/db/schema";
import { isCronRequestAuthorized } from "@/lib/cron/auth";
import { sendAutoPromotedToOwnerEmail } from "@/lib/email";

type OrphanResult = {
  orgId: string;
  orgName: string;
  status: "promoted" | "skipped_no_admin" | "error";
  promotedUserId?: string;
  error?: string;
};

export async function GET(req: NextRequest) {
  if (!isCronRequestAuthorized(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const firedAt = new Date().toISOString();

  try {
    // Step 1: detect orphans (no owner). Admin existence is checked
    // per-orphan in step 2; some orphans skip-silently if no admin
    // (those are surfaced by the orphaned_workspaces view per spec §12.5).
    const orphans = await db
      .select({ id: organizations.id, name: organizations.name })
      .from(organizations)
      .where(
        sql`NOT EXISTS (
          SELECT 1 FROM workspace_members wm
          WHERE wm.workspace_id = ${organizations.id}
            AND wm.role = 'owner'
        )`,
      );

    if (orphans.length === 0) {
      console.log(`[cron/resolve-orphans] no orphans at ${firedAt}`);
      return NextResponse.json({
        ok: true,
        resolvedCount: 0,
        firedAt,
        results: [],
      });
    }

    // Step 2: per-orphan processing with isolation per Q-E3-5.
    const results: OrphanResult[] = [];
    let resolvedCount = 0;

    for (const orphan of orphans) {
      try {
        // Find admins ordered by earliest-joined first.
        const admins = await db
          .select({
            userId: workspaceMembers.userId,
            createdAt: workspaceMembers.createdAt,
          })
          .from(workspaceMembers)
          .where(
            and(
              eq(workspaceMembers.workspaceId, orphan.id),
              eq(workspaceMembers.role, "admin"),
            ),
          )
          .orderBy(asc(workspaceMembers.createdAt));

        if (admins.length === 0) {
          // No admin → skip silently per Q-E3-2. The orphaned_workspaces
          // view surfaces this for manual intervention.
          results.push({
            orgId: orphan.id,
            orgName: orphan.name,
            status: "skipped_no_admin",
          });
          continue;
        }

        const promoted = admins[0];
        // Q-E3-7 lock: alternatives = full joined-order array of remaining
        // admin user_ids (excluding the promoted user). Captured BEFORE the
        // promotion update — once promoted's role flips to 'owner', they
        // no longer match the role='admin' filter.
        const alternatives = admins.slice(1).map((a) => a.userId);

        // Step 3a: promote in workspace_members.
        await db
          .update(workspaceMembers)
          .set({ role: "owner" })
          .where(
            and(
              eq(workspaceMembers.workspaceId, orphan.id),
              eq(workspaceMembers.userId, promoted.userId),
            ),
          );

        // Step 3b: mirror update on organizations.owner_id per spec §4.4
        // invariant (no FK; application-enforced).
        await db
          .update(organizations)
          .set({ ownerUserId: promoted.userId })
          .where(eq(organizations.id, orphan.id));

        // Step 4: audit_log entry with alternatives. event_type per spec
        // §12.5 line 1094 verbatim: 'ownership.auto_promoted'. event_type
        // is plain text in audit_log schema (no enum migration needed).
        // actorUserId is null (system-driven event, no user actor).
        await db.insert(auditLog).values({
          workspaceId: orphan.id,
          actorUserId: null,
          eventType: "ownership.auto_promoted",
          eventData: {
            promoted_user_id: promoted.userId,
            alternatives,
            workspace_name: orphan.name,
          },
        });

        // Step 5: notification email (Q-E3-4: await + .catch()). Look up
        // recipient email from profiles. Skip if profile/email missing
        // (defensive: profiles row should exist for any auth.users referenced
        // by workspace_members, but cron shouldn't fail on data drift).
        const recipient = await db
          .select({
            email: profiles.email,
            fullName: profiles.fullName,
          })
          .from(profiles)
          .where(eq(profiles.id, promoted.userId))
          .limit(1);

        if (recipient[0]?.email) {
          await sendAutoPromotedToOwnerEmail({
            recipientEmail: recipient[0].email,
            recipientName: recipient[0].fullName || "there",
            workspaceName: orphan.name,
          }).catch((err) => {
            console.error(
              `[cron/resolve-orphans] email failed for ${orphan.id}:`,
              err,
            );
          });
        } else {
          console.warn(
            `[cron/resolve-orphans] no profile email for promoted user ${promoted.userId} in ${orphan.id} — skipping email`,
          );
        }

        resolvedCount++;
        results.push({
          orgId: orphan.id,
          orgName: orphan.name,
          status: "promoted",
          promotedUserId: promoted.userId,
        });

        console.log(
          `[cron/resolve-orphans] promoted ${promoted.userId} in ${orphan.id} (${orphan.name}) at ${firedAt}; alternatives=${alternatives.length}`,
        );
      } catch (err) {
        console.error(
          `[cron/resolve-orphans] error processing ${orphan.id}:`,
          err,
        );
        results.push({
          orgId: orphan.id,
          orgName: orphan.name,
          status: "error",
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return NextResponse.json({
      ok: true,
      resolvedCount,
      firedAt,
      results,
    });
  } catch (err) {
    console.error("[cron/resolve-orphans] top-level error:", err);
    return NextResponse.json(
      { ok: false, error: "db_unavailable" },
      { status: 500 },
    );
  }
}

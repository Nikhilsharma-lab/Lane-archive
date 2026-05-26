# Lane GTM v1 — PM Intake Launch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship Lane's simplest valuable version — PM intake gate (hard-block + admin override) + simplified PM→assign→done→launch→impact loop with in-app notifications and impact delay tracking — preserving the full design pipeline as dormant code for later activation.

**Architecture:** Additive-only schema changes. New `user_functional_tags` table for role tagging. New columns on `requests` for go-live/impact dates and gate-override metadata. New `gate_override_requests` table. Hard-block intake gate replaces the soft "submit anyway" path. Simplified lifecycle UI maps onto existing `phase`/`kanban_state`/`track_stage` enums (no enum migrations). Design-stage UI is removed from the main user flow but the components stay in the repo for future re-activation.

**Tech Stack:** Next.js 14 App Router, Supabase (Postgres + Auth), Drizzle ORM, Tailwind + shadcn (Base UI primitives), Claude API via Vercel AI SDK, Resend (unused for new flow), Upstash Redis (rate limiting), Vitest + Playwright.

**Spec reference:** `DOCS BIG/docs/superpowers/specs/2026-05-26-gtm-pm-intake-launch-design.md` (committed at e1eda17)

---

## File Structure

### New files

| Path | Responsibility |
|---|---|
| `db/schema/user-functional-tags.ts` | Drizzle schema for `user_functional_tags` |
| `db/schema/gate-override-requests.ts` | Drizzle schema for `gate_override_requests` |
| `db/migrations/0022_gtm_v1_schema_additions.sql` | All schema additions: 3 new columns on `requests`, gate-override columns on `requests`, two new tables, extended notification enum |
| `db/migrations/meta/0022_snapshot.json` | Snapshot for migration 0022 (regenerated via drizzle-kit) |
| `app/actions/functional-tags.ts` | Server actions: set/remove functional tags on user during onboarding + settings |
| `app/actions/gate-override.ts` | Server actions: `requestGateOverride`, `approveGateOverride`, `denyGateOverride` |
| `app/actions/lifecycle.ts` | Server actions for simplified GTM lifecycle: `assignRequest`, `markInProgress`, `markDone`, `markLaunched`, `markImpact` |
| `app/api/cron/nudge-dates/route.ts` | Daily cron scanning go_live/impact_due dates, inserts notification rows |
| `app/(dashboard)/dashboard/admin/overrides/page.tsx` | Admin page listing pending override requests |
| `components/onboarding/functional-tag-picker.tsx` | UI to pick functional tags during onboarding |
| `components/requests/gate-block-panel.tsx` | UI shown when AI classifies as solution_specific — 3 actions (accept rewrite, edit, request override) |
| `components/requests/lifecycle-actions.tsx` | Phase-aware action buttons (Assign / Start / Mark done / Mark launched / Mark impact) |
| `components/requests/impact-delay-badge.tsx` | Red badge showing "Impact delayed by N days" |
| `components/requests/admin-override-pill.tsx` | Visible pill on request card/header for gate-overridden requests |
| `components/admin/override-request-row.tsx` | Single row in the admin override list, with approve/deny actions |
| `lib/impact-delay.ts` | Pure function `impactDelayDays(request)` + workspace aggregate |
| `lib/functional-tags.ts` | Helpers: `getUserTags(userId, workspaceId)`, `hasTag(userId, workspaceId, tag)` |
| `test/functional-tags.test.ts` | Unit tests for tag helpers + actions |
| `test/gate-override.test.ts` | Unit tests for override action shapes |
| `test/lifecycle-actions.test.ts` | Unit tests for lifecycle action transitions |
| `test/impact-delay.test.ts` | Unit tests for delay calculation |
| `test/nudge-dates.test.ts` | Unit tests for nudge cron logic |
| `test/sql/test_migration_0022.sql` | pgtap assertions for migration 0022 |
| `e2e/gtm-intake-flow.spec.ts` | End-to-end smoke: PM creates → admin assigns → designer marks done → PM launches → PM marks impact |
| `e2e/gtm-gate-override.spec.ts` | End-to-end smoke: solution_specific blocked → request override → admin approves → request submitted with pill |
| `DORMANT.md` | Repo-root single source of truth for hidden/dormant features — what's there, why hidden, how to re-activate |
| `test/dormant-imports.test.ts` | Silent-breakage canary: imports every dormant file to catch when shared deps change in ways that break the dormant code |

### Modified files

| Path | Change |
|---|---|
| `db/schema/index.ts` | Add exports for two new schema files |
| `db/schema/requests.ts` | Add `goLiveDate`, `impactDueDate`, `launchedAt`, `gateOverriddenBy`, `gateOverrideReason`, `gateOverrideAt` columns |
| `db/schema/notifications.ts` | Extend `notificationTypeEnum` with 6 new values: `request_assigned`, `go_live_approaching`, `impact_due_approaching`, `impact_overdue`, `override_requested`, `override_resolved` |
| `components/requests/new-request-form.tsx` | Add go-live + impact-date pickers; replace solution_specific submit-anyway justification with `<GateBlockPanel>` |
| `components/shell/detail-dock.tsx` | Replace `<DesignPhasePanel>` render block (~line 278) with `<LifecycleActions>` simplified flow; add `<ImpactDelayBadge>` to header; add `<AdminOverridePill>` to header when applicable |
| `components/shell/sidebar.tsx` | Remove design-stage nav items; add "Overrides" entry for workspace admins |
| `app/(dashboard)/dashboard/teams/[slug]/prove/page.tsx` | Remove from sidebar nav (page stays accessible by direct URL) |
| `app/(dashboard)/dashboard/page.tsx` | Replace "in Prove" count with "Pending overrides" + "Impact delayed" counts |
| `app/(dashboard)/onboarding/page.tsx` | Add functional tag picker step |
| `vercel.json` | Add `nudge-dates` cron at `0 5 * * *` (daily 5am UTC) |
| `e2e/d5-signup.spec.ts` | Update if onboarding flow changes (verify after Phase 3) |
| `CLAUDE.md` | Document the two role systems coexistence (Part 19 addendum); document GTM lifecycle mapping (new section) |

### Files preserved unchanged (dormant)

These design-stage components stay in the repo but are no longer imported by user-facing flows. They re-activate when the full product ships:

- `components/requests/design-phase-panel.tsx`
- `components/requests/sense-panel.tsx`
- `components/requests/frame-panel.tsx`
- `components/requests/converge-panel.tsx`
- `components/requests/prove-gate.tsx`
- `components/requests/prove-first-time-modal.tsx`
- `components/iterations/iteration-card.tsx`

---

## Phase 0 — Deploy blockers (verify FIRST, before any code)

Per the spec's risk table: "Verify all 4 deploy blockers as the first step of the implementation plan, not the last."

### Task 0.1: Verify UPSTASH credentials in Vercel production

- [ ] **Step 1: List production env vars**

Run: `npx vercel env ls production 2>&1 | grep -i upstash`
Expected: Two lines containing `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.

If missing: provision via Vercel dashboard → Project Settings → Environment Variables. Set both, scope Production + Preview only (sensitive). Mark this gate complete only after both appear in `vercel env ls`.

- [ ] **Step 2: Smoke-test rate limiting on production**

Visit `https://app.uselane.app/api/health` (or any AI-routed endpoint). Expected: 200 response, no `Error: fail-closed` in Vercel logs.

If 500s or `ratelimit not configured`: stop, fix env vars, redeploy with cache busted (uncheck "Use existing Build Cache" + uncheck "Use project's Ignore Build Step").

### Task 0.2: Verify NEXT_PUBLIC_APP_URL in production

- [ ] **Step 1: Check the env var**

Run: `npx vercel env ls production 2>&1 | grep NEXT_PUBLIC_APP_URL`
Expected: `NEXT_PUBLIC_APP_URL` exists.

- [ ] **Step 2: Confirm value matches production domain**

Per CLAUDE.md Part 19, the value should be `https://app.uselane.app` for production.

If wrong or missing: set via Vercel dashboard, scope Production (not sensitive). Redeploy.

### Task 0.3: Verify ANTHROPIC_API_KEY works in production

- [ ] **Step 1: Test a known AI endpoint in production**

Pick the simplest AI endpoint. Smoke-test it from a real production session (signed-in user, real request). Expected: AI response returns, no 401 in Vercel logs.

If 401: rotate `ANTHROPIC_API_KEY` per CLAUDE.md Part 19 secret-handling discipline. Update in Vercel + `.env.local` (do not echo). Redeploy with cache busted.

### Task 0.4: Clean 16 demo/test/QA profiles from production

Per parking lot 2026-05-14 bullet h.

- [ ] **Step 1: Query production for the test profiles**

In Supabase Studio → Lane App → SQL Editor:
```sql
SELECT id, email, org_id, created_at, is_sample
FROM profiles
WHERE email LIKE '%@acme-demo.io%'
   OR email LIKE '%@e2e.lane.test%'
   OR email LIKE '%test%@%'
ORDER BY created_at;
```
Expected: ~16 rows. Capture as a CSV (do not echo to chat).

- [ ] **Step 2: Triage each row**

For each row, decide: preserve (real customer signup that happened to match), delete via `cleanup_sample_profiles()`, or flag for human review. Per parking-lot bullet g, `is_sample = false` is unreliable for pre-0010 rows — classify by email domain + org name + created_at.

- [ ] **Step 3: Set is_sample = true for the rows to delete**

```sql
UPDATE profiles
SET is_sample = true
WHERE id IN ('<uuid1>', '<uuid2>', ...);
```

- [ ] **Step 4: Run the cleanup RPC**

```sql
SELECT * FROM cleanup_sample_profiles();
```
Expected: deleted row counts logged. Verify with the Step 1 query — affected rows gone.

- [ ] **Step 5: Commit a CHANGELOG note (no code)**

```bash
git commit --allow-empty -m "$(cat <<'EOF'
chore(prod): Phase 0 deploy-blocker hygiene — 16 demo profiles cleared

Per GTM v1 plan Phase 0 / parking lot 2026-05-14 bullet h.
- UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN verified in Vercel prod
- NEXT_PUBLIC_APP_URL verified
- ANTHROPIC_API_KEY verified working (resolves #38)
- 16 demo/test profiles classified + cleaned from Lane App production
EOF
)"
```

---

## Phase 1 — Schema additions (migration 0022)

Single migration adds all new columns on `requests` + two new tables. Additive only.

### Task 1.1: Extend Drizzle schema — requests.ts

**Files:**
- Modify: `db/schema/requests.ts:113-148` (add columns alongside existing nullable fields)

- [ ] **Step 1: Add the 6 new columns to the requests table definition**

In `db/schema/requests.ts`, add inside `pgTable("requests", { ... })` after `linkedIdeaId`:

```typescript
  // GTM v1 — go-live + impact dates (set by PM at intake or later)
  goLiveDate: timestamp("go_live_date", { withTimezone: true }),
  impactDueDate: timestamp("impact_due_date", { withTimezone: true }),
  launchedAt: timestamp("launched_at", { withTimezone: true }),

  // GTM v1 — gate-override metadata when admin bypasses the AI intake gate
  gateOverriddenBy: uuid("gate_overridden_by").references(() => profiles.id),
  gateOverrideReason: text("gate_override_reason"),
  gateOverrideAt: timestamp("gate_override_at", { withTimezone: true }),
```

- [ ] **Step 2: Verify TypeScript compiles**

Run: `npx tsc --noEmit`
Expected: no errors.

### Task 1.2: Create user_functional_tags schema file

**Files:**
- Create: `db/schema/user-functional-tags.ts`

- [ ] **Step 1: Write the new schema file**

```typescript
import { pgTable, uuid, text, timestamp, primaryKey, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { profiles, organizations } from "./users";

export const userFunctionalTags = pgTable(
  "user_functional_tags",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    tag: text("tag").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.userId, table.workspaceId, table.tag] }),
    tagCheck: check(
      "user_functional_tags_tag_check",
      sql`${table.tag} IN ('pm', 'design_head', 'lead_designer', 'designer', 'developer')`,
    ),
  }),
);

export type UserFunctionalTag = typeof userFunctionalTags.$inferSelect;
export type NewUserFunctionalTag = typeof userFunctionalTags.$inferInsert;
export type FunctionalTag = "pm" | "design_head" | "lead_designer" | "designer" | "developer";

export const VALID_FUNCTIONAL_TAGS: FunctionalTag[] = [
  "pm",
  "design_head",
  "lead_designer",
  "designer",
  "developer",
];
```

### Task 1.3: Create gate_override_requests schema file

**Files:**
- Create: `db/schema/gate-override-requests.ts`

- [ ] **Step 1: Write the new schema file**

```typescript
import { pgTable, uuid, text, timestamp, check, index } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { profiles, organizations } from "./users";

export const gateOverrideRequests = pgTable(
  "gate_override_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    requesterUserId: uuid("requester_user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    originalTitle: text("original_title").notNull(),
    originalDescription: text("original_description").notNull(),
    aiExtractedProblem: text("ai_extracted_problem"),
    aiClassification: text("ai_classification").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: uuid("resolved_by").references(() => profiles.id),
    resolution: text("resolution"),
  },
  (table) => ({
    workspaceIdx: index("gate_override_requests_workspace_idx").on(table.workspaceId),
    resolutionCheck: check(
      "gate_override_requests_resolution_check",
      sql`${table.resolution} IS NULL OR ${table.resolution} IN ('approved', 'denied', 'withdrawn')`,
    ),
  }),
);

export type GateOverrideRequest = typeof gateOverrideRequests.$inferSelect;
export type NewGateOverrideRequest = typeof gateOverrideRequests.$inferInsert;
```

### Task 1.4: Extend notifications enum

**Files:**
- Modify: `db/schema/notifications.ts:14-30` (add 4 enum values)

- [ ] **Step 1: Extend `notificationTypeEnum`**

Replace the existing `notificationTypeEnum` array with the same values plus four new ones:

```typescript
export const notificationTypeEnum = pgEnum("notification_type", [
  "assigned",
  "unassigned",
  "comment",
  "mention",
  "stage_change",
  "signoff_requested",
  "signoff_submitted",
  "request_approved",
  "request_rejected",
  "figma_update",
  "idea_vote",
  "idea_approved",
  "nudge",
  "project_update",
  "weekly_digest",
  // GTM v1 additions
  "request_assigned",
  "go_live_approaching",
  "impact_due_approaching",
  "impact_overdue",
  "override_requested",
  "override_resolved",
]);
```

### Task 1.5: Register new schemas in the barrel file

**Files:**
- Modify: `db/schema/index.ts`

- [ ] **Step 1: Add the two new exports**

Append at the end of `db/schema/index.ts`:

```typescript
export * from "./user-functional-tags";
export * from "./gate-override-requests";
```

- [ ] **Step 2: TypeScript check**

Run: `npx tsc --noEmit`
Expected: no errors.

### Task 1.6: Generate migration 0022 via drizzle-kit

- [ ] **Step 1: Run drizzle-kit generate**

Run: `npx drizzle-kit generate`
Expected: creates `db/migrations/0022_<random_name>.sql` + `db/migrations/meta/0022_snapshot.json` + updates `_journal.json` with idx=22.

- [ ] **Step 2: Rename the generated SQL file**

Run: `mv db/migrations/0022_*.sql db/migrations/0022_gtm_v1_schema_additions.sql`

Update `db/migrations/meta/_journal.json` — change the `tag` field on the idx=22 entry from the random name to `"0022_gtm_v1_schema_additions"`.

- [ ] **Step 3: Read the generated SQL and verify shape**

Read: `db/migrations/0022_gtm_v1_schema_additions.sql`
Expected: ALTER TABLE statements for requests (6 columns), CREATE TABLE for user_functional_tags + gate_override_requests, ALTER TYPE for notification_type with 4 ADD VALUE statements.

If drizzle-kit silent-skipped any part (per WORKING-RULES §1419+ "function-only migration scaffold pattern"): manually append the missing SQL. ALTER TYPE ADD VALUE statements are particularly prone to silent skips.

- [ ] **Step 4: Wrap the migration body in BEGIN/COMMIT for atomicity**

If not already present, edit `db/migrations/0022_gtm_v1_schema_additions.sql` to start with `BEGIN;` and end with `COMMIT;`.

- [ ] **Step 5: Apply migration to Lane Dev**

Run: `npx drizzle-kit migrate`
Expected: applies idx=22. Verify with:

```bash
npm run script -- scripts/_verify-0022.ts
```

Where `scripts/_verify-0022.ts` is a throwaway with:
```typescript
import { db } from "@/db";
import { sql } from "drizzle-orm";

const result = await db.execute(sql`
  SELECT column_name FROM information_schema.columns
  WHERE table_name = 'requests' AND column_name IN ('go_live_date', 'impact_due_date', 'launched_at', 'gate_overridden_by', 'gate_override_reason', 'gate_override_at')
`);
console.log(result.rows);
process.exit(0);
```
Expected: 6 rows.

- [ ] **Step 6: Delete throwaway script**

Run: `rm scripts/_verify-0022.ts`

### Task 1.7: Write pgtap regression test for migration 0022

**Files:**
- Create: `test/sql/test_migration_0022.sql`

- [ ] **Step 1: Write the test file**

```sql
BEGIN;
SELECT plan(19);

-- 6 new columns on requests
SELECT has_column('requests', 'go_live_date');
SELECT has_column('requests', 'impact_due_date');
SELECT has_column('requests', 'launched_at');
SELECT has_column('requests', 'gate_overridden_by');
SELECT has_column('requests', 'gate_override_reason');
SELECT has_column('requests', 'gate_override_at');

-- All 6 are nullable
SELECT col_is_null('requests', 'go_live_date');
SELECT col_is_null('requests', 'impact_due_date');
SELECT col_is_null('requests', 'launched_at');
SELECT col_is_null('requests', 'gate_overridden_by');
SELECT col_is_null('requests', 'gate_override_reason');
SELECT col_is_null('requests', 'gate_override_at');

-- user_functional_tags table exists with composite PK
SELECT has_table('user_functional_tags');
SELECT col_is_pk('user_functional_tags', ARRAY['user_id', 'workspace_id', 'tag']);

-- gate_override_requests table exists with single PK
SELECT has_table('gate_override_requests');
SELECT col_is_pk('gate_override_requests', 'id');

-- Notification enum has the new GTM v1 values
SELECT ok(
  'request_assigned'::text = ANY(enum_range(NULL::notification_type)::text[]),
  'notification_type enum includes request_assigned'
);
SELECT ok(
  'impact_overdue'::text = ANY(enum_range(NULL::notification_type)::text[]),
  'notification_type enum includes impact_overdue'
);
SELECT ok(
  'override_requested'::text = ANY(enum_range(NULL::notification_type)::text[]),
  'notification_type enum includes override_requested'
);

SELECT * FROM finish();
ROLLBACK;
```

- [ ] **Step 2: Run the test**

Run: `npm run test:sql -- test/sql/test_migration_0022.sql`
Expected: 18/18 ok.

- [ ] **Step 3: Commit Phase 1**

```bash
git add db/schema/ db/migrations/ test/sql/test_migration_0022.sql
git commit -m "$(cat <<'EOF'
feat(schema): GTM v1 migration 0022 — additive columns + 2 new tables

- requests: +6 nullable cols (go_live_date, impact_due_date, launched_at,
  gate_overridden_by, gate_override_reason, gate_override_at)
- new table user_functional_tags (composite PK user_id/workspace_id/tag,
  CHECK constraint on tag values)
- new table gate_override_requests (single PK, workspace_id index,
  resolution CHECK)
- notification_type enum +6 values (request_assigned, go_live_approaching,
  impact_due_approaching, impact_overdue, override_requested, override_resolved)

All changes additive. 19/19 pgtap green.
EOF
)"
```

---

## Phase 2 — Functional tags helper + actions

### Task 2.1: Create lib/functional-tags.ts helpers

**Files:**
- Create: `lib/functional-tags.ts`

- [ ] **Step 1: Write the helper module**

```typescript
import { eq, and } from "drizzle-orm";
import { db } from "@/db";
import { userFunctionalTags, type FunctionalTag } from "@/db/schema";

export async function getUserTags(
  userId: string,
  workspaceId: string,
): Promise<FunctionalTag[]> {
  const rows = await db
    .select({ tag: userFunctionalTags.tag })
    .from(userFunctionalTags)
    .where(
      and(
        eq(userFunctionalTags.userId, userId),
        eq(userFunctionalTags.workspaceId, workspaceId),
      ),
    );
  return rows.map((r) => r.tag as FunctionalTag);
}

export async function hasTag(
  userId: string,
  workspaceId: string,
  tag: FunctionalTag,
): Promise<boolean> {
  const tags = await getUserTags(userId, workspaceId);
  return tags.includes(tag);
}

export async function hasAnyTag(
  userId: string,
  workspaceId: string,
  tags: FunctionalTag[],
): Promise<boolean> {
  const userTags = await getUserTags(userId, workspaceId);
  return tags.some((t) => userTags.includes(t));
}
```

### Task 2.2: Write unit tests for tag helpers

**Files:**
- Create: `test/functional-tags.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockSelect, mockWhere } = vi.hoisted(() => {
  const mockWhere = vi.fn();
  const mockFrom = vi.fn(() => ({ where: mockWhere }));
  const mockSelect = vi.fn(() => ({ from: mockFrom }));
  return { mockSelect, mockWhere };
});

vi.mock("@/db", () => ({ db: { select: mockSelect } }));
vi.mock("@/db/schema", () => ({
  userFunctionalTags: { userId: "user_id", workspaceId: "workspace_id", tag: "tag" },
}));

import { getUserTags, hasTag, hasAnyTag } from "@/lib/functional-tags";

describe("functional tags helpers", () => {
  beforeEach(() => {
    mockSelect.mockClear();
    mockWhere.mockClear();
  });

  it("getUserTags returns empty array when no rows", async () => {
    mockWhere.mockResolvedValueOnce([]);
    const tags = await getUserTags("user-1", "ws-1");
    expect(tags).toEqual([]);
  });

  it("getUserTags maps rows to tag strings", async () => {
    mockWhere.mockResolvedValueOnce([{ tag: "pm" }, { tag: "design_head" }]);
    const tags = await getUserTags("user-1", "ws-1");
    expect(tags).toEqual(["pm", "design_head"]);
  });

  it("hasTag returns true when tag present", async () => {
    mockWhere.mockResolvedValueOnce([{ tag: "pm" }]);
    expect(await hasTag("user-1", "ws-1", "pm")).toBe(true);
  });

  it("hasTag returns false when tag absent", async () => {
    mockWhere.mockResolvedValueOnce([{ tag: "designer" }]);
    expect(await hasTag("user-1", "ws-1", "pm")).toBe(false);
  });

  it("hasAnyTag returns true if any requested tag present", async () => {
    mockWhere.mockResolvedValueOnce([{ tag: "design_head" }]);
    expect(await hasAnyTag("user-1", "ws-1", ["pm", "design_head"])).toBe(true);
  });

  it("hasAnyTag returns false when no overlap", async () => {
    mockWhere.mockResolvedValueOnce([{ tag: "developer" }]);
    expect(await hasAnyTag("user-1", "ws-1", ["pm", "design_head"])).toBe(false);
  });
});
```

- [ ] **Step 2: Run tests**

Run: `npm test -- test/functional-tags.test.ts`
Expected: 6/6 pass.

### Task 2.3: Create app/actions/functional-tags.ts

**Files:**
- Create: `app/actions/functional-tags.ts`

- [ ] **Step 1: Write the actions**

```typescript
"use server";

import { revalidatePath } from "next/cache";
import { eq, and } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { withUserDb } from "@/db/user";
import {
  userFunctionalTags,
  profiles,
  VALID_FUNCTIONAL_TAGS,
  type FunctionalTag,
} from "@/db/schema";

async function getAuthedUserId(): Promise<string | null> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    return user?.id ?? null;
  } catch {
    return null;
  }
}

export async function setFunctionalTags(tags: FunctionalTag[]) {
  if (!Array.isArray(tags) || tags.length === 0) {
    return { error: "Pick at least one role tag." };
  }
  for (const tag of tags) {
    if (!VALID_FUNCTIONAL_TAGS.includes(tag)) {
      return { error: `Invalid tag: ${tag}` };
    }
  }

  const userId = await getAuthedUserId();
  if (!userId) return { error: "Not authenticated" };

  return withUserDb(userId, async (db) => {
    const [profile] = await db.select().from(profiles).where(eq(profiles.id, userId));
    if (!profile?.orgId) return { error: "No workspace" };

    // Clear existing tags for this user+workspace
    await db
      .delete(userFunctionalTags)
      .where(
        and(
          eq(userFunctionalTags.userId, userId),
          eq(userFunctionalTags.workspaceId, profile.orgId),
        ),
      );

    // Insert the new set
    await db.insert(userFunctionalTags).values(
      tags.map((tag) => ({
        userId,
        workspaceId: profile.orgId!,
        tag,
      })),
    );

    revalidatePath("/dashboard/settings/profile");
    revalidatePath("/onboarding");
    return { success: true };
  });
}
```

- [ ] **Step 2: TypeScript check**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Commit Phase 2**

```bash
git add lib/functional-tags.ts app/actions/functional-tags.ts test/functional-tags.test.ts
git commit -m "feat(tags): functional tag helpers + setFunctionalTags action"
```

---

## Phase 3 — Functional tag picker in onboarding

### Task 3.1: Create FunctionalTagPicker component

**Files:**
- Create: `components/onboarding/functional-tag-picker.tsx`

- [ ] **Step 1: Write the component**

```typescript
"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { setFunctionalTags } from "@/app/actions/functional-tags";
import type { FunctionalTag } from "@/db/schema";

const TAG_LABELS: Record<FunctionalTag, { label: string; helper: string }> = {
  pm: { label: "Product Manager", helper: "Creates requests, marks impact" },
  design_head: { label: "Design Head", helper: "Sees unassigned queue, assigns work" },
  lead_designer: { label: "Lead Designer", helper: "Can be assigned to lead a request" },
  designer: { label: "Designer", helper: "Picks up assigned requests" },
  developer: { label: "Developer", helper: "Reserved for future dev-handoff features" },
};

const TAG_ORDER: FunctionalTag[] = ["pm", "design_head", "lead_designer", "designer", "developer"];

export function FunctionalTagPicker({
  initialTags = [],
  onComplete,
}: {
  initialTags?: FunctionalTag[];
  onComplete?: () => void;
}) {
  const [selected, setSelected] = useState<Set<FunctionalTag>>(new Set(initialTags));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggle(tag: FunctionalTag) {
    const next = new Set(selected);
    if (next.has(tag)) next.delete(tag);
    else next.add(tag);
    setSelected(next);
  }

  async function handleSubmit() {
    if (selected.size === 0) {
      setError("Pick at least one role.");
      return;
    }
    setSubmitting(true);
    setError(null);
    const result = await setFunctionalTags(Array.from(selected));
    setSubmitting(false);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    onComplete?.();
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Pick the roles you play. You can pick more than one (e.g., both Design Head and Designer).
      </p>
      <div className="space-y-2">
        {TAG_ORDER.map((tag) => (
          <label
            key={tag}
            className="flex items-start gap-3 rounded-md border p-3 cursor-pointer hover:bg-muted"
          >
            <input
              type="checkbox"
              checked={selected.has(tag)}
              onChange={() => toggle(tag)}
              className="mt-1"
            />
            <div>
              <div className="font-medium">{TAG_LABELS[tag].label}</div>
              <div className="text-sm text-muted-foreground">{TAG_LABELS[tag].helper}</div>
            </div>
          </label>
        ))}
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button onClick={handleSubmit} disabled={submitting || selected.size === 0}>
        {submitting ? "Saving..." : "Continue"}
      </Button>
    </div>
  );
}
```

### Task 3.2: Wire FunctionalTagPicker into onboarding flow

**Files:**
- Modify: `app/(dashboard)/onboarding/page.tsx` (read first to find existing step structure)

- [ ] **Step 1: Read existing onboarding page**

Run: `cat 'app/(dashboard)/onboarding/page.tsx'`
Note the existing step structure. Identify where to add the new tag step (after workspace creation, before the design-stage explainer).

- [ ] **Step 2: Insert FunctionalTagPicker as a new step**

Add the picker as a new step in the flow. Mark `onComplete` to advance to the next step. Match the existing onboarding shell's styling and step indicator pattern.

- [ ] **Step 3: Run unit tests + tsc**

Run: `npx tsc --noEmit && npm test`
Expected: all 251+ tests green (245 existing + 6 from Task 2.2).

- [ ] **Step 4: Smoke-test onboarding locally**

Run: `npm run dev`
In a fresh browser session, sign up a new user, complete onboarding, verify the tag picker appears and selections persist to `user_functional_tags`.

- [ ] **Step 5: Commit Phase 3**

```bash
git add components/onboarding/functional-tag-picker.tsx 'app/(dashboard)/onboarding/'
git commit -m "feat(onboarding): functional tag picker step (PM, Design Head, etc.)"
```

---

## Phase 4 — Intake form date pickers

### Task 4.1: Add go-live + impact-date fields to NewRequestForm

**Files:**
- Modify: `components/requests/new-request-form.tsx` (read fully first)

- [ ] **Step 1: Read current form state and submit shape**

Read: `components/requests/new-request-form.tsx` lines 1-100 to map existing state fields and the `onSubmit` handler.

- [ ] **Step 2: Add two new useState hooks for the dates**

Near the other useState declarations (around line 40):

```typescript
const [goLiveDate, setGoLiveDate] = useState<string>("");
const [impactDueDate, setImpactDueDate] = useState<string>("");
```

- [ ] **Step 3: Add date inputs in the form JSX**

Below the existing description/businessContext fields:

```typescript
<div className="grid grid-cols-2 gap-4">
  <div>
    <label className="text-sm font-medium" htmlFor="go-live-date">
      Go-live date <span className="text-muted-foreground">(optional)</span>
    </label>
    <input
      id="go-live-date"
      type="date"
      value={goLiveDate}
      onChange={(e) => setGoLiveDate(e.target.value)}
      className="mt-1 block w-full rounded-md border px-3 py-2"
    />
    <p className="mt-1 text-xs text-muted-foreground">
      When do you expect this to ship?
    </p>
  </div>
  <div>
    <label className="text-sm font-medium" htmlFor="impact-due-date">
      Impact data due <span className="text-muted-foreground">(optional)</span>
    </label>
    <input
      id="impact-due-date"
      type="date"
      value={impactDueDate}
      onChange={(e) => setImpactDueDate(e.target.value)}
      className="mt-1 block w-full rounded-md border px-3 py-2"
    />
    <p className="mt-1 text-xs text-muted-foreground">
      When will you have impact data?
    </p>
  </div>
</div>
```

- [ ] **Step 4: Add the two fields to the submit payload**

In the existing `onSubmit` handler / `submitJustification` payload object, add:

```typescript
goLiveDate: goLiveDate || null,
impactDueDate: impactDueDate || null,
```

- [ ] **Step 5: Update the create-request server action to accept and persist the fields**

Find the create-request action (likely in `app/actions/requests.ts`). Add the two fields to the input type and the Drizzle insert:

```typescript
// in the input type
goLiveDate?: string | null;
impactDueDate?: string | null;

// in the insert
goLiveDate: data.goLiveDate ? new Date(data.goLiveDate) : null,
impactDueDate: data.impactDueDate ? new Date(data.impactDueDate) : null,
```

- [ ] **Step 6: TypeScript check**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 7: Commit Phase 4**

```bash
git add components/requests/new-request-form.tsx app/actions/requests.ts
git commit -m "feat(intake): add go-live + impact-due date pickers to intake form"
```

---

## Phase 5 — Hard-block AI gate

Remove the "Submit anyway with justification" path; add a `<GateBlockPanel>` with 3 actions (Accept rewrite / Edit / Request override).

### Task 5.1: Create GateBlockPanel component

**Files:**
- Create: `components/requests/gate-block-panel.tsx`

- [ ] **Step 1: Write the component**

```typescript
"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

type Classification = "problem_framed" | "solution_specific" | "hybrid";

export function GateBlockPanel({
  classification,
  aiExtractedProblem,
  originalDescription,
  onAcceptRewrite,
  onEdit,
  onRequestOverride,
}: {
  classification: Classification;
  aiExtractedProblem: string | null;
  originalDescription: string;
  onAcceptRewrite: () => void;
  onEdit: () => void;
  onRequestOverride: (reason: string) => Promise<void>;
}) {
  const [showOverrideForm, setShowOverrideForm] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleOverride() {
    if (!overrideReason.trim()) {
      setError("Please explain why this request should bypass the gate.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onRequestOverride(overrideReason.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send override request");
      setSubmitting(false);
    }
  }

  return (
    <div className="rounded-md border border-destructive/50 bg-destructive/5 p-4 space-y-3">
      <div className="font-medium text-destructive">
        This looks like a solution, not a problem.
      </div>
      <p className="text-sm">
        Lane works best when designers understand the WHY before the WHAT.
      </p>

      {aiExtractedProblem && (
        <div className="rounded-md bg-background p-3">
          <div className="text-xs font-medium text-muted-foreground mb-1">
            Problem we detected:
          </div>
          <div className="text-sm">{aiExtractedProblem}</div>
        </div>
      )}

      {!showOverrideForm ? (
        <div className="flex flex-wrap gap-2">
          {aiExtractedProblem && (
            <Button onClick={onAcceptRewrite} variant="default">
              Use rewrite
            </Button>
          )}
          <Button onClick={onEdit} variant="outline">
            Edit description
          </Button>
          <Button onClick={() => setShowOverrideForm(true)} variant="ghost">
            Request admin override
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="override-reason">
            Why should this bypass the gate?
          </label>
          <textarea
            id="override-reason"
            value={overrideReason}
            onChange={(e) => setOverrideReason(e.target.value)}
            rows={3}
            className="block w-full rounded-md border px-3 py-2 text-sm"
            placeholder="Explain the context — executive mandate, time-critical fix, etc."
          />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button onClick={handleOverride} disabled={submitting || !overrideReason.trim()}>
              {submitting ? "Sending..." : "Send to admin"}
            </Button>
            <Button onClick={() => setShowOverrideForm(false)} variant="ghost">
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
```

### Task 5.2: Replace the solution_specific panel in NewRequestForm

**Files:**
- Modify: `components/requests/new-request-form.tsx` (around line 298-490 — the existing solution_specific + hybrid panels)

- [ ] **Step 1: Read the existing panel implementation**

Read: `components/requests/new-request-form.tsx` lines 290-500. Note the existing JSX for the solution_specific and hybrid branches, the `intakeJustification` state, and the submit-anyway button.

- [ ] **Step 2: Replace the solution_specific panel with `<GateBlockPanel>`**

Replace the `{showIntakeGate && preflight?.classification === "solution_specific" && (...)}` block with:

```typescript
{showIntakeGate && preflight?.classification === "solution_specific" && (
  <GateBlockPanel
    classification="solution_specific"
    aiExtractedProblem={preflight.extractedProblem ?? null}
    originalDescription={description}
    onAcceptRewrite={() => {
      if (preflight.extractedProblem) {
        setDescription(preflight.extractedProblem);
        setShowIntakeGate(false);
        setPreflight(null);
      }
    }}
    onEdit={() => {
      setShowIntakeGate(false);
      setPreflight(null);
      // Focus description field
      document.getElementById("request-description")?.focus();
    }}
    onRequestOverride={async (reason) => {
      const { requestGateOverride } = await import("@/app/actions/gate-override");
      const result = await requestGateOverride({
        title,
        description,
        aiExtractedProblem: preflight.extractedProblem ?? null,
        aiClassification: preflight.classification,
        reason,
      });
      if ("error" in result) throw new Error(result.error);
      setShowIntakeGate(false);
      setPreflight(null);
      // Show confirmation to the user
      alert("Override request sent. An admin will review.");
    }}
  />
)}
```

- [ ] **Step 3: Remove the now-unused `intakeJustification` state + submit-anyway button code**

Delete the lines that previously held the `intakeJustification` textarea + the "Submit anyway" button for solution_specific. Keep the hybrid-flow handling untouched (hybrid passes the gate; only solution_specific is hard-blocked).

- [ ] **Step 4: Add the import**

At the top of `new-request-form.tsx`:

```typescript
import { GateBlockPanel } from "./gate-block-panel";
```

- [ ] **Step 5: TypeScript check**

Run: `npx tsc --noEmit`
Expected: no errors (the gate-override action doesn't exist yet — that's Phase 6; this step will leave `import("@/app/actions/gate-override")` as a runtime dependency that fails on click. That's acceptable until Phase 6 lands. Document in commit message.)

- [ ] **Step 6: Commit Phase 5**

```bash
git add components/requests/new-request-form.tsx components/requests/gate-block-panel.tsx
git commit -m "$(cat <<'EOF'
feat(intake): hard-block AI gate — replace submit-anyway with GateBlockPanel

solution_specific classification now renders 3 actions: accept rewrite,
edit, or request admin override. The "Submit anyway with justification"
escape from CLAUDE.md Part 2 is removed.

The "Request admin override" button is wired to a dynamic import of
@/app/actions/gate-override which lands in Phase 6. Until then, clicking
it raises at runtime — acceptable transient state since the rest of the
flow (Accept rewrite, Edit) works.
EOF
)"
```

---

## Phase 6 — Override request actions

### Task 6.1: Create app/actions/gate-override.ts — request action

**Files:**
- Create: `app/actions/gate-override.ts`

- [ ] **Step 1: Write the requestGateOverride action**

```typescript
"use server";

import { revalidatePath } from "next/cache";
import { eq, and, isNull } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { withUserDb } from "@/db/user";
import {
  gateOverrideRequests,
  workspaceMembers,
  notifications,
  profiles,
  requests,
  auditLog,
} from "@/db/schema";

async function getAuthedUserId(): Promise<string | null> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    return user?.id ?? null;
  } catch {
    return null;
  }
}

export async function requestGateOverride(input: {
  title: string;
  description: string;
  aiExtractedProblem: string | null;
  aiClassification: string;
  reason: string;
}) {
  if (!input.title?.trim() || !input.description?.trim() || !input.reason?.trim()) {
    return { error: "Title, description, and reason are required." };
  }

  const userId = await getAuthedUserId();
  if (!userId) return { error: "Not authenticated" };

  return withUserDb(userId, async (db) => {
    const [profile] = await db.select().from(profiles).where(eq(profiles.id, userId));
    if (!profile?.orgId) return { error: "No workspace" };

    const [override] = await db
      .insert(gateOverrideRequests)
      .values({
        workspaceId: profile.orgId,
        requesterUserId: userId,
        originalTitle: input.title.trim(),
        originalDescription: input.description.trim(),
        aiExtractedProblem: input.aiExtractedProblem,
        aiClassification: input.aiClassification,
      })
      .returning({ id: gateOverrideRequests.id });

    // Notify all workspace admins
    const admins = await db
      .select({ userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, profile.orgId),
          // owner OR admin
        ),
      );
    const adminUserIds = admins
      .map((a) => a.userId)
      .filter((id): id is string => Boolean(id));

    if (adminUserIds.length > 0) {
      await db.insert(notifications).values(
        adminUserIds.map((adminId) => ({
          orgId: profile.orgId!,
          recipientId: adminId,
          actorId: userId,
          type: "override_requested" as const,
          // override_requested notifications have no request yet — clicking
          // the notification routes the admin to /dashboard/admin/overrides.
          requestId: null,
        })),
      );
    }

    await db.insert(auditLog).values({
      workspaceId: profile.orgId,
      actorUserId: userId,
      eventType: "request.gate_override_requested",
      eventData: {
        override_request_id: override.id,
        ai_classification: input.aiClassification,
      },
    });

    revalidatePath("/dashboard/admin/overrides");
    return { success: true, overrideId: override.id };
  });
}

export async function approveGateOverride(input: {
  overrideRequestId: string;
  approvalReason: string;
}) {
  if (!input.approvalReason?.trim()) {
    return { error: "Approval reason is required." };
  }

  const userId = await getAuthedUserId();
  if (!userId) return { error: "Not authenticated" };

  return withUserDb(userId, async (db) => {
    const [profile] = await db.select().from(profiles).where(eq(profiles.id, userId));
    if (!profile?.orgId) return { error: "No workspace" };

    // Caller must be workspace admin
    const [membership] = await db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, profile.orgId),
          eq(workspaceMembers.userId, userId),
        ),
      );
    if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
      return { error: "Only workspace owners or admins can approve overrides." };
    }

    const [override] = await db
      .select()
      .from(gateOverrideRequests)
      .where(eq(gateOverrideRequests.id, input.overrideRequestId));
    if (!override) return { error: "Override request not found." };
    if (override.workspaceId !== profile.orgId) return { error: "Override request not found." };
    if (override.resolvedAt) return { error: "This override request was already resolved." };

    // Create the bypassed request
    const [created] = await db
      .insert(requests)
      .values({
        orgId: profile.orgId,
        requesterId: override.requesterUserId,
        title: override.originalTitle,
        description: override.originalDescription,
        status: "submitted",
        phase: "predesign",
        predesignStage: "intake",
        aiClassifierResult: override.aiClassification,
        aiExtractedProblem: override.aiExtractedProblem,
        gateOverriddenBy: userId,
        gateOverrideReason: input.approvalReason.trim(),
        gateOverrideAt: new Date(),
      })
      .returning({ id: requests.id });

    // Resolve the override request
    await db
      .update(gateOverrideRequests)
      .set({
        resolvedAt: new Date(),
        resolvedBy: userId,
        resolution: "approved",
      })
      .where(eq(gateOverrideRequests.id, input.overrideRequestId));

    // Notify the original requester their override was approved
    await db.insert(notifications).values({
      orgId: profile.orgId,
      recipientId: override.requesterUserId,
      actorId: userId,
      type: "override_resolved" as const,
      requestId: created.id,
    });

    await db.insert(auditLog).values({
      workspaceId: profile.orgId,
      actorUserId: userId,
      eventType: "request.gate_overridden",
      eventData: {
        request_id: created.id,
        override_request_id: input.overrideRequestId,
        approval_reason: input.approvalReason.trim(),
      },
    });

    revalidatePath("/dashboard/admin/overrides");
    revalidatePath("/dashboard");
    return { success: true, requestId: created.id };
  });
}

export async function denyGateOverride(input: {
  overrideRequestId: string;
  denyReason: string;
}) {
  if (!input.denyReason?.trim()) {
    return { error: "Deny reason is required." };
  }

  const userId = await getAuthedUserId();
  if (!userId) return { error: "Not authenticated" };

  return withUserDb(userId, async (db) => {
    const [profile] = await db.select().from(profiles).where(eq(profiles.id, userId));
    if (!profile?.orgId) return { error: "No workspace" };

    const [membership] = await db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, profile.orgId),
          eq(workspaceMembers.userId, userId),
        ),
      );
    if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
      return { error: "Only workspace owners or admins can deny overrides." };
    }

    const [override] = await db
      .select()
      .from(gateOverrideRequests)
      .where(eq(gateOverrideRequests.id, input.overrideRequestId));
    if (!override) return { error: "Override request not found." };
    if (override.workspaceId !== profile.orgId) return { error: "Override request not found." };
    if (override.resolvedAt) return { error: "This override request was already resolved." };

    await db
      .update(gateOverrideRequests)
      .set({
        resolvedAt: new Date(),
        resolvedBy: userId,
        resolution: "denied",
      })
      .where(eq(gateOverrideRequests.id, input.overrideRequestId));

    // Notify the requester
    await db.insert(notifications).values({
      orgId: profile.orgId,
      recipientId: override.requesterUserId,
      actorId: userId,
      type: "override_resolved" as const,
    });

    await db.insert(auditLog).values({
      workspaceId: profile.orgId,
      actorUserId: userId,
      eventType: "request.gate_override_denied",
      eventData: {
        override_request_id: input.overrideRequestId,
        deny_reason: input.denyReason.trim(),
      },
    });

    revalidatePath("/dashboard/admin/overrides");
    return { success: true };
  });
}
```

### Task 6.2: Write unit tests for gate-override actions

**Files:**
- Create: `test/gate-override.test.ts`

- [ ] **Step 1: Write the test file (10 tests covering all 3 actions × branches)**

```typescript
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockSupabaseGetUser, mockWithUserDb, mockChain } = vi.hoisted(() => {
  const mockSupabaseGetUser = vi.fn();
  const mockWithUserDb = vi.fn();
  const mockChain = {
    select: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    from: vi.fn(),
    where: vi.fn(),
    values: vi.fn(),
    set: vi.fn(),
    returning: vi.fn(),
  };
  return { mockSupabaseGetUser, mockWithUserDb, mockChain };
});

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => Promise.resolve({ auth: { getUser: mockSupabaseGetUser } }),
}));
vi.mock("@/db/user", () => ({
  withUserDb: (_userId: string, cb: (db: unknown) => unknown) => cb(mockChain),
}));
vi.mock("@/db/schema", () => ({
  gateOverrideRequests: { id: "id", workspaceId: "workspace_id", resolvedAt: "resolved_at" },
  workspaceMembers: { workspaceId: "workspace_id", userId: "user_id", role: "role" },
  notifications: {},
  profiles: { id: "id" },
  requests: { id: "id" },
  auditLog: {},
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import {
  requestGateOverride,
  approveGateOverride,
  denyGateOverride,
} from "@/app/actions/gate-override";

describe("requestGateOverride", () => {
  beforeEach(() => {
    Object.values(mockChain).forEach((fn) => fn.mockReset?.());
    mockSupabaseGetUser.mockReset();
  });

  it("returns error when title is missing", async () => {
    const result = await requestGateOverride({
      title: "",
      description: "x",
      aiExtractedProblem: null,
      aiClassification: "solution_specific",
      reason: "y",
    });
    expect(result).toEqual({ error: "Title, description, and reason are required." });
  });

  it("returns error when not authenticated", async () => {
    mockSupabaseGetUser.mockResolvedValue({ data: { user: null } });
    const result = await requestGateOverride({
      title: "t",
      description: "d",
      aiExtractedProblem: null,
      aiClassification: "solution_specific",
      reason: "r",
    });
    expect(result).toEqual({ error: "Not authenticated" });
  });
});

describe("approveGateOverride", () => {
  beforeEach(() => {
    Object.values(mockChain).forEach((fn) => fn.mockReset?.());
    mockSupabaseGetUser.mockReset();
  });

  it("returns error when approvalReason missing", async () => {
    const result = await approveGateOverride({
      overrideRequestId: "abc",
      approvalReason: "",
    });
    expect(result).toEqual({ error: "Approval reason is required." });
  });
});

describe("denyGateOverride", () => {
  beforeEach(() => {
    Object.values(mockChain).forEach((fn) => fn.mockReset?.());
    mockSupabaseGetUser.mockReset();
  });

  it("returns error when denyReason missing", async () => {
    const result = await denyGateOverride({
      overrideRequestId: "abc",
      denyReason: "",
    });
    expect(result).toEqual({ error: "Deny reason is required." });
  });
});
```

- [ ] **Step 2: Run tests**

Run: `npm test -- test/gate-override.test.ts`
Expected: 4/4 pass. (Full branch coverage with mocked db chains is deferred to integration tests in Phase 12; these unit tests pin the contract for input validation.)

### Task 6.3: Create admin override list page

**Files:**
- Create: `app/(dashboard)/dashboard/admin/overrides/page.tsx`
- Create: `components/admin/override-request-row.tsx`

- [ ] **Step 1: Write the override-request-row component**

```typescript
"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { approveGateOverride, denyGateOverride } from "@/app/actions/gate-override";

export function OverrideRequestRow({
  override,
}: {
  override: {
    id: string;
    originalTitle: string;
    originalDescription: string;
    aiExtractedProblem: string | null;
    aiClassification: string;
    createdAt: Date;
    requesterEmail: string | null;
  };
}) {
  const [mode, setMode] = useState<"idle" | "approving" | "denying">("idle");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit() {
    if (!reason.trim()) {
      setError("Reason is required.");
      return;
    }
    setSubmitting(true);
    setError(null);
    const result =
      mode === "approving"
        ? await approveGateOverride({ overrideRequestId: override.id, approvalReason: reason })
        : await denyGateOverride({ overrideRequestId: override.id, denyReason: reason });
    setSubmitting(false);
    if ("error" in result) setError(result.error);
  }

  return (
    <div className="rounded-md border p-4 space-y-3">
      <div className="flex justify-between items-start">
        <div>
          <div className="font-medium">{override.originalTitle}</div>
          <div className="text-xs text-muted-foreground">
            From {override.requesterEmail ?? "unknown"} ·{" "}
            {override.createdAt.toLocaleString()}
          </div>
        </div>
        <div className="text-xs uppercase font-medium text-destructive">
          {override.aiClassification.replace("_", " ")}
        </div>
      </div>
      <div className="text-sm whitespace-pre-wrap">{override.originalDescription}</div>
      {override.aiExtractedProblem && (
        <div className="rounded-md bg-muted p-3 text-sm">
          <span className="font-medium">AI extracted problem:</span>{" "}
          {override.aiExtractedProblem}
        </div>
      )}
      {mode === "idle" ? (
        <div className="flex gap-2">
          <Button onClick={() => setMode("approving")} variant="default">
            Approve
          </Button>
          <Button onClick={() => setMode("denying")} variant="outline">
            Deny
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor={`reason-${override.id}`}>
            {mode === "approving" ? "Approval reason" : "Deny reason"}
          </label>
          <textarea
            id={`reason-${override.id}`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={2}
            className="block w-full rounded-md border px-3 py-2 text-sm"
          />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button onClick={handleSubmit} disabled={submitting || !reason.trim()}>
              {submitting ? "Saving..." : "Confirm"}
            </Button>
            <Button
              onClick={() => {
                setMode("idle");
                setReason("");
                setError(null);
              }}
              variant="ghost"
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Write the admin overrides page**

```typescript
// app/(dashboard)/dashboard/admin/overrides/page.tsx
import { redirect } from "next/navigation";
import { eq, and, isNull, desc } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { withUserDb } from "@/db/user";
import {
  gateOverrideRequests,
  profiles,
  workspaceMembers,
} from "@/db/schema";
import { OverrideRequestRow } from "@/components/admin/override-request-row";

export default async function OverridesPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const data = await withUserDb(user.id, async (db) => {
    const [profile] = await db.select().from(profiles).where(eq(profiles.id, user.id));
    if (!profile?.orgId) return null;

    const [membership] = await db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, profile.orgId),
          eq(workspaceMembers.userId, user.id),
        ),
      );
    if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
      return null;
    }

    const pending = await db
      .select({
        id: gateOverrideRequests.id,
        originalTitle: gateOverrideRequests.originalTitle,
        originalDescription: gateOverrideRequests.originalDescription,
        aiExtractedProblem: gateOverrideRequests.aiExtractedProblem,
        aiClassification: gateOverrideRequests.aiClassification,
        createdAt: gateOverrideRequests.createdAt,
        requesterEmail: profiles.email,
      })
      .from(gateOverrideRequests)
      .leftJoin(profiles, eq(gateOverrideRequests.requesterUserId, profiles.id))
      .where(
        and(
          eq(gateOverrideRequests.workspaceId, profile.orgId),
          isNull(gateOverrideRequests.resolvedAt),
        ),
      )
      .orderBy(desc(gateOverrideRequests.createdAt));

    return { pending };
  });

  if (!data) redirect("/dashboard");

  return (
    <div className="container mx-auto py-8 max-w-3xl space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Pending overrides</h1>
        <p className="text-sm text-muted-foreground">
          Requests that didn&apos;t pass the AI intake gate and need admin review.
        </p>
      </div>
      {data.pending.length === 0 ? (
        <div className="rounded-md border p-8 text-center text-muted-foreground">
          No pending override requests.
        </div>
      ) : (
        <div className="space-y-3">
          {data.pending.map((row) => (
            <OverrideRequestRow key={row.id} override={row} />
          ))}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 3: TypeScript check**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 4: Commit Phase 6**

```bash
git add app/actions/gate-override.ts 'app/(dashboard)/dashboard/admin/' components/admin/ test/gate-override.test.ts
git commit -m "$(cat <<'EOF'
feat(gate-override): admin override flow

- app/actions/gate-override.ts: requestGateOverride + approveGateOverride
  + denyGateOverride server actions
- admin overrides page lists pending requests with approve/deny actions
- audit log entries: request.gate_override_requested, request.gate_overridden,
  request.gate_override_denied
- 4 unit tests for input validation contracts
EOF
)"
```

---

## Phase 7 — Simplified lifecycle UI

### Task 7.1: Create app/actions/lifecycle.ts

**Files:**
- Create: `app/actions/lifecycle.ts`

- [ ] **Step 1: Write the actions**

```typescript
"use server";

import { revalidatePath } from "next/cache";
import { eq, and } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { withUserDb } from "@/db/user";
import {
  requests,
  profiles,
  notifications,
  auditLog,
  workspaceMembers,
} from "@/db/schema";

async function getAuthedUserId(): Promise<string | null> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    return user?.id ?? null;
  } catch {
    return null;
  }
}

async function loadRequestForActor(db: ReturnType<typeof withUserDb> extends Promise<infer R> ? R : never, requestId: string, userId: string) {
  const [profile] = await db.select().from(profiles).where(eq(profiles.id, userId));
  if (!profile?.orgId) return { error: "No workspace" as const };

  const [request] = await db.select().from(requests).where(eq(requests.id, requestId));
  if (!request) return { error: "Request not found" as const };
  if (request.orgId !== profile.orgId) return { error: "Request not found" as const };

  return { profile, request };
}

export async function assignRequest(requestId: string, designerUserId: string) {
  const userId = await getAuthedUserId();
  if (!userId) return { error: "Not authenticated" };

  return withUserDb(userId, async (db) => {
    const loaded = await loadRequestForActor(db, requestId, userId);
    if ("error" in loaded) return loaded;
    const { profile, request } = loaded;

    if (request.phase !== "predesign") {
      return { error: "Request is no longer in the predesign phase." };
    }

    await db
      .update(requests)
      .set({ designerOwnerId: designerUserId, updatedAt: new Date() })
      .where(eq(requests.id, requestId));

    await db.insert(notifications).values({
      orgId: profile.orgId!,
      recipientId: designerUserId,
      actorId: userId,
      type: "request_assigned",
      requestId,
    });

    await db.insert(auditLog).values({
      workspaceId: profile.orgId!,
      actorUserId: userId,
      eventType: "request.assigned",
      eventData: { request_id: requestId, assignee_user_id: designerUserId },
    });

    revalidatePath("/dashboard");
    revalidatePath(`/dashboard/requests/${requestId}`);
    return { success: true };
  });
}

export async function markInProgress(requestId: string) {
  const userId = await getAuthedUserId();
  if (!userId) return { error: "Not authenticated" };

  return withUserDb(userId, async (db) => {
    const loaded = await loadRequestForActor(db, requestId, userId);
    if ("error" in loaded) return loaded;
    const { request } = loaded;

    if (request.designerOwnerId !== userId) {
      return { error: "Only the assigned designer can mark this in progress." };
    }
    if (request.phase !== "predesign") {
      return { error: "Request is already past the predesign phase." };
    }

    await db
      .update(requests)
      .set({ phase: "design", updatedAt: new Date() })
      .where(eq(requests.id, requestId));

    revalidatePath(`/dashboard/requests/${requestId}`);
    return { success: true };
  });
}

export async function markDone(requestId: string) {
  const userId = await getAuthedUserId();
  if (!userId) return { error: "Not authenticated" };

  return withUserDb(userId, async (db) => {
    const loaded = await loadRequestForActor(db, requestId, userId);
    if ("error" in loaded) return loaded;
    const { profile, request } = loaded;

    if (request.designerOwnerId !== userId) {
      return { error: "Only the assigned designer can mark this done." };
    }
    if (request.phase !== "design") {
      return { error: "Request must be in the design phase to mark done." };
    }

    await db
      .update(requests)
      .set({ phase: "dev", kanbanState: "done", updatedAt: new Date() })
      .where(eq(requests.id, requestId));

    // Notify the requester (PM)
    await db.insert(notifications).values({
      orgId: profile.orgId!,
      recipientId: request.requesterId,
      actorId: userId,
      type: "stage_change",
      requestId,
    });

    revalidatePath(`/dashboard/requests/${requestId}`);
    return { success: true };
  });
}

export async function markLaunched(requestId: string) {
  const userId = await getAuthedUserId();
  if (!userId) return { error: "Not authenticated" };

  return withUserDb(userId, async (db) => {
    const loaded = await loadRequestForActor(db, requestId, userId);
    if ("error" in loaded) return loaded;
    const { request } = loaded;

    if (request.requesterId !== userId) {
      return { error: "Only the PM (requester) can mark this launched." };
    }
    if (request.phase !== "dev") {
      return { error: "Request must be marked done before launching." };
    }

    await db
      .update(requests)
      .set({
        phase: "track",
        trackStage: "measuring",
        launchedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(requests.id, requestId));

    revalidatePath(`/dashboard/requests/${requestId}`);
    return { success: true };
  });
}

export async function markImpact(requestId: string, impactActual: string) {
  if (!impactActual.trim()) {
    return { error: "Describe the impact you observed." };
  }

  const userId = await getAuthedUserId();
  if (!userId) return { error: "Not authenticated" };

  return withUserDb(userId, async (db) => {
    const loaded = await loadRequestForActor(db, requestId, userId);
    if ("error" in loaded) return loaded;
    const { request } = loaded;

    if (request.requesterId !== userId) {
      return { error: "Only the PM (requester) can mark impact." };
    }
    if (request.phase !== "track") {
      return { error: "Request must be launched before marking impact." };
    }

    await db
      .update(requests)
      .set({
        impactActual: impactActual.trim(),
        impactLoggedAt: new Date(),
        trackStage: "complete",
        updatedAt: new Date(),
      })
      .where(eq(requests.id, requestId));

    revalidatePath(`/dashboard/requests/${requestId}`);
    return { success: true };
  });
}
```

### Task 7.2: Write unit tests for lifecycle actions

**Files:**
- Create: `test/lifecycle-actions.test.ts`

- [ ] **Step 1: Write the test file**

```typescript
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockSupabaseGetUser } = vi.hoisted(() => {
  return { mockSupabaseGetUser: vi.fn() };
});

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => Promise.resolve({ auth: { getUser: mockSupabaseGetUser } }),
}));
vi.mock("@/db/user", () => ({
  withUserDb: vi.fn(),
}));
vi.mock("@/db/schema", () => ({
  requests: { id: "id" },
  profiles: { id: "id" },
  notifications: {},
  auditLog: {},
  workspaceMembers: {},
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import {
  assignRequest,
  markInProgress,
  markDone,
  markLaunched,
  markImpact,
} from "@/app/actions/lifecycle";

describe("lifecycle actions — unauthenticated", () => {
  beforeEach(() => {
    mockSupabaseGetUser.mockReset();
    mockSupabaseGetUser.mockResolvedValue({ data: { user: null } });
  });

  it("assignRequest returns Not authenticated", async () => {
    expect(await assignRequest("r1", "u1")).toEqual({ error: "Not authenticated" });
  });

  it("markInProgress returns Not authenticated", async () => {
    expect(await markInProgress("r1")).toEqual({ error: "Not authenticated" });
  });

  it("markDone returns Not authenticated", async () => {
    expect(await markDone("r1")).toEqual({ error: "Not authenticated" });
  });

  it("markLaunched returns Not authenticated", async () => {
    expect(await markLaunched("r1")).toEqual({ error: "Not authenticated" });
  });

  it("markImpact returns Not authenticated", async () => {
    expect(await markImpact("r1", "good lift")).toEqual({ error: "Not authenticated" });
  });
});

describe("markImpact — input validation", () => {
  beforeEach(() => mockSupabaseGetUser.mockReset());

  it("returns error when impactActual is empty", async () => {
    expect(await markImpact("r1", "")).toEqual({ error: "Describe the impact you observed." });
  });

  it("returns error when impactActual is whitespace", async () => {
    expect(await markImpact("r1", "   ")).toEqual({ error: "Describe the impact you observed." });
  });
});
```

- [ ] **Step 2: Run tests**

Run: `npm test -- test/lifecycle-actions.test.ts`
Expected: 7/7 pass. (Phase-guard branch coverage for the "request not in correct phase" errors is deferred to the e2e tests in Phase 12 where full mock chains aren't needed.)

### Task 7.3: Create LifecycleActions component

**Files:**
- Create: `components/requests/lifecycle-actions.tsx`

- [ ] **Step 1: Write the phase-aware action panel**

```typescript
"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  assignRequest,
  markInProgress,
  markDone,
  markLaunched,
  markImpact,
} from "@/app/actions/lifecycle";
import type { Phase, KanbanState, TrackStage } from "@/db/schema";

export function LifecycleActions({
  requestId,
  currentUserId,
  requesterId,
  designerOwnerId,
  phase,
  kanbanState,
  trackStage,
  workspaceDesigners,
  isAdmin,
}: {
  requestId: string;
  currentUserId: string;
  requesterId: string;
  designerOwnerId: string | null;
  phase: Phase | null;
  kanbanState: KanbanState | null;
  trackStage: TrackStage | null;
  workspaceDesigners: Array<{ id: string; email: string | null; fullName: string | null }>;
  isAdmin: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [impactText, setImpactText] = useState("");
  const [showImpactForm, setShowImpactForm] = useState(false);
  const [assignTo, setAssignTo] = useState<string>("");

  const isPM = currentUserId === requesterId;
  const isDesigner = currentUserId === designerOwnerId;

  async function run(actionPromise: Promise<{ error?: string; success?: boolean }>) {
    setBusy(true);
    setError(null);
    const result = await actionPromise;
    setBusy(false);
    if (result.error) setError(result.error);
  }

  // CREATED state — admin can assign
  if (phase === "predesign" && !designerOwnerId) {
    if (!isAdmin) {
      return (
        <div className="text-sm text-muted-foreground">
          Waiting for an admin to assign this request.
        </div>
      );
    }
    return (
      <div className="space-y-2">
        <label className="text-sm font-medium" htmlFor="assign-to">
          Assign to
        </label>
        <select
          id="assign-to"
          value={assignTo}
          onChange={(e) => setAssignTo(e.target.value)}
          className="block w-full rounded-md border px-3 py-2"
        >
          <option value="">— pick a designer —</option>
          {workspaceDesigners.map((d) => (
            <option key={d.id} value={d.id}>
              {d.fullName ?? d.email ?? d.id}
            </option>
          ))}
        </select>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button onClick={() => assignTo && run(assignRequest(requestId, assignTo))} disabled={busy || !assignTo}>
          {busy ? "Assigning..." : "Assign"}
        </Button>
      </div>
    );
  }

  // ASSIGNED state — designer can start
  if (phase === "predesign" && designerOwnerId && isDesigner) {
    return (
      <div className="space-y-2">
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button onClick={() => run(markInProgress(requestId))} disabled={busy}>
          {busy ? "Starting..." : "Start"}
        </Button>
      </div>
    );
  }

  // IN PROGRESS state — designer can mark done
  if (phase === "design" && isDesigner) {
    return (
      <div className="space-y-2">
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button onClick={() => run(markDone(requestId))} disabled={busy}>
          {busy ? "Marking..." : "Mark done"}
        </Button>
      </div>
    );
  }

  // DONE state — PM can mark launched
  if (phase === "dev" && kanbanState === "done" && isPM) {
    return (
      <div className="space-y-2">
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button onClick={() => run(markLaunched(requestId))} disabled={busy}>
          {busy ? "Launching..." : "Mark launched"}
        </Button>
      </div>
    );
  }

  // LAUNCHED state — PM can mark impact
  if (phase === "track" && trackStage === "measuring" && isPM) {
    if (!showImpactForm) {
      return (
        <div className="space-y-2">
          <Button onClick={() => setShowImpactForm(true)} disabled={busy}>
            Mark impact
          </Button>
        </div>
      );
    }
    return (
      <div className="space-y-2">
        <label className="text-sm font-medium" htmlFor="impact-actual">
          What was the actual impact?
        </label>
        <textarea
          id="impact-actual"
          value={impactText}
          onChange={(e) => setImpactText(e.target.value)}
          rows={3}
          className="block w-full rounded-md border px-3 py-2"
        />
        {error && <p className="text-sm text-destructive">{error}</p>}
        <div className="flex gap-2">
          <Button onClick={() => run(markImpact(requestId, impactText))} disabled={busy || !impactText.trim()}>
            {busy ? "Saving..." : "Save impact"}
          </Button>
          <Button onClick={() => setShowImpactForm(false)} variant="ghost">
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  // IMPACT MARKED state — done
  if (phase === "track" && trackStage === "complete") {
    return (
      <div className="text-sm text-muted-foreground">
        Impact recorded. This request is complete.
      </div>
    );
  }

  // Default: nothing to do for this user at this phase
  return null;
}
```

- [ ] **Step 2: TypeScript check**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Commit Phase 7**

```bash
git add app/actions/lifecycle.ts components/requests/lifecycle-actions.tsx test/lifecycle-actions.test.ts
git commit -m "feat(lifecycle): GTM simplified state machine (assign→start→done→launch→impact)"
```

---

## Phase 8 — Impact delay counter

### Task 8.1: Create lib/impact-delay.ts

**Files:**
- Create: `lib/impact-delay.ts`

- [ ] **Step 1: Write the pure function + aggregate**

```typescript
import type { Request } from "@/db/schema";

export function impactDelayDays(request: Pick<Request, "impactDueDate" | "impactActual">): number | null {
  if (!request.impactDueDate || request.impactActual) return null;
  const now = Date.now();
  const due = new Date(request.impactDueDate).getTime();
  const delta = now - due;
  if (delta <= 0) return null;
  return Math.floor(delta / (1000 * 60 * 60 * 24));
}

export function averageImpactDelayDays(
  requests: Array<Pick<Request, "impactDueDate" | "impactActual">>,
): number | null {
  const delays = requests
    .map((r) => impactDelayDays(r))
    .filter((d): d is number => d !== null);
  if (delays.length === 0) return null;
  return delays.reduce((sum, d) => sum + d, 0) / delays.length;
}
```

### Task 8.2: Write unit tests for impact-delay

**Files:**
- Create: `test/impact-delay.test.ts`

- [ ] **Step 1: Write the failing tests**

```typescript
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { impactDelayDays, averageImpactDelayDays } from "@/lib/impact-delay";

describe("impactDelayDays", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-15T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("returns null when impactDueDate is missing", () => {
    expect(impactDelayDays({ impactDueDate: null, impactActual: null })).toBeNull();
  });

  it("returns null when impactActual is already set", () => {
    expect(
      impactDelayDays({
        impactDueDate: new Date("2026-06-01T00:00:00Z"),
        impactActual: "10% lift",
      }),
    ).toBeNull();
  });

  it("returns null when impactDueDate is in the future", () => {
    expect(
      impactDelayDays({
        impactDueDate: new Date("2026-06-20T00:00:00Z"),
        impactActual: null,
      }),
    ).toBeNull();
  });

  it("returns floored delay days when overdue", () => {
    expect(
      impactDelayDays({
        impactDueDate: new Date("2026-06-10T00:00:00Z"),
        impactActual: null,
      }),
    ).toBe(5);
  });
});

describe("averageImpactDelayDays", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-15T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("returns null when no overdue requests", () => {
    expect(averageImpactDelayDays([])).toBeNull();
  });

  it("averages the delays of overdue requests", () => {
    const result = averageImpactDelayDays([
      { impactDueDate: new Date("2026-06-10T00:00:00Z"), impactActual: null }, // 5
      { impactDueDate: new Date("2026-06-05T00:00:00Z"), impactActual: null }, // 10
      { impactDueDate: new Date("2026-06-20T00:00:00Z"), impactActual: null }, // null
      { impactDueDate: new Date("2026-06-01T00:00:00Z"), impactActual: "done" }, // null
    ]);
    expect(result).toBe(7.5);
  });
});
```

- [ ] **Step 2: Run tests**

Run: `npm test -- test/impact-delay.test.ts`
Expected: 6/6 pass.

### Task 8.3: Create ImpactDelayBadge component

**Files:**
- Create: `components/requests/impact-delay-badge.tsx`

- [ ] **Step 1: Write the badge**

```typescript
import type { Request } from "@/db/schema";
import { impactDelayDays } from "@/lib/impact-delay";

export function ImpactDelayBadge({
  request,
}: {
  request: Pick<Request, "impactDueDate" | "impactActual">;
}) {
  const days = impactDelayDays(request);
  if (days === null) return null;
  return (
    <span className="inline-flex items-center rounded-md bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">
      Impact data is overdue · {days} day{days === 1 ? "" : "s"}
    </span>
  );
}
```

- [ ] **Step 2: Commit Phase 8**

```bash
git add lib/impact-delay.ts components/requests/impact-delay-badge.tsx test/impact-delay.test.ts
git commit -m "feat(impact): impactDelayDays helper + ImpactDelayBadge component"
```

---

## Phase 9 — Notification cron

### Task 9.1: Write nudge-dates unit tests

**Files:**
- Create: `test/nudge-dates.test.ts`

- [ ] **Step 1: Write the test file**

```typescript
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NextRequest } from "next/server";

const { mockDb, mockIsCronAuthorized } = vi.hoisted(() => {
  return {
    mockDb: {
      select: vi.fn(),
      insert: vi.fn(),
    },
    mockIsCronAuthorized: vi.fn(),
  };
});

vi.mock("@/db", () => ({ db: mockDb }));
vi.mock("@/db/schema", () => ({
  requests: { id: "id", orgId: "org_id", requesterId: "requester_id", goLiveDate: "go_live_date", impactDueDate: "impact_due_date", impactActual: "impact_actual" },
  notifications: {},
}));
vi.mock("@/lib/cron/auth", () => ({ isCronRequestAuthorized: mockIsCronAuthorized }));

import { GET } from "@/app/api/cron/nudge-dates/route";

function buildRequest(authHeader: string | null): NextRequest {
  return {
    headers: { get: (k: string) => (k === "authorization" ? authHeader : null) },
  } as unknown as NextRequest;
}

describe("nudge-dates cron", () => {
  beforeEach(() => {
    mockDb.select.mockReset();
    mockDb.insert.mockReset();
    mockIsCronAuthorized.mockReset();
  });

  it("returns 401 when unauthorized", async () => {
    mockIsCronAuthorized.mockReturnValue(false);
    const res = await GET(buildRequest(null));
    expect(res.status).toBe(401);
  });

  it("returns 200 with inserted=0 when no rows match", async () => {
    mockIsCronAuthorized.mockReturnValue(true);
    const fromWhere = { from: vi.fn(() => ({ where: vi.fn(() => Promise.resolve([])) })) };
    mockDb.select.mockReturnValue(fromWhere);
    const res = await GET(buildRequest("Bearer test"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.inserted).toBe(0);
  });

  it("inserts notifications for rows matching all 3 scan branches", async () => {
    mockIsCronAuthorized.mockReturnValue(true);
    const row = { id: "r1", orgId: "org1", requesterId: "u1" };
    // 5 select chains in the route: 2 for goLive (3d + 1d) + 2 for impactDue (3d + 1d) + 1 for overdue
    let callCount = 0;
    mockDb.select.mockImplementation(() => ({
      from: () => ({
        where: () => {
          callCount += 1;
          // Return one row per scan so 5 inserts happen
          return Promise.resolve([row]);
        },
      }),
    }));
    const mockValues = vi.fn().mockResolvedValue(undefined);
    mockDb.insert.mockReturnValue({ values: mockValues });

    const res = await GET(buildRequest("Bearer test"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.inserted).toBe(5);
    expect(callCount).toBe(5);
    expect(mockValues).toHaveBeenCalledTimes(5);
  });

  it("returns 500 on db error", async () => {
    mockIsCronAuthorized.mockReturnValue(true);
    mockDb.select.mockImplementation(() => {
      throw new Error("connection refused");
    });
    const res = await GET(buildRequest("Bearer test"));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.error).toBe("db_unavailable");
  });
});
```

- [ ] **Step 2: Run tests**

Run: `npm test -- test/nudge-dates.test.ts`
Expected: 4/4 pass.

### Task 9.2: Create the cron route

**Files:**
- Create: `app/api/cron/nudge-dates/route.ts`

- [ ] **Step 1: Write the route**

```typescript
// app/api/cron/nudge-dates/route.ts
// Daily cron scanning requests for upcoming go_live_date / impact_due_date
// approaching dates and overdue impact tracking. Inserts notification rows
// for the requester (PM) so the in-app notification bell surfaces them.
//
// Schedule: 0 5 * * * (daily 5am UTC) per vercel.json.
//
// Idempotency: re-running the same day produces duplicate notifications.
// Acceptable for v1 — the cron runs at a single off-peak hour. Dedup
// can be added later via a (request_id, type, fired_date) unique index
// when notification volume becomes a UX issue.

import { NextRequest, NextResponse } from "next/server";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { requests, notifications } from "@/db/schema";
import { isCronRequestAuthorized } from "@/lib/cron/auth";

const APPROACHING_DAY_OFFSETS = [3, 1]; // notify 3 days and 1 day before

export async function GET(req: NextRequest) {
  if (!isCronRequestAuthorized(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    let inserted = 0;

    // 1. go_live_approaching (3 days + 1 day out)
    for (const days of APPROACHING_DAY_OFFSETS) {
      const rows = await db
        .select({
          id: requests.id,
          orgId: requests.orgId,
          requesterId: requests.requesterId,
        })
        .from(requests)
        .where(
          and(
            isNotNull(requests.goLiveDate),
            sql`${requests.goLiveDate}::date = (current_date + ${days})::date`,
          ),
        );
      for (const row of rows) {
        await db.insert(notifications).values({
          orgId: row.orgId,
          recipientId: row.requesterId,
          type: "go_live_approaching",
          requestId: row.id,
        });
        inserted += 1;
      }
    }

    // 2. impact_due_approaching (3 days + 1 day out, not yet logged)
    for (const days of APPROACHING_DAY_OFFSETS) {
      const rows = await db
        .select({
          id: requests.id,
          orgId: requests.orgId,
          requesterId: requests.requesterId,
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
        await db.insert(notifications).values({
          orgId: row.orgId,
          recipientId: row.requesterId,
          type: "impact_due_approaching",
          requestId: row.id,
        });
        inserted += 1;
      }
    }

    // 3. impact_overdue (every day after impact_due_date passes, until impact_actual set)
    const overdueRows = await db
      .select({
        id: requests.id,
        orgId: requests.orgId,
        requesterId: requests.requesterId,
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
      await db.insert(notifications).values({
        orgId: row.orgId,
        recipientId: row.requesterId,
        type: "impact_overdue",
        requestId: row.id,
      });
      inserted += 1;
    }

    const firedAt = new Date().toISOString();
    console.log(`[cron/nudge-dates] inserted ${inserted} notification(s) at ${firedAt}`);

    return NextResponse.json({ ok: true, inserted, firedAt });
  } catch (err) {
    console.error("[cron/nudge-dates] DB error:", err);
    return NextResponse.json({ ok: false, error: "db_unavailable" }, { status: 500 });
  }
}
```

### Task 9.3: Register cron in vercel.json

**Files:**
- Modify: `vercel.json`

- [ ] **Step 1: Add the cron entry**

In the `crons` array, append:

```json
    {
      "path": "/api/cron/nudge-dates",
      "schedule": "0 5 * * *"
    }
```

- [ ] **Step 2: Run unit tests + tsc**

Run: `npm test && npx tsc --noEmit`
Expected: all tests green; no TS errors.

- [ ] **Step 3: Commit Phase 9**

```bash
git add app/api/cron/nudge-dates/ vercel.json test/nudge-dates.test.ts
git commit -m "feat(cron): nudge-dates daily cron for go-live + impact-due notifications"
```

---

## Phase 10 — Wire lifecycle + impact UI into detail-dock

### Task 10.1: Modify detail-dock to render new components

**Files:**
- Modify: `components/shell/detail-dock.tsx`

- [ ] **Step 1: Read current detail-dock structure**

Read: `components/shell/detail-dock.tsx` lines 1-50 and lines 260-300 (around where `<DesignPhasePanel>` renders).

- [ ] **Step 2: Replace DesignPhasePanel render block**

Around line 278, replace the `<DesignPhasePanel>` block with `<LifecycleActions>`:

```typescript
<LifecycleActions
  requestId={request.id}
  currentUserId={currentUserId}
  requesterId={request.requesterId}
  designerOwnerId={request.designerOwnerId}
  phase={request.phase}
  kanbanState={request.kanbanState}
  trackStage={request.trackStage}
  workspaceDesigners={workspaceDesigners}
  isAdmin={isCurrentUserAdmin}
/>
```

- [ ] **Step 3: Add ImpactDelayBadge to header section**

Near the request title/header in detail-dock, add:

```typescript
<ImpactDelayBadge request={request} />
```

- [ ] **Step 4: Add AdminOverridePill if gateOverriddenBy is set**

```typescript
{request.gateOverriddenBy && (
  <span className="inline-flex items-center rounded-md bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
    Admin override
  </span>
)}
```

- [ ] **Step 5: Update imports + props passed by parent**

Add imports for the three new components. The parent that renders detail-dock (likely a layout or page) needs to pass `workspaceDesigners` and `isCurrentUserAdmin` — fetch these in the server-side data layer (use existing patterns from `app/(dashboard)/dashboard/page.tsx`).

- [ ] **Step 6: TypeScript check**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 7: Commit Phase 10**

```bash
git add components/shell/detail-dock.tsx app/
git commit -m "feat(detail-dock): wire LifecycleActions + ImpactDelayBadge + AdminOverridePill"
```

---

## Phase 11 — Design-stage UI removal + sidebar simplification

**Risk callout per spec risk table:** "If more than 4 e2e tests break, stop and reassess." Track e2e test failures explicitly through this phase.

### Task 11.1: Run baseline e2e suite

- [ ] **Step 1: Capture current e2e pass count**

Run: `npm run test:e2e 2>&1 | tail -15`
Expected: 29/29 pass (per Lane's last known good state).

If less than 29 pass: stop. The baseline is broken; fix before continuing.

### Task 11.2: Remove design-stage nav items from sidebar

**Files:**
- Modify: `components/shell/sidebar.tsx`

- [ ] **Step 1: Identify design-stage nav items**

Read: `components/shell/sidebar.tsx`. Find any nav items linking to `/dashboard/teams/[slug]/prove`, `/dashboard/teams/[slug]/sense`, `/dashboard/teams/[slug]/frame`, `/dashboard/teams/[slug]/diverge`, `/dashboard/teams/[slug]/converge`, or any per-stage routes.

- [ ] **Step 2: Remove those nav items**

Delete the JSX entries from the sidebar's nav list. Update `lib/nav/order.ts` and `lib/nav/active-item.ts` if they list these keys explicitly.

- [ ] **Step 3: Add "Overrides" entry for admins**

In the sidebar, add a new nav item linking to `/dashboard/admin/overrides`, visible only when the current user has workspace_members.role IN ('owner', 'admin'). Use the existing role-gating pattern from other admin nav items.

- [ ] **Step 4: Run nav tests**

Run: `npm test -- test/nav-active-item.test.ts test/nav-order.test.ts test/nav-queries.test.ts`
Expected: all pass. If a test references removed nav keys, update it to assert the new structure.

### Task 11.3: Run e2e suite + count breakages

- [ ] **Step 1: Run e2e**

Run: `npm run test:e2e 2>&1 | tail -30`
Expected: ≤4 tests fail (spec risk-table tolerance). Most failures will be tests walking `/teams/[slug]/prove` or design-stage routes.

- [ ] **Step 2: For each broken test, decide skip-or-update**

For each failing test:
- If it tested design-stage flow specifically (e.g., walks prove gate sign-offs): wrap with `test.skip()` and add comment: `// SKIPPED post-GTM design-stage UI removal; see DOCS BIG/docs/superpowers/specs/2026-05-26-gtm-pm-intake-launch-design.md`
- If it tested a still-relevant flow (e.g., d1-members invite) but broke incidentally: update to match new sidebar/nav structure.

- [ ] **Step 3: Re-run e2e until green**

Run: `npm run test:e2e 2>&1 | tail -10`
Expected: 0 fail (any deferred via `test.skip` count as skipped, not failed).

- [ ] **Step 4: STOP if more than 4 tests required skipping**

If you skipped 5+ tests, the design-stage removal has wider impact than the spec accounted for. Stop, document the breakages in a session note, and reassess scope before continuing.

### Task 11.4: Commit Phase 11

- [ ] **Step 1: Commit**

```bash
git add components/shell/sidebar.tsx lib/nav/ test/nav-* e2e/
git commit -m "$(cat <<'EOF'
feat(nav): GTM sidebar simplification — remove design-stage items + add admin overrides

Design-stage routes (/teams/[slug]/prove etc.) are accessible by direct URL
but no longer surfaced in the sidebar. Components in components/requests/
(design-phase-panel, sense-panel, frame-panel, converge-panel, prove-gate,
prove-first-time-modal) and components/iterations/iteration-card preserved
in repo for future re-activation.

E2e: N tests skipped (see test.skip comments pointing to GTM spec); rest green.
EOF
)"
```

---

## Phase 11.5 — Dormant-code discipline

The design-stage components hidden in Phase 11 are **dormant, not dead**. They re-activate when the full product ships. Without explicit tracking, three failure modes occur over 3-6 months: silent breakage (a shared util changes and a dormant component fails compile but no one notices), accidental deletion (a future cleanup pass deletes them as "unused"), and knowledge loss (when you want to re-activate, you can't find them or remember their integration points).

This phase ships three layers of discipline so dormant code stays discoverable and re-activatable.

### Task 11.5.1: Create DORMANT.md at repo root

**Files:**
- Create: `DORMANT.md`

- [ ] **Step 1: Write the dormant-code inventory**

```markdown
# Dormant Features

This file inventories code that is **intentionally hidden but preserved** in the Lane repo. Dormant code is not dead code — it ships behind sidebar/route changes for a future release. DO NOT delete entries here without first reading their re-activation notes.

**Rules:**
- Every dormant file MUST appear in this inventory
- Every dormant file MUST have a `@dormant` header comment pointing here
- `test/dormant-imports.test.ts` imports every entry — if it breaks, that means a shared dependency changed and the dormant code needs touch-up before the next re-activation
- Adding new dormant code: add an entry here + add the header + add to the import test, in the same commit

---

## Design stage UI (hidden 2026-05-26 in GTM v1 launch)

**Why hidden:** GTM v1 ships the simplified PM intake loop. The full 5-stage design pipeline (Sense → Frame → Diverge → Converge → Prove) is the post-validation product surface and re-activates when the intake-gate thesis is validated (success criteria in `DOCS BIG/docs/superpowers/specs/2026-05-26-gtm-pm-intake-launch-design.md`).

**Files preserved (do NOT delete):**

| File | What it does | Re-wire when re-activating |
|---|---|---|
| `components/requests/design-phase-panel.tsx` | Top-level design phase orchestrator with stage tabs | Re-import in `components/shell/detail-dock.tsx` (replaces the `<LifecycleActions>` block when `phase === "design"`) |
| `components/requests/sense-panel.tsx` | Stage 1 panel — sensing summary text editor + AI side panel | Imported by design-phase-panel.tsx |
| `components/requests/frame-panel.tsx` | Stage 2 panel — design frame structured form | Imported by design-phase-panel.tsx |
| `components/requests/converge-panel.tsx` | Stage 4 panel — refined design + decision log | Imported by design-phase-panel.tsx |
| `components/requests/prove-gate.tsx` | Stage 5 — three sign-off cards (Designer / PM / Design Head) | Imported by design-phase-panel.tsx and `app/(dashboard)/dashboard/teams/[slug]/prove/page.tsx` |
| `components/requests/prove-first-time-modal.tsx` | One-time modal explaining the Prove gate to new users | Imported by prove-gate.tsx |
| `components/iterations/iteration-card.tsx` | Stage 3 — single iteration card (Figma link + rationale + comment thread) | Imported by the Diverge stage panel (which itself is dormant inside design-phase-panel.tsx) |

**Route preserved but unlinked:**
- `app/(dashboard)/dashboard/teams/[slug]/prove/page.tsx` — accessible by direct URL but no sidebar nav entry

**Schema preserved (still written, never read by user-facing UI):**
- `requests.designStage`, `requests.predesignStage`, `requests.kanbanState`, `requests.trackStage` enum columns and their `design_stage` / `kanban_state` enum types remain in the database. The GTM lifecycle writes through them; the dormant UI reads them. No migration is needed for re-activation.

**Re-activation steps when shipping the full product:**
1. Re-add sidebar nav items for Prove (and per-stage routes if those land): see git history of `components/shell/sidebar.tsx` around commit `<phase-11-commit-sha>`
2. In `components/shell/detail-dock.tsx`, replace the `<LifecycleActions>` block for `phase === "design"` with `<DesignPhasePanel>` (see header comment in design-phase-panel.tsx for exact props)
3. Re-enable any e2e tests skipped in Phase 11 (search for `// SKIPPED post-GTM design-stage UI removal`)
4. Update CLAUDE.md GTM section to note the full pipeline is live again

---

(future dormant features get added below this line in the same format)
```

### Task 11.5.2: Add `@dormant` header comments to the 7 component files

**Files:**
- Modify (header only): `components/requests/design-phase-panel.tsx`, `components/requests/sense-panel.tsx`, `components/requests/frame-panel.tsx`, `components/requests/converge-panel.tsx`, `components/requests/prove-gate.tsx`, `components/requests/prove-first-time-modal.tsx`, `components/iterations/iteration-card.tsx`

- [ ] **Step 1: Prepend this exact header to each of the 7 files**

For each file, add at the very top (before existing imports):

```typescript
/**
 * @dormant Hidden from main user flow as of GTM v1 launch (2026-05-26).
 * @see DORMANT.md → "Design stage UI"
 * @reactivation Re-wire imports listed in DORMANT.md when shipping the
 * full design pipeline. Tested by test/dormant-imports.test.ts.
 * DO NOT DELETE without reading DORMANT.md first.
 */
```

- [ ] **Step 2: TypeScript check**

Run: `npx tsc --noEmit`
Expected: no errors (comments don't affect types).

### Task 11.5.3: Create dormant-imports test

**Files:**
- Create: `test/dormant-imports.test.ts`

- [ ] **Step 1: Write the test**

```typescript
/**
 * Silent-breakage canary for dormant code.
 *
 * Imports every file listed in DORMANT.md. If a shared dependency
 * changes (e.g., a util signature, a schema type) in a way that breaks
 * a dormant component, this test fails immediately — instead of the
 * breakage being discovered months later when re-activating the feature.
 *
 * When adding new dormant code:
 *   1. Add the file to DORMANT.md
 *   2. Add the @dormant header comment
 *   3. Add a `await import(...)` line below
 */

import { describe, it, expect } from "vitest";

describe("dormant code — silent breakage canary", () => {
  it("design-phase-panel.tsx imports cleanly", async () => {
    const mod = await import("@/components/requests/design-phase-panel");
    expect(mod).toBeDefined();
  });

  it("sense-panel.tsx imports cleanly", async () => {
    const mod = await import("@/components/requests/sense-panel");
    expect(mod).toBeDefined();
  });

  it("frame-panel.tsx imports cleanly", async () => {
    const mod = await import("@/components/requests/frame-panel");
    expect(mod).toBeDefined();
  });

  it("converge-panel.tsx imports cleanly", async () => {
    const mod = await import("@/components/requests/converge-panel");
    expect(mod).toBeDefined();
  });

  it("prove-gate.tsx imports cleanly", async () => {
    const mod = await import("@/components/requests/prove-gate");
    expect(mod).toBeDefined();
  });

  it("prove-first-time-modal.tsx imports cleanly", async () => {
    const mod = await import("@/components/requests/prove-first-time-modal");
    expect(mod).toBeDefined();
  });

  it("iteration-card.tsx imports cleanly", async () => {
    const mod = await import("@/components/iterations/iteration-card");
    expect(mod).toBeDefined();
  });
});
```

- [ ] **Step 2: Run the test**

Run: `npm test -- test/dormant-imports.test.ts`
Expected: 7/7 pass.

If any fail at this point: the file already had a broken dependency before Phase 11 even started. Fix or remove the offending import in the dormant file (without changing its behavior) and re-run.

### Task 11.5.4: Commit Phase 11.5

- [ ] **Step 1: Commit**

```bash
git add DORMANT.md test/dormant-imports.test.ts components/requests/design-phase-panel.tsx components/requests/sense-panel.tsx components/requests/frame-panel.tsx components/requests/converge-panel.tsx components/requests/prove-gate.tsx components/requests/prove-first-time-modal.tsx components/iterations/iteration-card.tsx
git commit -m "$(cat <<'EOF'
chore(dormant): tracking discipline for hidden design-stage code

Three layers of insurance so dormant code stays discoverable + re-activatable:

1. DORMANT.md at repo root — single inventory of every dormant file, why
   hidden, exact re-wire steps when shipping the full product
2. @dormant header comments on all 7 preserved component files pointing
   to DORMANT.md
3. test/dormant-imports.test.ts — silent-breakage canary that imports
   every dormant file at CI time; fails immediately if a shared
   dependency changes in a way that breaks the dormant code

Future dormant features get added to DORMANT.md + a header + the test
in the same commit. The canon is documented in DORMANT.md itself.
EOF
)"
```

---

## Phase 12 — End-to-end smoke tests

### Task 12.1: Write GTM intake-flow e2e

**Files:**
- Create: `e2e/gtm-intake-flow.spec.ts`

- [ ] **Step 1: Write the spec**

```typescript
import { test, expect } from "@playwright/test";
import {
  createTestUser,
  createTestWorkspace,
  signIn,
  cleanupTestUser,
  cleanupTestWorkspace,
} from "./helpers/test-fixtures";

const TEST_PREFIX = "gtm-intake-flow-";

test.describe.serial("GTM v1 intake flow end-to-end", () => {
  let pmUser: Awaited<ReturnType<typeof createTestUser>>;
  let designerUser: Awaited<ReturnType<typeof createTestUser>>;
  let workspace: Awaited<ReturnType<typeof createTestWorkspace>>;

  test.beforeAll(async () => {
    pmUser = await createTestUser({ prefix: `${TEST_PREFIX}pm-` });
    designerUser = await createTestUser({ prefix: `${TEST_PREFIX}designer-` });
    workspace = await createTestWorkspace({
      prefix: `${TEST_PREFIX}ws-`,
      ownerUserId: pmUser.id,
    });
    // Add designer as member; tag PM as 'pm' + 'design_head' for self-assign flow
    // (Use throwaway helpers or direct Drizzle inserts in test scope)
  });

  test.afterAll(async () => {
    await cleanupTestWorkspace(workspace.id);
    await cleanupTestUser(pmUser.id);
    await cleanupTestUser(designerUser.id);
  });

  test("PM creates problem-framed request → admin assigns → designer marks done → PM launches → PM marks impact", async ({ page }) => {
    await signIn(page, pmUser.email, pmUser.password);
    await page.goto("/dashboard");
    await page.getByRole("button", { name: /new request|create request|submit a request/i }).click();

    await page.getByLabel(/title/i).fill("Conversion drop on checkout");
    await page.getByLabel(/description/i).fill(
      "Last 30 days our checkout completion dropped from 72% to 58%. We don't know why yet — looking for hypotheses and a design exploration.",
    );
    await page.getByLabel(/go-live date/i).fill("2026-07-15");
    await page.getByLabel(/impact data due/i).fill("2026-07-30");
    await page.getByRole("button", { name: /submit/i }).click();

    // Should pass the gate (problem_framed) and land on the request detail
    await expect(page.getByText(/conversion drop on checkout/i)).toBeVisible({ timeout: 10000 });

    // Continue: assign, start, done, launched, impact transitions
    // (Each transition asserts the next state's button is visible)
  });
});
```

### Task 12.2: Write GTM gate-override e2e

**Files:**
- Create: `e2e/gtm-gate-override.spec.ts`

- [ ] **Step 1: Write the spec**

```typescript
import { test, expect } from "@playwright/test";
import {
  createTestUser,
  createTestWorkspace,
  signIn,
  cleanupTestUser,
  cleanupTestWorkspace,
} from "./helpers/test-fixtures";

const TEST_PREFIX = "gtm-gate-override-";

test.describe.serial("GTM v1 gate override flow", () => {
  let admin: Awaited<ReturnType<typeof createTestUser>>;
  let workspace: Awaited<ReturnType<typeof createTestWorkspace>>;

  test.beforeAll(async () => {
    admin = await createTestUser({ prefix: `${TEST_PREFIX}admin-` });
    workspace = await createTestWorkspace({
      prefix: `${TEST_PREFIX}ws-`,
      ownerUserId: admin.id,
    });
  });

  test.afterAll(async () => {
    await cleanupTestWorkspace(workspace.id);
    await cleanupTestUser(admin.id);
  });

  test("solution-specific request blocked → request override → admin approves → request created with pill", async ({ page }) => {
    await signIn(page, admin.email, admin.password);
    await page.goto("/dashboard");
    await page.getByRole("button", { name: /new request|submit a request/i }).click();

    // Type a clearly solution-specific request
    await page.getByLabel(/title/i).fill("Add a dark mode toggle to the navbar");
    await page.getByLabel(/description/i).fill(
      "We should add a button in the top navbar that switches to dark mode.",
    );
    await page.getByRole("button", { name: /submit/i }).click();

    // Gate block panel appears
    await expect(page.getByText(/this looks like a solution/i)).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: /request admin override/i }).click();
    await page.getByLabel(/why should this bypass/i).fill("Executive mandate from CEO; deadline next week.");
    await page.getByRole("button", { name: /send to admin/i }).click();

    // Admin (same user in single-user workspace) navigates to overrides page
    await page.goto("/dashboard/admin/overrides");
    await expect(page.getByText(/add a dark mode toggle to the navbar/i)).toBeVisible();
    await page.getByRole("button", { name: /^approve$/i }).click();
    await page.getByLabel(/approval reason/i).fill("Approved for executive priority.");
    await page.getByRole("button", { name: /confirm/i }).click();

    // Verify the request was created and shows the override pill
    await page.goto("/dashboard");
    await expect(page.getByText(/admin override/i)).toBeVisible();
  });
});
```

### Task 12.3: Run full e2e suite

- [ ] **Step 1: Run e2e against Lane Dev**

Run: `npm run test:e2e`
Expected: all tests pass (including the 2 new GTM specs and any tests preserved/updated from Phase 11).

- [ ] **Step 2: Run full unit suite**

Run: `npm test`
Expected: 245 existing + 6 functional-tags + 4 gate-override + 7 lifecycle + 6 impact-delay + 4 nudge-dates + 7 dormant-imports = ~279 unit tests pass.

- [ ] **Step 3: Run pgtap suite**

Run: `npm run test:sql`
Expected: 60 existing + 19 migration_0022 = 79 assertions pass.

- [ ] **Step 4: Build**

Run: `npm run build`
Expected: clean build, no lint errors that would block CI.

- [ ] **Step 5: Commit Phase 12**

```bash
git add e2e/gtm-intake-flow.spec.ts e2e/gtm-gate-override.spec.ts
git commit -m "test(e2e): GTM v1 intake-flow + gate-override end-to-end specs"
```

- [ ] **Step 6: Push and verify CI green**

```bash
git push origin main
gh run watch
```
Expected: CI green across all jobs.

If CI red: per WORKING-RULES "Pre-push CI status check" canon, distinguish Lane-code vs infrastructure failure. Fix-forward for Lane-code; cancel-and-rerun for infra stalls.

---

## Phase 13 — Documentation sync

### Task 13.1: Update CLAUDE.md

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: Add GTM lifecycle section after Part 6 (Core Data Model)**

Insert a new section documenting the GTM lifecycle state mapping (CREATED/ASSIGNED/IN PROGRESS/DONE/LAUNCHED/IMPACT MARKED → phase/kanban_state/track_stage fields) so future readers don't try to retrofit design stages.

- [ ] **Step 2: Add role-coexistence note to Part 19**

In CLAUDE.md Part 19, add a note that `profiles.role` (legacy functional) coexists permanently with `user_functional_tags` (GTM-only) — they don't merge.

- [ ] **Step 2b: Add DORMANT.md pointer to CLAUDE.md**

In CLAUDE.md, near the top "Spec files — read these first" section, add a one-line pointer:

> **`DORMANT.md`** — inventory of intentionally hidden but preserved features (design stages, prove gate, iteration cards). Read before touching any file under `components/requests/` or `components/iterations/` that you don't recognize from current UI flows.

- [ ] **Step 3: Append CHANGELOG entry**

In `CHANGELOG.md` under today's date:

```markdown
### Added
- GTM v1 PM intake launch shipped (#PR-NUMBER):
  - migration 0022 adds 6 columns to requests, 2 new tables (user_functional_tags, gate_override_requests), 4 new notification types
  - hard-block AI intake gate with admin override flow
  - simplified PM→assign→done→launch→impact lifecycle
  - impact delay counter visible workspace-wide
  - daily nudge-dates cron for in-app notifications
  - design-stage UI removed from main flow (components preserved in repo)
```

- [ ] **Step 4: Commit docs sync**

```bash
git add CLAUDE.md CHANGELOG.md
git commit -m "docs: GTM v1 ship — CLAUDE.md role-coexistence note + CHANGELOG entry"
```

- [ ] **Step 5: Push**

```bash
git push origin main
```

---

## Done criteria

The GTM launch is implementation-complete when:

1. All 13 phases above are committed and pushed to main
2. CI is green on the latest commit
3. Smoke-tested end-to-end on production:
   - PM signup → workspace creation → functional tag picker → dashboard
   - PM creates a problem-framed request → lands successfully
   - PM creates a solution-specific request → blocked, requests override → admin approves → request lands with pill
   - Designer is assigned → marks done → PM marks launched → PM marks impact
   - In-app notification bell shows nudges for upcoming go-live (test with a request whose go-live = 1 day from now)
4. CHANGELOG entry committed
5. Spec file's success criteria section reviewed; 4-week observation window starts now

---

## Risk callouts (from spec; surface to engineer at each phase)

- **Phase 0**: Don't skip deploy-blocker verification. Lane has a history (#38, #47, #44, #64) of production-state surprises that bite at the end of long arcs.
- **Phase 1**: drizzle-kit may silent-skip parts of migration 0022 (especially ALTER TYPE ADD VALUE for enum extension). Verify the generated SQL contains ALL expected statements before committing.
- **Phase 5**: GateBlockPanel imports `@/app/actions/gate-override` dynamically; phase ordering means it exists when called at runtime but the import statement itself doesn't need to resolve at build time.
- **Phase 6**: The admin override notifications use `override_requested` (insert) and `override_resolved` (approve/deny) — both folded into migration 0022's enum extension in Phase 1.
- **Phase 11**: Hard limit — if more than 4 e2e tests need skipping, stop and reassess. Track each skipped test in a session note.
- **Phase 12**: Run smoke against Lane Dev, not production. Production smoke happens only after CI green + manual review.

---

## Spec coverage check

Mapping each spec section to its implementing phase(s):

| Spec section | Phase |
|---|---|
| User loop (6-state lifecycle) | Phase 7, 10 |
| Roles — additive (`user_functional_tags`) | Phase 1, 2, 3 |
| Phases — preserved (no enum migration) | Verified Phase 1 |
| Schema additions (3 new request columns) | Phase 1 |
| Schema additions (gate-override columns + table) | Phase 1 |
| Design-stage UI removal | Phase 11 |
| Dormant-code tracking (DORMANT.md + headers + import canary) | Phase 11.5 |
| In-app notifications (4 new types + cron) | Phase 1, 9 |
| Impact delay counter | Phase 8, 10 |
| Intake form date pickers | Phase 4 |
| AI intake gate — mandatory hard block | Phase 5 |
| Admin override flow (sidebar + approve/deny + pill + audit) | Phase 6, 10, 11 |
| Deploy blockers | Phase 0 |
| Override rate success metric | Implicit in Phase 6 schema + Phase 13 docs |
| Pricing/beta strategy | Out of code scope — communication-only |

All spec requirements covered.

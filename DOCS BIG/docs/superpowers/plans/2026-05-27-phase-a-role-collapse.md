# Phase A — Role Collapse + Billing Contact Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Collapse the Owner permission tier into Admin (with a Billing Contact flag for the single-billing-contact concern), and collapse the GTM v1 functional tags `design_head` + `lead_designer` into `pm` + `designer`. Foundation phase — no user-visible new features, but unblocks Phases B (multi-org) and C (permissions matrix enforcement).

**Architecture:** Two additive migrations + targeted refactors. Migration 0024 adds `is_billing_contact` boolean on `workspace_members`, backfills the flag onto existing owners, then mutates `workspace_members.role` from 'owner' to 'admin' in-place. The `workspace_role` pgEnum keeps the 'owner' value (Postgres-friendly; ALTER TYPE DROP VALUE is unsupported). Migration 0025 collapses two functional-tag values via UPDATE + duplicate-cleanup + CHECK constraint narrowing. Code-side: `transferOwnership` action becomes `transferBillingContact`; `isStructuralOwner` becomes a billing-contact lookup; capability checks across the codebase stop branching on `role === 'owner'`.

**Tech Stack:** Next.js 14 App Router, Supabase Postgres + Drizzle ORM, drizzle-kit migrations, pgtap regression tests, Vitest unit tests + Playwright e2e, withAuthContext server-action pattern.

**Spec reference:** `DOCS BIG/docs/superpowers/specs/2026-05-27-org-roles-architecture-design.md` (committed `768fdc1`). This plan implements ONLY the "Phase A" section of that spec.

---

## Key planning decision: workspace_role enum value 'owner' — DROP or KEEP?

The spec called this out as needing resolution during planning. **Decision: KEEP the 'owner' enum value in `workspace_role` pgEnum.**

Reasoning:
- Postgres does NOT support `ALTER TYPE ... DROP VALUE` cleanly. The supported path is: create a new enum without the value, alter every column referencing the old enum to use the new one, drop the old enum. That's a multi-step, error-prone migration touching every table that uses `workspace_role`.
- The existing `'owner'` enum value causes zero runtime harm if no row uses it. Code will be updated to never write 'owner' to new rows (the `transferOwnership` deprecated wrapper and the `default("member")` already don't, but the in-place enum literal `"owner"` in the schema TS type stays for backward-compat reads).
- Migration 0024 backfills + UPDATEs existing 'owner' rows → 'admin'. After the migration, zero rows have role='owner' in production. The enum value is "vestigial but harmless."
- Application-layer code (the WorkspaceRole TypeScript type) keeps the literal `"owner"` so existing reads against any forgotten row don't break — `isStructuralAdmin` continues treating `"owner"` as admin (defensive code).
- If future cleanup wants to fully purge the enum value, that's a separate dedicated migration when there's appetite for it.

**Resolution:** the enum stays as-is. Migration 0024 only handles ROW data, not enum schema.

---

## File Structure

### New files

| Path | Responsibility |
|---|---|
| `db/migrations/0024_billing_contact_collapse_owner.sql` | ALTER TABLE workspace_members ADD COLUMN is_billing_contact; UPDATE backfill BC=true on owner rows; UPDATE role 'owner'→'admin'. Single atomic migration. |
| `db/migrations/meta/0024_snapshot.json` | drizzle-kit generated snapshot |
| `db/migrations/0025_collapse_functional_tags.sql` | UPDATE user_functional_tags rows; DELETE post-collapse duplicates; narrow CHECK constraint to 3 values. |
| `db/migrations/meta/0025_snapshot.json` | drizzle-kit generated snapshot |
| `app/actions/billing-contact.ts` | NEW: `transferBillingContact` server action. Targets `workspace_members.is_billing_contact` flag. Uses withAuthContext, requires caller to be the current BC. |
| `components/settings/billing-contact-transfer.tsx` | NEW: renamed from ownership-transfer. Same UX shape (dropdown of other admins + confirm), new copy. |
| `test/billing-contact-actions.test.ts` | NEW unit tests for transferBillingContact (input validation, auth, current-BC check). Mirrors test/ownership-actions.test.ts shape. |
| `test/sql/test_migration_0024.sql` | pgtap regression: column exists, is nullable false default false, BC backfilled correctly, no rows have role='owner' after migration applies. |
| `test/sql/test_migration_0025.sql` | pgtap regression: no rows have tag='design_head' or 'lead_designer' after migration; CHECK constraint rejects those values. |

### Modified files

| Path | Change |
|---|---|
| `db/schema/workspace-members.ts` | Add `isBillingContact: boolean("is_billing_contact").notNull().default(false)` column. Keep WorkspaceRole literal union unchanged (vestigial 'owner' is fine). |
| `db/schema/user-functional-tags.ts` | Narrow `FunctionalTag` type from 5 values to 3 (drop `design_head`, `lead_designer`). Narrow `VALID_FUNCTIONAL_TAGS` array. Update CHECK SQL fragment in the schema definition to match. |
| `app/actions/ownership.ts` | Replace body with a deprecated wrapper that delegates to `transferBillingContact` from the new file. Comment block explains the deprecation and the one-release-cycle migration window. Eventually deletable. |
| `lib/structural-role.ts` | `isStructuralOwner(role)` is removed (was role-based; doesn't map to new model). Replace with new export `isBillingContact(userId, orgId): Promise<boolean>` that reads the flag. `isStructuralAdmin` stays the same (defensively still accepts 'owner' OR 'admin'). |
| `app/(settings)/settings/workspace/page.tsx` | Replace import + usage: `isStructuralOwner` → `isBillingContact`. Replace `<OwnershipTransfer>` mount with `<BillingContactTransfer>`. |
| `app/(settings)/settings/profile/page.tsx` | Replace `isStructuralOwner` import + usage with `isBillingContact`. |
| `app/actions/lifecycle.ts` | Remove the comment about "load-bearing structural check" workaround for Owner vs Admin (now there's no Owner). Permission check stays correct (`membership.role === 'owner' || membership.role === 'admin'`) since `'owner'` is vestigial — left alone for defensive read. |
| `app/actions/gate-override.ts` | Same defensive pattern — checks for 'owner' OR 'admin' stay, vestigial 'owner' tolerated. No required changes; pattern stays consistent. |
| `app/actions/members.ts` | Same defensive pattern. No required changes. |
| `components/settings/ownership-transfer.tsx` | DELETE. Replaced by billing-contact-transfer.tsx. |
| `CLAUDE.md` | Update Part 19 "Role enums — two parallel systems" sub-section. Note that Owner is collapsed into Admin (Phase A close). |

### Files preserved unchanged

- `db/migrations/0014_b3_ownership_transfer.sql` — the migration that introduced `transfer_workspace_ownership` RPC. The RPC stays in production (deletes are scary). The wrapper-action `transferOwnership` in `app/actions/ownership.ts` no longer calls it; the RPC becomes dead code in production but harmless. A separate cleanup migration can drop the RPC later.
- `e2e/d2-ownership.spec.ts` — existing e2e for the transfer-ownership flow. Will need to update copy expectations + assertion targets to match BC-transfer flow. (Phase A also updates this; called out in Task 4.4.)

---

## Pre-flight gate: production state verification

Before generating migrations, verify Lane App production's actual state to avoid migration surprises. The spec calls this out as a risk.

### Task 0.1: Verify production state in Supabase Studio

- [ ] **Step 1: Open Supabase Studio → Lane App project → SQL Editor**

(Manual user action. The implementer agent can't reach production directly. Document the queries to run + capture results before proceeding.)

- [ ] **Step 2: Run the workspace_members audit**

```sql
-- How many rows per role value? Expect mostly 'owner' (1 per org) + 'admin'/'member' (others)
SELECT role, COUNT(*) FROM workspace_members GROUP BY role ORDER BY role;

-- Any orgs with ZERO owner? Expect 0 — but verify; would be a data integrity issue.
SELECT workspace_id, COUNT(*) FROM workspace_members
WHERE role = 'owner'
GROUP BY workspace_id
HAVING COUNT(*) != 1;

-- Distinct workspace_id count vs owner-row count. Expect equal.
SELECT (SELECT COUNT(DISTINCT workspace_id) FROM workspace_members) AS orgs,
       (SELECT COUNT(*) FROM workspace_members WHERE role = 'owner') AS owner_rows;
```

Expected: every workspace has exactly 1 owner. If counts differ, STOP and reconcile (multi-owner or zero-owner orgs need manual fixes before migration 0024 runs).

- [ ] **Step 3: Run the user_functional_tags audit**

```sql
-- Distribution of tag values. Expect ZERO rows with design_head or lead_designer
-- because those tags shipped in GTM v1 hours ago and no production user picked them yet.
SELECT tag, COUNT(*) FROM user_functional_tags GROUP BY tag ORDER BY tag;

-- Defensive: check for any post-collapse duplicate that would violate the composite PK.
-- If design_head exists and the same (user_id, workspace_id) also has 'pm' tag, the
-- UPDATE in migration 0025 would violate the PK.
SELECT user_id, workspace_id
FROM user_functional_tags
WHERE tag = 'design_head'
  AND (user_id, workspace_id) IN (SELECT user_id, workspace_id FROM user_functional_tags WHERE tag = 'pm');

SELECT user_id, workspace_id
FROM user_functional_tags
WHERE tag = 'lead_designer'
  AND (user_id, workspace_id) IN (SELECT user_id, workspace_id FROM user_functional_tags WHERE tag = 'designer');
```

Expected: zero rows in all three. If any rows exist, the migration's DELETE-duplicates clause handles them; document the count for the migration commit message.

- [ ] **Step 4: Document findings**

Capture the role distribution + tag distribution + any duplicates. These numbers go into the migration 0024 + 0025 commit messages so the reviewer can verify the migration matches the actual production state.

---

## Phase A.1: Migration 0024 — Billing Contact + collapse owner→admin

### Task 1.1: Extend Drizzle schema — workspace_members

**Files:**
- Modify: `db/schema/workspace-members.ts`

- [ ] **Step 1: Add the is_billing_contact column to the schema**

Read `db/schema/workspace-members.ts`. Add `boolean` to the imports from `drizzle-orm/pg-core`:

```typescript
import { pgTable, uuid, timestamp, pgEnum, primaryKey, boolean } from "drizzle-orm/pg-core";
```

Add the column to the table definition (after `onboardedAt`):

```typescript
    onboardedAt: timestamp("onboarded_at", { withTimezone: true }),
    isBillingContact: boolean("is_billing_contact").notNull().default(false),
```

Save the file.

- [ ] **Step 2: TypeScript compiles**

Run: `npx tsc --noEmit`
Expected: clean, no errors.

### Task 1.2: Generate migration 0024 via drizzle-kit

- [ ] **Step 1: Run drizzle-kit generate**

Run: `npx drizzle-kit generate`
Expected: creates `db/migrations/0024_<random_name>.sql` + `db/migrations/meta/0024_snapshot.json` + appends idx=24 entry to `_journal.json`.

- [ ] **Step 2: Rename the generated SQL file**

Run: `mv db/migrations/0024_*.sql db/migrations/0024_billing_contact_collapse_owner.sql`

Update `db/migrations/meta/_journal.json`: change the `tag` field on the idx=24 entry from the random name to `"0024_billing_contact_collapse_owner"`.

- [ ] **Step 3: Read the generated SQL**

Read: `db/migrations/0024_billing_contact_collapse_owner.sql`

Expected: a single ALTER TABLE statement adding the column with NOT NULL DEFAULT false. drizzle-kit auto-generates only the schema-diff (the column add). The backfill UPDATE + role-collapse UPDATE must be hand-appended in the next step.

### Task 1.3: Hand-append the data backfill + role collapse to the migration

**Files:**
- Modify: `db/migrations/0024_billing_contact_collapse_owner.sql`

- [ ] **Step 1: Open the migration file and append the data steps**

The drizzle-kit-generated content (one ALTER TABLE) stays at the top. Append below it (with a `--> statement-breakpoint` separator between each SQL statement so drizzle-kit's migrator runs them atomically per-statement):

```sql
--> statement-breakpoint

-- Phase A backfill: for each workspace, mark the existing 'owner' row as the
-- initial Billing Contact. Exactly one owner per workspace per the pre-migration
-- invariant (verified in Task 0.1).
UPDATE workspace_members
SET is_billing_contact = true
WHERE role = 'owner';

--> statement-breakpoint

-- Phase A collapse: rewrite the owner role tier into admin. The workspace_role
-- pgEnum keeps the 'owner' value for backward-compat (Postgres ALTER TYPE DROP
-- VALUE is unsafe); zero rows will use it after this migration runs.
UPDATE workspace_members
SET role = 'admin'
WHERE role = 'owner';

--> statement-breakpoint

-- Sanity invariant: every workspace must have at least one BC after migration.
-- This DO block raises an exception if any workspace ends up BC-less, rolling
-- back the entire migration so no partial state lands.
DO $$
DECLARE
  v_orphan_count int;
BEGIN
  SELECT COUNT(*) INTO v_orphan_count
  FROM (
    SELECT workspace_id
    FROM workspace_members
    GROUP BY workspace_id
    HAVING SUM(CASE WHEN is_billing_contact THEN 1 ELSE 0 END) = 0
  ) AS bc_less;

  IF v_orphan_count > 0 THEN
    RAISE EXCEPTION 'Migration 0024 left % workspace(s) without a Billing Contact', v_orphan_count;
  END IF;
END $$;
```

- [ ] **Step 2: Verify the migration file ends without a wrapping BEGIN/COMMIT**

drizzle-kit's migrator handles transaction-wrapping per-statement using the `--> statement-breakpoint` separators. The file should NOT be wrapped in `BEGIN; ... COMMIT;`. (Same pattern as migration 0022.)

### Task 1.4: Apply migration 0024 to Lane Dev

- [ ] **Step 1: Run drizzle-kit migrate**

Run: `npx drizzle-kit migrate`
Expected: applies idx=24. Console shows the ALTER TABLE + UPDATE counts + the DO block prints nothing (success).

- [ ] **Step 2: Verify with a throwaway script**

Create `scripts/_verify-0024.ts`:

```typescript
import { db } from "@/db";
import { sql } from "drizzle-orm";

const cols = await db.execute(sql`
  SELECT column_name, data_type, is_nullable, column_default
  FROM information_schema.columns
  WHERE table_name = 'workspace_members' AND column_name = 'is_billing_contact'
`);
console.log("is_billing_contact column:", cols.rows);

const ownerCount = await db.execute(sql`SELECT COUNT(*)::int AS n FROM workspace_members WHERE role = 'owner'`);
console.log("rows with role='owner' (expect 0):", ownerCount.rows);

const bcDist = await db.execute(sql`
  SELECT role, is_billing_contact, COUNT(*)::int AS n
  FROM workspace_members
  GROUP BY role, is_billing_contact
  ORDER BY role, is_billing_contact DESC
`);
console.log("role + BC distribution:", bcDist.rows);

const orphanCheck = await db.execute(sql`
  SELECT COUNT(*)::int AS n FROM (
    SELECT workspace_id FROM workspace_members
    GROUP BY workspace_id
    HAVING SUM(CASE WHEN is_billing_contact THEN 1 ELSE 0 END) = 0
  ) AS bc_less
`);
console.log("orgs with zero BC (expect 0):", orphanCheck.rows);

process.exit(0);
```

Run: `npm run script -- scripts/_verify-0024.ts`

Expected output: column exists as boolean NOT NULL DEFAULT false; zero rows with role='owner'; BC distribution shows former-owner rows as 'admin'+BC=true; zero BC-less workspaces.

- [ ] **Step 3: Delete the throwaway script**

Run: `rm scripts/_verify-0024.ts`

Per WORKING-RULES rule 19 (Throwaway script file hygiene), the `.gitignore` pattern `scripts/_*.ts` already prevents this from being staged.

### Task 1.5: Write pgtap regression test for migration 0024

**Files:**
- Create: `test/sql/test_migration_0024.sql`

- [ ] **Step 1: Write the pgtap test**

```sql
BEGIN;
SELECT plan(8);

-- Column exists
SELECT has_column('workspace_members', 'is_billing_contact');

-- Column is boolean NOT NULL with default false
SELECT col_type_is('workspace_members', 'is_billing_contact', 'boolean');
SELECT col_not_null('workspace_members', 'is_billing_contact');
SELECT col_default_is('workspace_members', 'is_billing_contact', 'false');

-- After migration, no rows should have role='owner' (post-collapse invariant)
SELECT is(
  (SELECT COUNT(*)::int FROM workspace_members WHERE role = 'owner'),
  0,
  'No rows have role=owner after migration 0024'
);

-- After migration, every workspace must have at least one BC
SELECT is(
  (SELECT COUNT(*)::int FROM (
    SELECT workspace_id FROM workspace_members
    GROUP BY workspace_id
    HAVING SUM(CASE WHEN is_billing_contact THEN 1 ELSE 0 END) = 0
  ) AS bc_less),
  0,
  'Every workspace has at least one Billing Contact'
);

-- BC rows are always admin (former owners promoted; no member/guest is BC)
SELECT is(
  (SELECT COUNT(*)::int FROM workspace_members WHERE is_billing_contact = true AND role <> 'admin'),
  0,
  'All Billing Contact rows are admin role'
);

-- Workspace_role enum still has 'owner' value (vestigial but preserved)
SELECT ok(
  'owner'::text = ANY(enum_range(NULL::workspace_role)::text[]),
  'workspace_role enum retains owner value for backward-compat'
);

SELECT * FROM finish();
ROLLBACK;
```

- [ ] **Step 2: Run the test**

Run: `npm run test:sql -- test/sql/test_migration_0024.sql`
Expected: 8/8 ok.

### Task 1.6: Commit Phase A.1

- [ ] **Step 1: Run full validation**

```bash
npx tsc --noEmit
npm test 2>&1 | tail -3
npm run test:sql 2>&1 | tail -10
```

Expected: tsc clean, 279/279 unit tests pass, all pgtap (including new 8) pass.

- [ ] **Step 2: Commit**

```bash
git add db/schema/workspace-members.ts db/migrations/ test/sql/test_migration_0024.sql
git commit -m "$(cat <<'EOF'
feat(schema): migration 0024 — collapse owner→admin + add Billing Contact flag

Phase A.1 of org/roles architecture (spec: 768fdc1).

Schema change:
- workspace_members gains is_billing_contact boolean NOT NULL DEFAULT false

Data backfill (atomic, in same migration):
- For each workspace, mark the existing role='owner' row as is_billing_contact=true
- UPDATE all role='owner' rows to role='admin' (Owner tier collapsed into Admin)
- Post-condition: every workspace has at least one BC; zero rows have role='owner'

Enum decision: workspace_role pgEnum keeps the 'owner' value (vestigial).
Postgres ALTER TYPE DROP VALUE is unsafe; the value is harmless when no rows
use it. Application code (WorkspaceRole TS type) keeps the literal as a
defensive read fallback.

Sanity invariant enforced via DO block: if any workspace ends up BC-less after
the UPDATE, the migration raises and rolls back. No partial state lands.

8/8 pgtap regression assertions.
EOF
)"
```

---

## Phase A.2: Migration 0025 — collapse functional tags

### Task 2.1: Update Drizzle schema — user-functional-tags

**Files:**
- Modify: `db/schema/user-functional-tags.ts`

- [ ] **Step 1: Read the current schema file**

Read `db/schema/user-functional-tags.ts`. Note the existing 5-value CHECK constraint, FunctionalTag union type, and VALID_FUNCTIONAL_TAGS array.

- [ ] **Step 2: Narrow the type union and constants**

Edit the file:

Replace:

```typescript
    tagCheck: check(
      "user_functional_tags_tag_check",
      sql`${table.tag} IN ('pm', 'design_head', 'lead_designer', 'designer', 'developer')`,
    ),
```

with:

```typescript
    tagCheck: check(
      "user_functional_tags_tag_check",
      sql`${table.tag} IN ('pm', 'designer', 'developer')`,
    ),
```

Replace:

```typescript
export type FunctionalTag = "pm" | "design_head" | "lead_designer" | "designer" | "developer";

export const VALID_FUNCTIONAL_TAGS: FunctionalTag[] = [
  "pm",
  "design_head",
  "lead_designer",
  "designer",
  "developer",
];
```

with:

```typescript
export type FunctionalTag = "pm" | "designer" | "developer";

export const VALID_FUNCTIONAL_TAGS: FunctionalTag[] = [
  "pm",
  "designer",
  "developer",
];
```

Update the JSDoc comment block at the top to reflect the 3-value set (instead of 5). Note that `design_head` and `lead_designer` were collapsed in Phase A per the org/roles spec.

- [ ] **Step 3: TypeScript compiles**

Run: `npx tsc --noEmit`
Expected: this MAY fail if any consumer references `"design_head"` or `"lead_designer"` literals. Search for them:

```bash
grep -rn "design_head\|lead_designer" --include="*.ts" --include="*.tsx" app/ lib/ components/ test/ e2e/ 2>&1 | grep -v node_modules
```

If hits exist (likely in `components/onboarding/functional-tag-picker.tsx` from Phase 3 of GTM v1), update them to drop the two values. The TAG_LABELS object and TAG_ORDER array should narrow to 3 entries.

- [ ] **Step 4: Re-run tsc**

Run: `npx tsc --noEmit`
Expected: clean.

### Task 2.2: Generate migration 0025

- [ ] **Step 1: Run drizzle-kit generate**

Run: `npx drizzle-kit generate`
Expected: creates `db/migrations/0025_<random_name>.sql`. The diff is the CHECK constraint change.

- [ ] **Step 2: Rename + update journal**

Run: `mv db/migrations/0025_*.sql db/migrations/0025_collapse_functional_tags.sql`
Update `_journal.json` idx=25 tag to `"0025_collapse_functional_tags"`.

- [ ] **Step 3: Read the generated SQL**

drizzle-kit's generator likely emits an ALTER TABLE DROP CONSTRAINT + ADD CONSTRAINT pair for the CHECK rewrite. That's the right shape. If it tries to do something else (e.g., DROP COLUMN + ADD COLUMN — unlikely but possible), STOP and hand-write the SQL.

### Task 2.3: Hand-append data collapse + dedup to migration 0025

**Files:**
- Modify: `db/migrations/0025_collapse_functional_tags.sql`

- [ ] **Step 1: Prepend the data steps BEFORE the CHECK constraint changes**

The CHECK rewrite must come AFTER the data is collapsed (otherwise the existing rows with old values would violate the new constraint). Order: dedupe → UPDATE → CHECK swap.

Open the migration and put this BEFORE drizzle-kit's CHECK changes:

```sql
-- Phase A.2 functional-tag collapse (spec: 768fdc1, plan: 2026-05-27-phase-a-role-collapse.md).
--
-- Drop deprecated 'design_head' and 'lead_designer' values; merge into 'pm' and 'designer'.
-- Composite PK is (user_id, workspace_id, tag) so we must dedupe FIRST (delete duplicates
-- where the collapsed value would collide with an existing row) BEFORE the UPDATE.

-- Dedupe step 1: if a user has BOTH 'design_head' and 'pm' tags in the same workspace,
-- the UPDATE 'design_head'→'pm' would violate the PK. Drop the 'design_head' row first.
DELETE FROM user_functional_tags
WHERE tag = 'design_head'
  AND (user_id, workspace_id) IN (
    SELECT user_id, workspace_id FROM user_functional_tags WHERE tag = 'pm'
  );

--> statement-breakpoint

-- Dedupe step 2: same shape for 'lead_designer' colliding with existing 'designer'.
DELETE FROM user_functional_tags
WHERE tag = 'lead_designer'
  AND (user_id, workspace_id) IN (
    SELECT user_id, workspace_id FROM user_functional_tags WHERE tag = 'designer'
  );

--> statement-breakpoint

-- UPDATE step 1: collapse 'design_head' → 'pm'. After dedupe step 1, no PK violations.
UPDATE user_functional_tags SET tag = 'pm' WHERE tag = 'design_head';

--> statement-breakpoint

-- UPDATE step 2: collapse 'lead_designer' → 'designer'. After dedupe step 2, no PK violations.
UPDATE user_functional_tags SET tag = 'designer' WHERE tag = 'lead_designer';

--> statement-breakpoint
```

(Then drizzle-kit's CHECK constraint rewrite follows.)

- [ ] **Step 2: Append post-collapse invariant**

After the CHECK rewrite, append:

```sql
--> statement-breakpoint

-- Sanity invariant: no row should still have a deprecated tag value after this migration.
DO $$
DECLARE
  v_bad_count int;
BEGIN
  SELECT COUNT(*) INTO v_bad_count
  FROM user_functional_tags
  WHERE tag IN ('design_head', 'lead_designer');

  IF v_bad_count > 0 THEN
    RAISE EXCEPTION 'Migration 0025 left % rows with deprecated tag values', v_bad_count;
  END IF;
END $$;
```

### Task 2.4: Apply migration 0025 to Lane Dev

- [ ] **Step 1: Run drizzle-kit migrate**

Run: `npx drizzle-kit migrate`
Expected: applies idx=25. DELETE counts, UPDATE counts, CHECK rebuilt, DO block silent (success).

- [ ] **Step 2: Verify with throwaway script**

Create `scripts/_verify-0025.ts`:

```typescript
import { db } from "@/db";
import { sql } from "drizzle-orm";

const dist = await db.execute(sql`SELECT tag, COUNT(*)::int AS n FROM user_functional_tags GROUP BY tag ORDER BY tag`);
console.log("Tag distribution:", dist.rows);

const bad = await db.execute(sql`SELECT COUNT(*)::int AS n FROM user_functional_tags WHERE tag IN ('design_head', 'lead_designer')`);
console.log("Deprecated tags remaining (expect 0):", bad.rows);

// Attempt to insert a deprecated tag — should be rejected by the CHECK constraint.
let rejected = false;
try {
  await db.execute(sql`INSERT INTO user_functional_tags (user_id, workspace_id, tag) VALUES ('00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-000000000000', 'design_head')`);
} catch (err) {
  rejected = true;
  console.log("Insert with deprecated tag rejected:", (err as Error).message.slice(0, 100));
}
console.log("CHECK constraint blocks deprecated values:", rejected);

process.exit(0);
```

Run: `npm run script -- scripts/_verify-0025.ts`

Expected: distribution shows only pm/designer/developer rows; zero deprecated tags; INSERT rejected with CHECK violation.

- [ ] **Step 3: Delete the throwaway script**

Run: `rm scripts/_verify-0025.ts`

### Task 2.5: Write pgtap regression test for migration 0025

**Files:**
- Create: `test/sql/test_migration_0025.sql`

- [ ] **Step 1: Write the pgtap test**

```sql
BEGIN;
SELECT plan(5);

-- No rows have deprecated tag values after migration
SELECT is(
  (SELECT COUNT(*)::int FROM user_functional_tags WHERE tag IN ('design_head', 'lead_designer')),
  0,
  'No rows have deprecated tag values (design_head, lead_designer)'
);

-- CHECK constraint rejects deprecated values
SELECT throws_ok(
  $$INSERT INTO user_functional_tags (user_id, workspace_id, tag)
    VALUES (gen_random_uuid(), gen_random_uuid(), 'design_head')$$,
  '23514',
  NULL,
  'CHECK constraint rejects design_head'
);

SELECT throws_ok(
  $$INSERT INTO user_functional_tags (user_id, workspace_id, tag)
    VALUES (gen_random_uuid(), gen_random_uuid(), 'lead_designer')$$,
  '23514',
  NULL,
  'CHECK constraint rejects lead_designer'
);

-- CHECK constraint still allows the 3 valid values (via has_check existence — not behavior)
SELECT ok(
  EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'user_functional_tags_tag_check'
      AND contype = 'c'
  ),
  'tag_check constraint exists'
);

-- All distinct tag values in the table are in the allowed set
SELECT is(
  (SELECT COUNT(*)::int FROM (
    SELECT DISTINCT tag FROM user_functional_tags
    WHERE tag NOT IN ('pm', 'designer', 'developer')
  ) AS bad),
  0,
  'All existing tag values are in the allowed 3-value set'
);

SELECT * FROM finish();
ROLLBACK;
```

- [ ] **Step 2: Run the test**

Run: `npm run test:sql -- test/sql/test_migration_0025.sql`
Expected: 5/5 ok.

### Task 2.6: Commit Phase A.2

- [ ] **Step 1: Run full validation**

```bash
npx tsc --noEmit
npm test 2>&1 | tail -3
npm run test:sql 2>&1 | tail -10
```

Expected: tsc clean, all unit tests pass, pgtap (including new 5) pass. Total pgtap now: 79 (baseline) + 8 (0024) + 5 (0025) = 92.

- [ ] **Step 2: Commit**

```bash
git add db/schema/user-functional-tags.ts db/migrations/0025_* db/migrations/meta/0025_* db/migrations/meta/_journal.json test/sql/test_migration_0025.sql components/onboarding/functional-tag-picker.tsx
git commit -m "$(cat <<'EOF'
feat(schema): migration 0025 — collapse design_head + lead_designer functional tags

Phase A.2 of org/roles architecture (spec: 768fdc1).

Data collapse:
- UPDATE rows where tag='design_head' → tag='pm'
- UPDATE rows where tag='lead_designer' → tag='designer'
- DELETE post-collapse duplicates first (composite PK violation guard)
- Narrow CHECK constraint to 3 values: pm / designer / developer

Schema TS narrowed:
- FunctionalTag union: 5 values → 3
- VALID_FUNCTIONAL_TAGS array: trimmed
- TAG_LABELS + TAG_ORDER in functional-tag-picker.tsx: 5 entries → 3

Sanity invariant enforced via DO block: any deprecated tag remaining after
the UPDATEs raises and rolls back the migration.

5/5 pgtap regression assertions covering: collapse completeness, CHECK rejection
of both deprecated values, and existing data conformance to the 3-value set.

Production check at Task 0.1 confirmed zero design_head/lead_designer rows
existed (those values shipped with GTM v1 ~hours before Phase A planning,
and no production user picked them yet). Migration is a no-op for data but
locks the type system + DB constraint to the narrower set.
EOF
)"
```

---

## Phase A.3: New transferBillingContact action

### Task 3.1: Create app/actions/billing-contact.ts

**Files:**
- Create: `app/actions/billing-contact.ts`

- [ ] **Step 1: Read the pattern from app/actions/ownership.ts**

Read the existing `app/actions/ownership.ts` to confirm the withAuthContext + Drizzle update shape. The new action mirrors it but targets `is_billing_contact` instead of `role`.

- [ ] **Step 2: Write the new action file**

```typescript
"use server";

import { revalidatePath } from "next/cache";
import { eq, and, ne } from "drizzle-orm";
import { workspaceMembers, auditLog } from "@/db/schema";
import { withAuthContext } from "@/lib/auth-context";

// Phase A.3 — Billing Contact transfer action.
//
// Replaces the prior transferOwnership flow (collapsed in Phase A). The
// distinction "Owner vs Admin" is gone; all elevated permissions are Admin.
// What remains is the single "Billing Contact" designation, which determines
// where Stripe invoices go and where org-deletion confirmation emails are
// routed.
//
// Rules per spec:
// - Only the current BC can transfer their own BC designation
// - Target must be an existing Admin in the same workspace
// - Exactly one BC per workspace; the swap is atomic (clear-then-set in
//   a single transaction)
//
// Future cleanup: the legacy transferOwnership wrapper in app/actions/
// ownership.ts will be deleted after one release cycle.

export type TransferBillingContactInput = {
  newBillingContactUserId: string;
};

export type TransferBillingContactResult =
  | { success: true }
  | { error: string };

export async function transferBillingContact(
  input: TransferBillingContactInput,
): Promise<TransferBillingContactResult> {
  if (!input.newBillingContactUserId?.trim()) {
    return { error: "Pick the new Billing Contact." };
  }

  return withAuthContext(async ({ user, profile, db }) => {
    if (!profile.orgId) return { error: "No workspace" };

    // Caller must be the current BC.
    const [callerRow] = await db
      .select({
        role: workspaceMembers.role,
        isBillingContact: workspaceMembers.isBillingContact,
      })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, profile.orgId),
          eq(workspaceMembers.userId, user.id),
        ),
      );
    if (!callerRow) {
      return { error: "You are not a member of this workspace." };
    }
    if (!callerRow.isBillingContact) {
      return { error: "Only the current Billing Contact can transfer." };
    }

    // Target must be an existing Admin in the same workspace.
    const [targetRow] = await db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, profile.orgId),
          eq(workspaceMembers.userId, input.newBillingContactUserId),
        ),
      );
    if (!targetRow) {
      return { error: "Target user is not a member of this workspace." };
    }
    if (targetRow.role !== "admin" && targetRow.role !== "owner") {
      // 'owner' is vestigial but defensive — if a forgotten row exists, treat it as admin.
      return { error: "Billing Contact must be an Admin. Promote them first." };
    }

    // Self-transfer is a no-op; reject explicitly.
    if (input.newBillingContactUserId === user.id) {
      return { error: "You are already the Billing Contact." };
    }

    // Atomic swap: clear all BCs in this workspace, then set the target.
    // withAuthContext wraps in a transaction so partial-state is impossible.
    await db
      .update(workspaceMembers)
      .set({ isBillingContact: false })
      .where(
        and(
          eq(workspaceMembers.workspaceId, profile.orgId),
          eq(workspaceMembers.isBillingContact, true),
        ),
      );

    await db
      .update(workspaceMembers)
      .set({ isBillingContact: true })
      .where(
        and(
          eq(workspaceMembers.workspaceId, profile.orgId),
          eq(workspaceMembers.userId, input.newBillingContactUserId),
        ),
      );

    await db.insert(auditLog).values({
      workspaceId: profile.orgId,
      actorUserId: user.id,
      eventType: "billing_contact.transferred",
      eventData: {
        from_user_id: user.id,
        to_user_id: input.newBillingContactUserId,
      },
    });

    revalidatePath("/settings/workspace");
    revalidatePath("/settings/billing");
    return { success: true as const };
  }) as Promise<TransferBillingContactResult>;
}
```

- [ ] **Step 3: TypeScript check**

Run: `npx tsc --noEmit`
Expected: clean.

### Task 3.2: Write unit tests for transferBillingContact

**Files:**
- Create: `test/billing-contact-actions.test.ts`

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
  workspaceMembers: {
    workspaceId: "workspace_id",
    userId: "user_id",
    role: "role",
    isBillingContact: "is_billing_contact",
  },
  auditLog: {},
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { transferBillingContact } from "@/app/actions/billing-contact";

describe("transferBillingContact — input validation", () => {
  beforeEach(() => {
    mockSupabaseGetUser.mockReset();
  });

  it("returns error when newBillingContactUserId is empty string", async () => {
    const result = await transferBillingContact({ newBillingContactUserId: "" });
    expect(result).toEqual({ error: "Pick the new Billing Contact." });
  });

  it("returns error when newBillingContactUserId is whitespace", async () => {
    const result = await transferBillingContact({ newBillingContactUserId: "   " });
    expect(result).toEqual({ error: "Pick the new Billing Contact." });
  });

  it("returns Unauthorized when not authenticated", async () => {
    mockSupabaseGetUser.mockResolvedValue({ data: { user: null } });
    const result = await transferBillingContact({ newBillingContactUserId: "user-1" });
    expect(result).toEqual({ error: "Unauthorized", status: 401 });
  });
});
```

- [ ] **Step 2: Run tests**

Run: `npm test -- test/billing-contact-actions.test.ts`
Expected: 3/3 pass.

### Task 3.3: Commit Phase A.3

- [ ] **Step 1: Commit**

```bash
git add app/actions/billing-contact.ts test/billing-contact-actions.test.ts
git commit -m "feat(billing): transferBillingContact server action

Phase A.3 of org/roles architecture (spec: 768fdc1).

New action targets the workspace_members.is_billing_contact flag added in
migration 0024. Rules:
- Caller must be the current BC
- Target must be an existing Admin in the same workspace
- Atomic swap (clear-then-set) — withAuthContext transaction wraps
- Self-transfer rejected explicitly
- Audit log entry: billing_contact.transferred

3 unit tests pin input-validation contracts (empty, whitespace, unauthenticated).
Full mock-chain happy path is deferred to Phase A.5 e2e test update."
```

---

## Phase A.4: Deprecate legacy ownership transfer

### Task 4.1: Convert ownership.ts to deprecated wrapper

**Files:**
- Modify: `app/actions/ownership.ts`

- [ ] **Step 1: Read the existing ownership.ts to confirm shape**

Read `app/actions/ownership.ts`. Note: it currently calls the `transfer_workspace_ownership` RPC (from migration 0014). The new version REPLACES the body but keeps the export signature.

- [ ] **Step 2: Replace the file content**

```typescript
"use server";

import { transferBillingContact } from "./billing-contact";

// DEPRECATED — Phase A of org/roles architecture (spec: 768fdc1).
//
// The Owner permission tier was collapsed into Admin in Phase A (migration
// 0024). Ownership of an org is no longer a distinct concept; what remains
// is the single "Billing Contact" designation.
//
// This wrapper exists for one release cycle to ease callers that still
// reference `transferOwnership`. New code should call `transferBillingContact`
// from app/actions/billing-contact.ts directly.
//
// The old transfer_workspace_ownership Postgres RPC (migration 0014) is no
// longer called by application code. The RPC stays in production as dead
// code; a separate cleanup migration may drop it later.

export async function transferOwnership(formData: FormData) {
  const newOwnerUserId = (formData.get("newOwnerUserId") as string | null) ?? "";
  // The old action also took a demoteCurrentOwnerTo field — irrelevant under the
  // new model (Owner role no longer exists; current "Owner" is already Admin).
  // We just transfer the BC flag.
  return transferBillingContact({ newBillingContactUserId: newOwnerUserId });
}
```

- [ ] **Step 3: TypeScript check**

Run: `npx tsc --noEmit`
Expected: clean.

### Task 4.2: Update lib/structural-role.ts — drop isStructuralOwner

**Files:**
- Modify: `lib/structural-role.ts`

- [ ] **Step 1: Replace isStructuralOwner with isBillingContact**

Replace the file content with:

```typescript
import "server-only";
import { db } from "@/db";
import { workspaceMembers, type WorkspaceRole } from "@/db/schema";
import { and, eq } from "drizzle-orm";

// Structural role lookup for workspace permission gates.
//
// Functional roles (user_functional_tags.tag: pm/designer/developer) describe
// what kind of work a person does — independent of permission. Structural
// roles (workspace_members.role: admin/member/guest) are the source of truth
// for workspace permission gates.
//
// 'owner' is a vestigial enum value retained for backward-compat (Phase A
// of the org/roles architecture, spec 768fdc1, collapsed the Owner tier into
// Admin via migration 0024). No row should have role='owner' after the
// migration; the helpers still tolerate it defensively in case a forgotten
// row exists.
//
// Use these helpers for: sidebar visibility, page-level redirects, form mode
// gating (read-only vs editable), child component capability props.

export async function getStructuralRole(
  userId: string,
  orgId: string,
): Promise<WorkspaceRole | null> {
  const [row] = await db
    .select({ role: workspaceMembers.role })
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, orgId),
        eq(workspaceMembers.userId, userId),
      ),
    );
  return row?.role ?? null;
}

export function isStructuralAdmin(role: WorkspaceRole | null): boolean {
  // 'owner' defensively included; no rows should have this value post-migration 0024.
  return role === "owner" || role === "admin";
}

// Replaces the old isStructuralOwner. Billing Contact is a per-user flag on
// workspace_members, not a role tier. Use this for: "Transfer BC" UI gating,
// org-deletion confirmation email routing, Stripe invoice attribution.
export async function isBillingContact(
  userId: string,
  orgId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ flag: workspaceMembers.isBillingContact })
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, orgId),
        eq(workspaceMembers.userId, userId),
      ),
    );
  return row?.flag ?? false;
}
```

- [ ] **Step 2: Find all consumers of isStructuralOwner**

```bash
grep -rn "isStructuralOwner" --include="*.ts" --include="*.tsx" app/ lib/ components/ test/ 2>&1 | grep -v node_modules
```

Expected hits: `app/(settings)/settings/workspace/page.tsx`, `app/(settings)/settings/profile/page.tsx`. Replace each with `isBillingContact` (which is async — adjust the call sites accordingly).

- [ ] **Step 3: Update app/(settings)/settings/workspace/page.tsx**

In that file:
- Replace the import `import { getStructuralRole, isStructuralAdmin, isStructuralOwner } from "@/lib/structural-role";` with `import { getStructuralRole, isStructuralAdmin, isBillingContact } from "@/lib/structural-role";`
- Replace the usage `const isOwner = isStructuralOwner(structuralRole);` with `const isOwner = await isBillingContact(user.id, profile.orgId);`
- Rename the local variable from `isOwner` to `canTransferBC` (clearer naming for the new model). Search-and-replace within the file.

- [ ] **Step 4: Update app/(settings)/settings/profile/page.tsx**

In that file:
- Same import swap: drop `isStructuralOwner`, add `isBillingContact`.
- Replace `const isOwner = isStructuralOwner(structuralRole);` with `const isOwner = await isBillingContact(user.id, profile.orgId);`
- Rename local variable from `isOwner` to `canTransferBC`.
- If the variable is consumed by JSX conditionals (e.g., `{isOwner && <SomeBanner />}`), update the JSX to use the renamed variable.

- [ ] **Step 5: TypeScript check**

Run: `npx tsc --noEmit`
Expected: clean. If errors mention "isStructuralOwner is not exported", you missed a consumer; grep again and fix.

### Task 4.3: Replace ownership-transfer.tsx with billing-contact-transfer.tsx

**Files:**
- Create: `components/settings/billing-contact-transfer.tsx`
- Delete (in a later step): `components/settings/ownership-transfer.tsx`

- [ ] **Step 1: Read the existing ownership-transfer.tsx**

Read `components/settings/ownership-transfer.tsx`. Note: it has a dropdown of other admins + a confirm checkbox + a submit button. The UX shape stays; only the copy + action target change.

- [ ] **Step 2: Write the new component file**

Copy the existing ownership-transfer.tsx file content into a new file `components/settings/billing-contact-transfer.tsx` with these changes:

- Component name: `OwnershipTransfer` → `BillingContactTransfer`
- Import: `import { transferOwnership } from "@/app/actions/ownership";` → `import { transferBillingContact } from "@/app/actions/billing-contact";`
- Action call: `const result = await transferOwnership(formData);` → `const result = await transferBillingContact({ newBillingContactUserId: <selected-user-id> });` (note the shape change: object input, not FormData)
- All user-facing copy with the word "ownership" → "Billing Contact". Title: "Transfer ownership" → "Transfer Billing Contact". Subtitle: "Move ownership of this workspace to another admin." → "Move the Billing Contact designation to another admin. Stripe invoices will go to them after the transfer."
- The confirmation checkbox copy: "I understand transferring ownership will [...]" → "I understand the new Billing Contact will receive Stripe invoices and org-deletion confirmation emails."
- The "Demote me to..." dropdown (admin/member/guest) — REMOVE entirely. Under the new model the caller stays admin; only the BC flag moves. Simplifies the form.

(The implementer should read the original file in full, copy the structure, and make the above changes in-place. The diff is mechanical.)

- [ ] **Step 3: Update app/(settings)/settings/workspace/page.tsx to mount the new component**

Replace the import `import { OwnershipTransfer } from "@/components/settings/ownership-transfer";` with `import { BillingContactTransfer } from "@/components/settings/billing-contact-transfer";`.

Replace `<OwnershipTransfer ... />` with `<BillingContactTransfer ... />`. Adjust props if the original passed `demoteOptions` (no longer needed) or `currentOwnerName` (rename to `currentBillingContactName`).

- [ ] **Step 4: Delete the old component**

Run: `git rm components/settings/ownership-transfer.tsx`

- [ ] **Step 5: TypeScript + tests + build**

```bash
npx tsc --noEmit
npm test 2>&1 | tail -3
ENABLE_TEST_EMAIL_CAPTURE= npm run build 2>&1 | tail -10
```

Expected: tsc clean, all unit tests pass, build clean.

### Task 4.4: Update existing e2e d2-ownership.spec.ts

**Files:**
- Modify: `e2e/d2-ownership.spec.ts`

- [ ] **Step 1: Read the existing e2e spec**

Read `e2e/d2-ownership.spec.ts`. The 4 tests cover the old ownership-transfer flow. After Phase A, the UI shows BC-transfer instead.

- [ ] **Step 2: Update test assertions to match new copy and behavior**

For each test, replace:
- `page.getByRole("button", { name: /transfer ownership/i })` → `page.getByRole("button", { name: /transfer billing contact/i })`
- Text assertions about "ownership" → "Billing Contact"
- After-transfer assertions: the OLD model demoted the previous owner to admin/member. The NEW model leaves both as admins; only the `is_billing_contact` flag moves. Update DB-state assertions accordingly:
  - `expect(updatedRow.role).toBe('admin')` → no role change to assert; instead assert `expect(updatedRow.isBillingContact).toBe(false)` for the previous BC and `expect(newRow.isBillingContact).toBe(true)` for the new one.

- [ ] **Step 3: Run the e2e spec**

Run: `npm run test:e2e -- e2e/d2-ownership.spec.ts`
Expected: 4/4 pass on the new flow.

If any test fails on a selector that no longer matches, update inline. The intent of each test (owner-vs-member visibility, transfer flow, audit event, sole-owner-blocked) stays valid in the new model — just retargeted to BC instead of role.

### Task 4.5: Commit Phase A.4

- [ ] **Step 1: Run full validation**

```bash
npx tsc --noEmit
npm test 2>&1 | tail -3
npm run test:sql 2>&1 | tail -10
npm run test:e2e -- e2e/d2-ownership.spec.ts 2>&1 | tail -5
ENABLE_TEST_EMAIL_CAPTURE= npm run build 2>&1 | tail -10
```

Expected all clean.

- [ ] **Step 2: Commit**

```bash
git add app/actions/ownership.ts lib/structural-role.ts components/settings/billing-contact-transfer.tsx 'app/(settings)/' e2e/d2-ownership.spec.ts
git rm components/settings/ownership-transfer.tsx 2>/dev/null || true
git commit -m "$(cat <<'EOF'
feat(roles): deprecate transferOwnership; introduce BillingContactTransfer UI

Phase A.4 of org/roles architecture (spec: 768fdc1).

Action layer:
- app/actions/ownership.ts now a 1-screen deprecated wrapper that delegates
  to transferBillingContact (Phase A.3). Kept for one release cycle to ease
  any caller that still references transferOwnership. The old
  transfer_workspace_ownership Postgres RPC (migration 0014) is no longer
  called by application code; stays in production as dead code.

lib/structural-role.ts:
- Removed isStructuralOwner (role-based — doesn't map to new model)
- Added isBillingContact(userId, orgId) async helper
- isStructuralAdmin defensively still accepts 'owner' enum value
- Comment block updated to reflect Phase A semantics

UI swap:
- components/settings/ownership-transfer.tsx DELETED
- components/settings/billing-contact-transfer.tsx NEW (renamed + retargeted)
- "Demote me to..." dropdown removed; under new model the caller stays admin
- Settings page mounts new component
- Profile + workspace settings pages refactored to use isBillingContact
  async helper (call sites awaited)

e2e/d2-ownership.spec.ts updated:
- Selectors retargeted to "Transfer Billing Contact" copy
- DB assertions check is_billing_contact flag instead of role demotion
- 4/4 tests green on the new flow
EOF
)"
```

---

## Phase A.5: CLAUDE.md sync

### Task 5.1: Update Part 19 role-coexistence note

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: Find the existing Part 19 sub-section**

Search for the heading `### Role enums — two parallel systems` in CLAUDE.md (added during GTM v1 Phase 13).

- [ ] **Step 2: Update the sub-section to reflect Phase A**

Replace the existing sub-section content with:

```markdown
### Role enums — three coexisting systems (Phase A simplification)

As of Phase A of the org/roles architecture (2026-05-27, spec 768fdc1),
Lane has THREE role systems that coexist:

- **`profiles.role`** — legacy functional enum (pm / designer / developer / lead / admin).
  Used by ~62 pre-existing call sites for AI prompts and some sidebar
  visibility. Single-valued per user. **Deprecated**: new code should NOT
  read this column. Existing call sites refactor incrementally as features
  touch each site. The column is kept populated for backward-compat.

- **`user_functional_tags.tag`** — narrowed to 3 values: pm / designer /
  developer (Phase A.2 dropped design_head + lead_designer). Users can
  hold multiple tags per workspace. Drives feature routing: intake form
  prominence (PM), unassigned queue visibility (Designer), Dev label
  display (Developer). Lives in `lib/functional-tags.ts` +
  `app/actions/functional-tags.ts`.

- **`workspace_members.role`** — structural workspace permission tier.
  After Phase A.1, only **admin / member / guest** are in active use;
  'owner' enum value is vestigial (no row uses it after migration 0024).
  Use `workspace_members.role` for any admin gating; never use
  `profiles.role` for permission gates (codified at canon-19 "Enum-
  overlap verification across similarly-named columns").

- **`workspace_members.is_billing_contact`** — boolean flag (NOT a role).
  Exactly one Admin per workspace is the Billing Contact. Determines
  Stripe invoice routing + org-deletion email confirmation. Transferable
  via `transferBillingContact` action.

The Phase A migration sequence (0024 + 0025) collapsed the prior
4-tier structural role + 5-tier functional tag down to a 3-tier
structural role + 3-tier functional tag + 1 boolean flag. Phases B
(multi-org) and C (permissions matrix enforcement) build on this
foundation.
```

- [ ] **Step 3: Verify the new content reads cleanly**

Run: `grep -A 30 "### Role enums" CLAUDE.md | head -40`
Expected: shows the new content.

### Task 5.2: Add CHANGELOG entry

**Files:**
- Modify: `CHANGELOG.md`

- [ ] **Step 1: Find today's date heading or create one**

Open `CHANGELOG.md`. Find or create a `## 2026-05-27` heading at the top of the file.

- [ ] **Step 2: Append the Phase A entry**

Under today's date, add:

```markdown
### Changed — Phase A of org/roles architecture (role collapse + Billing Contact)

Migrations 0024 + 0025 + action/component renames. **No user-visible new
features** — pure foundation for Phases B + C. Spec: `DOCS BIG/docs/superpowers/specs/2026-05-27-org-roles-architecture-design.md`
(768fdc1). Plan: `DOCS BIG/docs/superpowers/plans/2026-05-27-phase-a-role-collapse.md`.

- **Migration 0024**: `workspace_members` gains `is_billing_contact boolean`;
  former owner rows backfilled as BC=true; role collapsed to 'admin'.
  Vestigial 'owner' enum value preserved (Postgres ALTER TYPE DROP VALUE
  is unsafe; harmless when no rows use it). 8/8 pgtap regression.
- **Migration 0025**: `user_functional_tags` collapsed from 5 tag values
  to 3 (dropped design_head, lead_designer). CHECK constraint narrowed.
  5/5 pgtap regression.
- `app/actions/billing-contact.ts` NEW: `transferBillingContact` action
  (3 unit tests).
- `app/actions/ownership.ts`: deprecated wrapper delegating to
  transferBillingContact; will delete after one release cycle.
- `lib/structural-role.ts`: removed `isStructuralOwner`; added
  `isBillingContact(userId, orgId)` async helper.
- `components/settings/billing-contact-transfer.tsx` NEW (replaces
  ownership-transfer.tsx, which was deleted).
- Settings pages (workspace + profile) refactored to use new helper.
- e2e/d2-ownership.spec.ts retargeted to BC-transfer flow (4/4 green).

Test count: 279 + 3 = 282 unit. 79 + 8 + 5 = 92 pgtap.
```

### Task 5.3: Final validation + commit

- [ ] **Step 1: Full gate run**

```bash
npx tsc --noEmit
npm test 2>&1 | tail -3
npm run test:sql 2>&1 | tail -10
npm run test:e2e 2>&1 | tail -10
ENABLE_TEST_EMAIL_CAPTURE= npm run build 2>&1 | tail -10
```

Expected:
- tsc clean
- 282/282 unit tests pass
- 92 pgtap assertions pass
- e2e at 27+ pass (26 baseline + 1+ BC-transfer test added/updated; 2 GTM smoke specs still skipped)
- Build clean

- [ ] **Step 2: Commit + push**

```bash
git add CLAUDE.md CHANGELOG.md
git commit -m "docs(roles): Phase A — CLAUDE.md Part 19 update + CHANGELOG entry

Phase A close. Part 19 'Role enums' sub-section rewritten to document
the 3-system coexistence (profiles.role deprecated; user_functional_tags
narrowed to pm/designer/developer; workspace_members.role with vestigial
owner + new is_billing_contact flag).

CHANGELOG documents Phases A.1-A.5 with full migration + refactor list.

Phase B (multi-org + workspace switcher) unblocked next."

git push origin main
```

Expected: CI green across all jobs after ~3-5 minutes.

---

## Done criteria

Phase A is complete when:

1. All 5 sub-phases (A.1 through A.5) committed and pushed
2. CI green on the latest commit
3. Production smoke (after Vercel auto-deploys):
   - Settings → Workspace shows "Transfer Billing Contact" UI (not "Transfer ownership")
   - Existing Admin (former Owner) can transfer BC to another Admin successfully
   - Settings → Members lists members with role + BC flag visible to admins
   - No regressions in: signup, intake form, request lifecycle, gate override
4. CLAUDE.md + CHANGELOG updated
5. The two follow-up cleanup items (delete app/actions/ownership.ts wrapper after one release cycle; drop transfer_workspace_ownership RPC) are tracked in the ROADMAP parking lot

---

## Spec coverage check

Mapping each Phase A spec requirement to its task:

| Spec line | Implementing task |
|---|---|
| Migration 0024 (BC flag + role collapse) | A.1 (Tasks 1.1-1.6) |
| Migration 0025 (functional tag collapse) | A.2 (Tasks 2.1-2.6) |
| Refactor transferOwnership → transferBillingContact | A.3 (Tasks 3.1-3.3) + A.4 (Task 4.1 deprecated wrapper) |
| Refactor permission checks across codebase | A.4 (Task 4.2 — structural-role.ts; defensive 'owner' tolerance in gate-override / lifecycle / members already correct, noted in file structure) |
| Update settings UI | A.4 (Tasks 4.3-4.4) |
| Update CLAUDE.md Part 19 | A.5 (Task 5.1) |
| Workspace_role enum decision | Resolved at top of plan: KEEP 'owner' value (vestigial) |
| Production state verification | Task 0.1 (manual user step before migrations generate) |

All Phase A spec requirements covered.

---

## Risk callouts (from spec; surface to engineer at each phase)

- **Task 0.1 (production verification)**: do this BEFORE generating migration 0024 + 0025. If the production check finds multi-owner or BC-less workspaces, STOP and reconcile manually before the migration runs.
- **Task 1.3 (migration backfill)**: the BC-less invariant DO block is the safety net. If it raises in production, no partial state lands — the entire migration rolls back. Re-investigate the data state.
- **Task 2.1 (functional-tag-picker.tsx update)**: GTM v1 shipped the picker with 5 tag entries. After Phase A.2, the UI must show only 3. Search-and-fix all 5-tag references; tsc will catch most but not all (e.g., the TAG_LABELS Record may still compile if you forget to remove an entry, but the picker will render dead options).
- **Task 4.2 (isStructuralOwner consumers)**: 2 page files use it. Both need async refactoring (the new isBillingContact is async, the old isStructuralOwner was sync). tsc catches this; e2e d2-ownership smoke confirms.
- **Task 4.4 (e2e update)**: the existing 4-test d2-ownership spec depends on the OLD ownership flow shape. Update is mechanical (selectors + DB assertions retargeted to BC flag). If more than 4 selectors need updating per test, the diff is too big — pause and rethink.

---

## Estimated effort

| Sub-phase | Tasks | Estimated hours |
|---|---|---|
| Production state verification | Task 0.1 | 15-30 min (user-side) |
| A.1 — Migration 0024 + pgtap | Tasks 1.1-1.6 | 1.5-2 hours |
| A.2 — Migration 0025 + pgtap | Tasks 2.1-2.6 | 1-1.5 hours |
| A.3 — Billing-contact action + tests | Tasks 3.1-3.3 | 1 hour |
| A.4 — Refactors + UI swap + e2e update | Tasks 4.1-4.5 | 3-4 hours |
| A.5 — Docs sync | Tasks 5.1-5.3 | 30-45 min |
| **Total** | **All** | **~7-9 hours active work** |

Original spec estimate: 10-15h. This more detailed breakdown comes in slightly under, mostly because the refactor surface is small (only 2 pages + 1 action + 1 component touch the isStructuralOwner/transferOwnership symbols).

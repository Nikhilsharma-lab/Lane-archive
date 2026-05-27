ALTER TABLE "workspace_members" ADD COLUMN "is_billing_contact" boolean DEFAULT false NOT NULL;
--> statement-breakpoint

-- Phase A backfill: for each workspace, mark the existing 'owner' row as the
-- initial Billing Contact. Exactly one owner per workspace per the pre-migration
-- invariant (verified manually in Task 0.1 by the user).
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
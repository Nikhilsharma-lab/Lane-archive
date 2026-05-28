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

ALTER TABLE "user_functional_tags" DROP CONSTRAINT "user_functional_tags_tag_check";--> statement-breakpoint
ALTER TABLE "user_functional_tags" ADD CONSTRAINT "user_functional_tags_tag_check" CHECK ("user_functional_tags"."tag" IN ('pm', 'designer', 'developer'));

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

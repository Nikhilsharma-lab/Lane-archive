-- Phase B.1 active-org fallback column (spec: 2026-05-27-org-roles-architecture-design.md,
-- plan: 2026-05-28-phase-b-multi-org.md, lock Q-B-2).
--
-- The lane_active_workspace cookie is the primary mechanism for tracking
-- which workspace a multi-org user is currently viewing. Cookies are
-- request-scoped though — they don't survive logout, device switch,
-- or cookie clear. profiles.last_active_workspace_id is the persisted
-- fallback the resolution chain reads after the cookie + before the
-- earliest-membership fallback.
--
-- Backfill: every existing profile already has org_id set (NOT NULL
-- since migration 0011), so seed last_active_workspace_id = org_id
-- so existing users keep landing on the same workspace they had
-- before Phase B. New signups will set this from the
-- bootstrap_organization_membership RPC's workspace in a later phase
-- (B.2 wires the switcher; B.3 wires + Create Another Workspace).

ALTER TABLE "profiles" ADD COLUMN "last_active_workspace_id" uuid;--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_last_active_workspace_id_organizations_id_fk" FOREIGN KEY ("last_active_workspace_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint

-- Backfill: seed last_active_workspace_id from the legacy org_id
-- so every existing user has a non-NULL fallback.
UPDATE profiles
SET last_active_workspace_id = org_id
WHERE last_active_workspace_id IS NULL
  AND org_id IS NOT NULL;

--> statement-breakpoint

-- Sanity invariant: after backfill, every profile with a non-NULL
-- org_id must also have last_active_workspace_id populated. If this
-- fires, an earlier statement skipped a row and the whole migration
-- rolls back.
DO $$
DECLARE
  v_orphan_count int;
BEGIN
  SELECT COUNT(*) INTO v_orphan_count
  FROM profiles
  WHERE org_id IS NOT NULL
    AND last_active_workspace_id IS NULL;

  IF v_orphan_count > 0 THEN
    RAISE EXCEPTION 'Migration 0026 backfill incomplete: % profile(s) have org_id but NULL last_active_workspace_id', v_orphan_count;
  END IF;
END $$;

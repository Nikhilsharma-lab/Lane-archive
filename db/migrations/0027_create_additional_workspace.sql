-- Phase B.3 — create_additional_workspace RPC (spec: 2026-05-27-org-roles-architecture-design.md
-- line 203; plan: 2026-05-28-phase-b-multi-org.md Task 3.1).
--
-- WHY a new RPC instead of reusing bootstrap_organization_membership:
-- migration 0011's bootstrap_organization_membership has a single-org
-- idempotency guard (lines 99-111): "if the user already has a profile
-- with org_id set, return that existing workspace and heal the membership
-- row". That guard was correct in the one-org-per-user world but makes the
-- RPC structurally incapable of creating a SECOND workspace for an existing
-- user — it early-returns the user's primary org. Phase B (multi-org) needs
-- a creation path with no such guard.
--
-- This RPC ALWAYS creates a new org. Differences from bootstrap_organization_membership:
--   1. No single-org idempotency early-return — every call mints a new org.
--   2. Caller becomes Admin + Billing Contact (Phase A collapsed owner→admin;
--      is_billing_contact is the BC flag). bootstrap made the caller 'owner'.
--   3. profiles.org_id is DELIBERATELY NOT touched. It stays the user's
--      legacy "primary" pointer (Phase B.1 resolveActiveOrgId priority 4).
--      The active workspace is tracked by the lane_active_workspace cookie +
--      profiles.last_active_workspace_id, both flipped by the setActiveOrg
--      action AFTER this RPC returns. A new workspace must not silently
--      repoint the user's primary org.
--   4. Requires the profile to already exist (this is an ADDITIONAL workspace
--      for an established user). First-workspace creation still goes through
--      bootstrap_organization_membership on signup.
--
-- Function-only migration: drizzle-kit silently no-ops on CREATE FUNCTION
-- (no schema diff), so this ships via the manual 3-artifact scaffold
-- (SQL + meta/0027_snapshot.json copied from 0026 with fresh id/prevId +
-- _journal.json idx=27 entry) per WORKING-RULES "Function-only migration
-- scaffold pattern". Same shape as migrations 0014, 0015, 0020.

CREATE OR REPLACE FUNCTION public.create_additional_workspace(
  target_user_id uuid,
  target_org_name text,
  target_org_slug text
)
RETURNS TABLE (org_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  created_org public.organizations;
BEGIN
  -- Guard: the caller must already have a profile. This RPC is for an
  -- EXISTING user creating an additional workspace; first-workspace
  -- bootstrap is bootstrap_organization_membership's job.
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = target_user_id) THEN
    RAISE EXCEPTION 'create_additional_workspace: no profile for user % — first workspace must go through bootstrap_organization_membership', target_user_id;
  END IF;

  -- Always create a new org (no idempotency early-return).
  INSERT INTO public.organizations (name, slug)
  VALUES (target_org_name, target_org_slug)
  RETURNING * INTO created_org;

  -- Caller becomes Admin + Billing Contact of the new org (spec line 203).
  INSERT INTO public.workspace_members (workspace_id, user_id, role, is_billing_contact, invited_by, created_at)
  VALUES (created_org.id, target_user_id, 'admin'::public.workspace_role, true, NULL, now());

  -- Audit the creation. SECURITY DEFINER bypasses audit_log RLS the same
  -- way bootstrap_organization_membership's audit INSERT does.
  INSERT INTO public.audit_log (workspace_id, actor_user_id, event_type, event_data)
  VALUES (created_org.id, target_user_id, 'workspace.created',
    jsonb_build_object('workspace_name', target_org_name, 'slug', target_org_slug, 'additional', true));

  RETURN QUERY SELECT created_org.id;
END;
$$;

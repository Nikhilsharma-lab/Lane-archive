-- =========================================================================
-- 0021_production_reconciliation.sql
-- =========================================================================
-- DRAFT — composed at F3 PART 0 Sub-Step 5. NOT YET APPLIED.
-- Apply: paste-and-run via Supabase Studio SQL Editor against Lane App.
-- Dry-run: paste-and-run against Lane Dev first (must be a clean no-op).
--
-- Strategy A (per Q-F3-1 LOCK; Branch A confirmed post-Probe H):
-- Production = fc7da85 = current main HEAD. All Auth Arc Group C code +
-- Manual QA close + canon review are LIVE. There is no "old code" gap
-- window. 0018 (workspace_members + notifications + stream_guests RLS)
-- folds INTO this single 0021 migration — the new policies only ever
-- meet new code, which is the configuration they were designed against.
-- No 0022; Modify-Clean-Refined split DROPPED per Branch A outcome.
--
-- This migration is idempotent against Lane Dev's fully-applied state
-- AND production's half-applied state. It reconciles the gap surfaced
-- at PART 0 (Probes A-G):
--   - drizzle.__drizzle_migrations empty in production
--   - 0011 half-applied (workspace_members + RPCs in; data layer + FKs +
--     full backfill out)
--   - 0013, 0014, 0016 ENTIRELY ABSENT
--   - 0015 SPLIT (profiles.left_at hand-patched per #78; view absent)
--   - 0017, 0018, 0019 ENTIRELY ABSENT
--   - 0020 ENTIRELY ABSENT
--   - 2 auth.users FKs (profiles.id, workspace_members.user_id) ABSENT
--   - 16 of 17 profiles are §4.1.3 Q1 violators (backfill never ran)
--
-- Body sequence (single atomic transaction; RAISE EXCEPTION aborts whole):
--   1. Schema reconciliation (0011 data layer + 0011/0012 RPCs + 0013 +
--      0014 + 0015 + 0016 COMMENTs + 0020 RPC) — idempotent
--   2. 0017 (audit_log INSERT policy + COMMENT correction supersedes 0016)
--   3. 0019 (is_workspace_admin helper + profiles UPDATE policy)
--   4. 0018 (workspace_members + notifications + stream_guests RLS +
--      workspace_members SELECT/DELETE policies + COMMENT)
--   5. §4.1.3 backfill INSERT + multi-owner-collapse UPDATE
--   6. 2 auth.users FKs — plain ADD CONSTRAINT (safe per Probe G G2=0)
--   7. §4.1.3 invariant assertions — RAISE EXCEPTION on row return
--   8. Ledger backfill — INSERT drizzle.__drizzle_migrations rows for
--      0000-0015 (from Lane Dev probe) + 0021 self-reference. The 5
--      silent-skip-class migrations (0016-0020) have no Dev ledger
--      rows either; their effects fold into 0021's body. See Step 8.
--
-- Composition discipline: source migrations 0011-0020 read end-to-end
-- before composing (canon-19 sub-class B path-list verification + canon
-- "spec-drift mechanical sweep" applied). RPC bodies reproduced verbatim
-- from their latest superseding versions (0011's RPCs replaced by 0012's
-- via CREATE OR REPLACE; 0012's accept_invite_membership further replaced
-- by 0013's team-scoped version).
-- =========================================================================

BEGIN;

-- =========================================================================
-- Step 1 — Schema reconciliation
-- =========================================================================

-- ---------------------------------------------------------------------
-- 1a — 0011 data layer: audit_log + waitlist_approvals tables
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.audit_log (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "actor_user_id" uuid,
  "event_type" text NOT NULL,
  "event_data" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "ip_address" inet,
  "user_agent" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.waitlist_approvals (
  "email" text PRIMARY KEY NOT NULL,
  "approval_token" text DEFAULT encode(gen_random_bytes(24), 'base64') NOT NULL,
  "approved_at" timestamp with time zone,
  "approval_source" text NOT NULL,
  "approved_by" uuid,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

-- waitlist_approvals UNIQUE constraint (idempotent via pg_constraint check)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'waitlist_approvals_approval_token_unique'
      AND conrelid = 'public.waitlist_approvals'::regclass
  ) THEN
    ALTER TABLE public.waitlist_approvals
      ADD CONSTRAINT waitlist_approvals_approval_token_unique UNIQUE(approval_token);
  END IF;
END $$;

-- invites.accepted_by column (idempotent)
ALTER TABLE public.invites
  ADD COLUMN IF NOT EXISTS accepted_by uuid;

-- audit_log indexes (idempotent)
CREATE INDEX IF NOT EXISTS audit_log_workspace_time
  ON public.audit_log USING btree (workspace_id, created_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS audit_log_actor_time
  ON public.audit_log USING btree (actor_user_id, created_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS audit_log_event_type
  ON public.audit_log USING btree (event_type, created_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS waitlist_pending
  ON public.waitlist_approvals USING btree (created_at DESC NULLS LAST)
  WHERE approved_at IS NULL;

-- audit_log FK to organizations (idempotent via pg_constraint check)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'audit_log_workspace_id_organizations_id_fk'
      AND conrelid = 'public.audit_log'::regclass
  ) THEN
    ALTER TABLE public.audit_log
      ADD CONSTRAINT audit_log_workspace_id_organizations_id_fk
      FOREIGN KEY (workspace_id) REFERENCES public.organizations(id)
      ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;

-- invites.accepted_by FK to auth.users (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'invites_accepted_by_auth_users_id_fk'
      AND conrelid = 'public.invites'::regclass
  ) THEN
    ALTER TABLE public.invites
      ADD CONSTRAINT invites_accepted_by_auth_users_id_fk
      FOREIGN KEY (accepted_by) REFERENCES auth.users(id)
      ON DELETE set null ON UPDATE no action;
  END IF;
END $$;

-- audit_log.actor_user_id FK to auth.users (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'audit_log_actor_user_id_auth_users_id_fk'
      AND conrelid = 'public.audit_log'::regclass
  ) THEN
    ALTER TABLE public.audit_log
      ADD CONSTRAINT audit_log_actor_user_id_auth_users_id_fk
      FOREIGN KEY (actor_user_id) REFERENCES auth.users(id)
      ON DELETE set null ON UPDATE no action;
  END IF;
END $$;

-- waitlist_approvals.approved_by FK to auth.users (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'waitlist_approvals_approved_by_auth_users_id_fk'
      AND conrelid = 'public.waitlist_approvals'::regclass
  ) THEN
    ALTER TABLE public.waitlist_approvals
      ADD CONSTRAINT waitlist_approvals_approved_by_auth_users_id_fk
      FOREIGN KEY (approved_by) REFERENCES auth.users(id)
      ON DELETE set null ON UPDATE no action;
  END IF;
END $$;

-- waitlist_approvals.approval_source CHECK constraint (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'waitlist_approvals_approval_source_check'
      AND conrelid = 'public.waitlist_approvals'::regclass
  ) THEN
    ALTER TABLE public.waitlist_approvals
      ADD CONSTRAINT waitlist_approvals_approval_source_check
      CHECK (approval_source IN ('auto', 'manual', 'admin', 'campaign'));
  END IF;
END $$;

-- RLS enable on audit_log + waitlist_approvals (idempotent — no-op if enabled)
-- Per 0011 lines 60-61. audit_log RLS enable is what creates the
-- Phase 2 audit_log emission surface; 0017's policy (Step 2 below)
-- makes it work for authenticated role.
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.waitlist_approvals ENABLE ROW LEVEL SECURITY;

-- REVOKE UPDATE/DELETE on audit_log (idempotent — no-op if already revoked)
-- Per 0011 line 69. Enforces append-only at the GRANT layer (RLS alone
-- doesn't block service_role).
REVOKE UPDATE, DELETE ON public.audit_log FROM PUBLIC, authenticated, anon, service_role;

-- ---------------------------------------------------------------------
-- 1b — 0013 schema: invites.team_id + team_role columns + FK + index
-- (0010 already defined team_role enum; production has it)
-- ---------------------------------------------------------------------

ALTER TABLE public.invites ADD COLUMN IF NOT EXISTS team_id uuid;
ALTER TABLE public.invites ADD COLUMN IF NOT EXISTS team_role public.team_role;

-- invites.team_id FK to projects (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'invites_team_id_projects_id_fk'
      AND conrelid = 'public.invites'::regclass
  ) THEN
    ALTER TABLE public.invites
      ADD CONSTRAINT invites_team_id_projects_id_fk
      FOREIGN KEY (team_id) REFERENCES public.projects(id)
      ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;

-- Partial unique index: one pending invite per (email, org_id) pair
-- (idempotent — CREATE UNIQUE INDEX IF NOT EXISTS)
CREATE UNIQUE INDEX IF NOT EXISTS invites_unique_pending_per_email_org
  ON public.invites (email, org_id)
  WHERE accepted_at IS NULL;

-- ---------------------------------------------------------------------
-- 1c — 0015 schema: profiles.left_at + orphaned_workspaces view
-- (profiles.left_at already hand-patched in production per #78; idempotent
-- ADD covers Lane Dev parity)
-- ---------------------------------------------------------------------

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS left_at timestamp with time zone;

CREATE OR REPLACE VIEW public.orphaned_workspaces AS
SELECT
  o.id,
  o.name,
  o.slug,
  o.created_at
FROM public.organizations o
WHERE NOT EXISTS (
  SELECT 1
  FROM public.workspace_members wm
  WHERE wm.workspace_id = o.id
    AND wm.role IN ('owner', 'admin')
);

-- ---------------------------------------------------------------------
-- 1d — 0011/0012 RPC: bootstrap_organization_membership
-- (uses 0012's corrected version with profiles.org_id qualified; 0011's
-- version had OUT-param ambiguity bug)
-- ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.bootstrap_organization_membership(
  target_user_id uuid,
  target_org_name text,
  target_org_slug text,
  target_full_name text,
  target_email text
)
RETURNS TABLE (org_id uuid, profile_created boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  existing_workspace_id uuid;
  created_org public.organizations;
BEGIN
  -- Idempotency guard: if profile already exists, return its workspace_id
  -- and heal any missing workspace_members row (partial-failure recovery)
  SELECT profiles.org_id INTO existing_workspace_id   -- qualified per 0012 fix
  FROM public.profiles
  WHERE id = target_user_id;

  IF existing_workspace_id IS NOT NULL THEN
    INSERT INTO public.workspace_members (workspace_id, user_id, role, invited_by, created_at)
    VALUES (existing_workspace_id, target_user_id, 'owner'::public.workspace_role, NULL, now())
    ON CONFLICT (workspace_id, user_id) DO NOTHING;
    RETURN QUERY SELECT existing_workspace_id, false;
    RETURN;
  END IF;

  -- Fresh bootstrap path
  INSERT INTO public.organizations (name, slug)
  VALUES (target_org_name, target_org_slug)
  RETURNING * INTO created_org;

  INSERT INTO public.profiles (id, org_id, full_name, email, role)
  VALUES (target_user_id, created_org.id, target_full_name, target_email, 'lead'::public.role);

  INSERT INTO public.workspace_members (workspace_id, user_id, role, invited_by, created_at)
  VALUES (created_org.id, target_user_id, 'owner'::public.workspace_role, NULL, now());

  INSERT INTO public.audit_log (workspace_id, actor_user_id, event_type, event_data)
  VALUES (created_org.id, target_user_id, 'workspace.created',
    jsonb_build_object('workspace_name', target_org_name, 'slug', target_org_slug));

  RETURN QUERY SELECT created_org.id, true;
END;
$$;

-- ---------------------------------------------------------------------
-- 1e — 0013 RPC: accept_invite_membership (team-scoped final version,
-- supersedes 0011 and 0012; verbatim from 0013)
-- ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.accept_invite_membership(
  invite_token text,
  target_user_id uuid,
  target_full_name text,
  target_email text
)
RETURNS TABLE (org_id uuid, profile_created boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  invite_row public.invites%ROWTYPE;
  existing_profile public.profiles%ROWTYPE;
  created_profile boolean := false;
BEGIN
  -- 1. Invite lookup
  SELECT *
  INTO invite_row
  FROM public.invites
  WHERE token = invite_token
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid invite link';
  END IF;

  -- 2. Expiry check
  IF now() > invite_row.expires_at THEN
    RAISE EXCEPTION 'This invite has expired. Ask your team lead to send a new one.';
  END IF;

  -- 3. Email match check
  IF lower(trim(target_email)) <> lower(trim(invite_row.email)) THEN
    RAISE EXCEPTION 'This invite was sent to a different email address';
  END IF;

  -- 4. Idempotency guard (accepted_at IS NOT NULL)
  IF invite_row.accepted_at IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.profiles
               WHERE profiles.id = target_user_id
                 AND profiles.org_id = invite_row.org_id) THEN
      RETURN QUERY SELECT invite_row.org_id, false;
      RETURN;
    ELSE
      RETURN QUERY SELECT NULL::uuid, false;
      RETURN;
    END IF;
  END IF;

  -- Profile: create if absent
  SELECT *
  INTO existing_profile
  FROM public.profiles
  WHERE id = target_user_id
  LIMIT 1;

  IF NOT FOUND THEN
    INSERT INTO public.profiles (id, org_id, full_name, email, role)
    VALUES (
      target_user_id,
      invite_row.org_id,
      target_full_name,
      target_email,
      invite_row.role::public.role
    );
    created_profile := true;
  END IF;

  -- workspace_members: hardcoded 'member' for invite-accepted joins
  INSERT INTO public.workspace_members (workspace_id, user_id, role, invited_by, created_at)
  VALUES (
    invite_row.org_id,
    target_user_id,
    'member'::public.workspace_role,
    invite_row.invited_by,
    now()
  )
  ON CONFLICT (workspace_id, user_id) DO NOTHING;

  -- Path C: team-scoping INSERT into project_members. Fires only when
  -- invite is team-scoped. Drizzle `teamId` = SQL `project_id`.
  IF invite_row.team_id IS NOT NULL THEN
    INSERT INTO public.project_members (project_id, user_id, team_role)
    VALUES (
      invite_row.team_id,
      target_user_id,
      invite_row.team_role
    )
    ON CONFLICT (project_id, user_id) DO NOTHING;
  END IF;

  -- Audit log: Pattern (ii) per B2 — flat keys, team_id/team_role
  -- included only when invite is team-scoped
  INSERT INTO public.audit_log (workspace_id, actor_user_id, event_type, event_data)
  VALUES (
    invite_row.org_id,
    target_user_id,
    'member.joined',
    CASE WHEN invite_row.team_id IS NOT NULL
      THEN jsonb_build_object(
        'invite_id', invite_row.id,
        'invited_by', invite_row.invited_by,
        'role', invite_row.role,
        'team_id', invite_row.team_id,
        'team_role', invite_row.team_role
      )
      ELSE jsonb_build_object(
        'invite_id', invite_row.id,
        'invited_by', invite_row.invited_by,
        'role', invite_row.role
      )
    END
  );

  -- Mark invite accepted
  UPDATE public.invites
  SET accepted_at = now(),
      accepted_by = target_user_id
  WHERE id = invite_row.id;

  RETURN QUERY SELECT invite_row.org_id, created_profile;
END;
$$;

-- ---------------------------------------------------------------------
-- 1f — 0014 RPC: transfer_workspace_ownership (verbatim from 0014)
-- ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.transfer_workspace_ownership(
  target_workspace_id uuid,
  new_owner_user_id uuid,
  demote_current_owner_to text DEFAULT 'admin'
)
RETURNS TABLE (success boolean, message text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  current_owner_id uuid;
  new_owner_member_exists boolean;
BEGIN
  -- 0. Validate demote target parameter
  IF demote_current_owner_to NOT IN ('admin', 'member', 'guest') THEN
    RETURN QUERY SELECT false,
      'Invalid demote target: must be admin, member, or guest';
    RETURN;
  END IF;

  -- 1. Fetch current owner for target workspace
  SELECT user_id INTO current_owner_id
  FROM public.workspace_members
  WHERE workspace_members.workspace_id = target_workspace_id
    AND role = 'owner';

  IF current_owner_id IS NULL THEN
    RETURN QUERY SELECT false, 'Workspace has no current owner';
    RETURN;
  END IF;

  -- 2. Validate caller is the current owner
  IF current_owner_id != auth.uid() THEN
    RETURN QUERY SELECT false,
      'Only the current owner can transfer ownership';
    RETURN;
  END IF;

  -- 3. Reject self-transfer
  IF current_owner_id = new_owner_user_id THEN
    RETURN QUERY SELECT false, 'New owner is already the current owner';
    RETURN;
  END IF;

  -- 4. Validate new owner is a workspace member
  SELECT EXISTS (
    SELECT 1 FROM public.workspace_members
    WHERE workspace_members.workspace_id = target_workspace_id
      AND user_id = new_owner_user_id
  ) INTO new_owner_member_exists;

  IF NOT new_owner_member_exists THEN
    RETURN QUERY SELECT false,
      'New owner is not a member of this workspace';
    RETURN;
  END IF;

  -- Atomic ownership swap
  UPDATE public.workspace_members
  SET role = demote_current_owner_to::public.workspace_role
  WHERE workspace_members.workspace_id = target_workspace_id
    AND user_id = current_owner_id;

  UPDATE public.workspace_members
  SET role = 'owner'::public.workspace_role
  WHERE workspace_members.workspace_id = target_workspace_id
    AND user_id = new_owner_user_id;

  -- Mirror to organizations.owner_id
  UPDATE public.organizations
  SET owner_id = new_owner_user_id
  WHERE id = target_workspace_id;

  -- Audit log
  INSERT INTO public.audit_log (
    workspace_id, actor_user_id, event_type, event_data
  )
  VALUES (
    target_workspace_id,
    auth.uid(),
    'ownership.transferred',
    jsonb_build_object(
      'from_user_id', current_owner_id,
      'to_user_id', new_owner_user_id,
      'demoted_to', demote_current_owner_to
    )
  );

  RETURN QUERY SELECT true, 'Ownership transferred successfully';
END;
$$;

-- ---------------------------------------------------------------------
-- 1g — 0016 lockdown COMMENTs (verbatim; audit_log COMMENT will be
-- superseded by 0017's correction in Step 2 below)
-- ---------------------------------------------------------------------

COMMENT ON TABLE public.audit_log IS
  'Append-only audit trail. RLS enabled with ZERO policies INTENTIONALLY: '
  'all writes go through SECURITY DEFINER RPCs (e.g. transfer_workspace_ownership, '
  'accept_invite_membership) which bypass RLS by design. Migration 0011 also '
  'REVOKEs UPDATE,DELETE from authenticated, anon, service_role to enforce '
  'append-only semantics. DO NOT add permissive policies — would defeat the '
  'lockdown. See issue #96.';

COMMENT ON TABLE public.waitlist_approvals IS
  'Waitlist approval records. RLS enabled with ZERO policies INTENTIONALLY: '
  'written exclusively by ops/admin tooling via service-role connections. '
  'DO NOT add permissive policies — would expose approval state to '
  'unauthenticated users. See issue #96.';

-- ---------------------------------------------------------------------
-- 1h — 0020 RPC: cleanup_sample_profiles (verbatim from 0020)
-- ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.cleanup_sample_profiles()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_user_ids uuid[];
  v_project_ids uuid[];
  v_deleted_requests int := 0;
  v_deleted_project_members int := 0;
  v_deleted_projects int := 0;
  v_deleted_profiles int := 0;
  v_deleted_users int := 0;
BEGIN
  -- Capture sample project_ids + user_ids BEFORE any DELETE
  SELECT array_agg(id) INTO v_project_ids
  FROM public.projects
  WHERE is_sample = true;

  SELECT array_agg(id) INTO v_user_ids
  FROM public.profiles
  WHERE is_sample = true;

  -- Idempotent no-op
  IF (v_project_ids IS NULL OR array_length(v_project_ids, 1) IS NULL)
     AND (v_user_ids IS NULL OR array_length(v_user_ids, 1) IS NULL) THEN
    RETURN jsonb_build_object(
      'deleted_requests', 0,
      'deleted_project_members', 0,
      'deleted_projects', 0,
      'deleted_profiles', 0,
      'deleted_users', 0
    );
  END IF;

  -- Step 1: Delete requests scoped to sample projects
  IF v_project_ids IS NOT NULL AND array_length(v_project_ids, 1) IS NOT NULL THEN
    DELETE FROM public.requests
    WHERE project_id = ANY(v_project_ids);
    GET DIAGNOSTICS v_deleted_requests = ROW_COUNT;
  END IF;

  -- Step 2: Delete project_members scoped to sample projects
  IF v_project_ids IS NOT NULL AND array_length(v_project_ids, 1) IS NOT NULL THEN
    DELETE FROM public.project_members
    WHERE project_id = ANY(v_project_ids);
    GET DIAGNOSTICS v_deleted_project_members = ROW_COUNT;
  END IF;

  -- Step 3: Delete sample projects
  IF v_project_ids IS NOT NULL AND array_length(v_project_ids, 1) IS NOT NULL THEN
    DELETE FROM public.projects
    WHERE id = ANY(v_project_ids);
    GET DIAGNOSTICS v_deleted_projects = ROW_COUNT;
  END IF;

  -- Step 4: Delete sample profiles
  IF v_user_ids IS NOT NULL AND array_length(v_user_ids, 1) IS NOT NULL THEN
    DELETE FROM public.profiles
    WHERE id = ANY(v_user_ids);
    GET DIAGNOSTICS v_deleted_profiles = ROW_COUNT;
  END IF;

  -- Step 5: Delete corresponding auth.users entries
  IF v_user_ids IS NOT NULL AND array_length(v_user_ids, 1) IS NOT NULL THEN
    DELETE FROM auth.users
    WHERE id = ANY(v_user_ids);
    GET DIAGNOSTICS v_deleted_users = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object(
    'deleted_requests', v_deleted_requests,
    'deleted_project_members', v_deleted_project_members,
    'deleted_projects', v_deleted_projects,
    'deleted_profiles', v_deleted_profiles,
    'deleted_users', v_deleted_users
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.cleanup_sample_profiles() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cleanup_sample_profiles() TO service_role;

COMMENT ON FUNCTION public.cleanup_sample_profiles() IS
  'Removes all sample-team rows (where is_sample = true) plus their
   auth.users entries. Service-role only (SECURITY DEFINER + REVOKE
   PUBLIC + GRANT service_role). Returns jsonb with per-step row
   counts. Idempotent. Per Auth Arc spec DOCS BIG/docs/auth-arc-spec.md
   §4.1 (Q-AUTH-4 option (c) impl). 5-step FK-safe order:
   requests -> project_members -> projects -> profiles -> auth.users.';

-- =========================================================================
-- Step 2 — 0017: audit_log INSERT policy + COMMENT correction
-- =========================================================================
-- DROP+CREATE pattern for policy idempotency (PG14 doesn't support
-- CREATE POLICY IF NOT EXISTS).

DROP POLICY IF EXISTS "audit_log_insert_for_own_workspace" ON public.audit_log;

CREATE POLICY "audit_log_insert_for_own_workspace" ON public.audit_log
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_current_org_member(workspace_id)
    AND (
      actor_user_id IS NULL
      OR actor_user_id = public.current_app_user_id()
    )
  );

-- COMMENT correction supersedes 0016's audit_log COMMENT applied in 1g.
COMMENT ON TABLE public.audit_log IS
  'Append-only audit log of state-changing events. INSERT permitted '
  'for the authenticated role under workspace_id and actor_user_id '
  'constraints (see audit_log_insert_for_own_workspace policy from '
  'migration 0017, plus pre-auth BYPASSRLS paths via @/db). UPDATE '
  'and DELETE remain service-role-only per migration 0011 REVOKE. '
  'Migration 0016 (PR #96) introduced an earlier service-role-only '
  'comment that was accurate at migration 0011 compose time but '
  'became inaccurate once F1 added authenticated-role emissions '
  'and PR #94 (#71) activated RLS enforcement; this comment '
  'supersedes that one.';

-- =========================================================================
-- Step 3 — 0019: is_workspace_admin helper + profiles UPDATE policy
-- =========================================================================
-- CREATE OR REPLACE FUNCTION is idempotent. DROP+CREATE policy
-- preserves 0019's design (replaces 0005's functional-admin policy
-- with structural-admin via the new helper).

CREATE OR REPLACE FUNCTION public.is_workspace_admin(workspace_id_param uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.workspace_members
    WHERE workspace_id = workspace_id_param
      AND user_id = public.current_app_user_id()
      AND role IN ('owner', 'admin')
  );
$$;

REVOKE ALL ON FUNCTION public.is_workspace_admin(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_workspace_admin(uuid) TO authenticated;

COMMENT ON FUNCTION public.is_workspace_admin(uuid) IS
  'Structural admin check via workspace_members.role (owner/admin). '
  'SECURITY DEFINER to bypass RLS during policy evaluation (avoids '
  'recursion + lifts workspace_members SELECT visibility gate from '
  'migration 0018). Use in RLS policies that need workspace-admin gating; '
  'replaces the pre-discipline functional pattern current_app_role() = '
  '''admin''. Other functional-admin policies (HIGH-2: idea_validations, '
  'figma_connections, weekly_digests, proactive_alerts, invites) deferred '
  'to RLS Architectural Cleanup Arc — not actively breaking under '
  'owners-as-''lead'' bootstrap.';

-- Replace HIGH-1 policy with structural admin via the new helper.
-- DROP + CREATE pattern (Postgres doesn't support ALTER POLICY for clauses).
DROP POLICY IF EXISTS "profiles_update_self_or_admin" ON public.profiles;

CREATE POLICY "profiles_update_self_or_admin" ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (
    public.is_current_org_member(org_id)
    AND (
      id = public.current_app_user_id()
      OR public.is_workspace_admin(org_id)
    )
  )
  WITH CHECK (
    public.is_current_org_member(org_id)
    AND (
      id = public.current_app_user_id()
      OR public.is_workspace_admin(org_id)
    )
  );

-- =========================================================================
-- Step 4 — 0018: workspace_members + notifications + stream_guests RLS
-- =========================================================================
-- Per Branch A (Probe H1 = fc7da85 = main HEAD): production is fully
-- caught up on Lane code. The new RLS policies + ENABLE statements meet
-- only the code they were designed against (current main); no gap-
-- window risk on /api/notifications + /api/inbox.
--
-- Folded verbatim from db/migrations/0018_workspace_members_rls_policies.sql.
-- DROP+CREATE pattern for policy idempotency.

-- Idempotent RLS-enable backfill (no-op if already enabled in live DB).
ALTER TABLE public.workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stream_guests ENABLE ROW LEVEL SECURITY;

-- Workspace-scoped SELECT policy (idempotent via DROP IF EXISTS).
DROP POLICY IF EXISTS "workspace_members_select_own_workspace" ON public.workspace_members;
CREATE POLICY "workspace_members_select_own_workspace" ON public.workspace_members
  FOR SELECT
  TO authenticated
  USING (workspace_id = public.current_app_org_id());

-- Workspace-scoped DELETE policy (idempotent via DROP IF EXISTS).
-- Permissive — fine-grained admin/self enforcement happens at app layer
-- (members.ts callerMembership.role check BEFORE the DELETE).
DROP POLICY IF EXISTS "workspace_members_delete_own_workspace" ON public.workspace_members;
CREATE POLICY "workspace_members_delete_own_workspace" ON public.workspace_members
  FOR DELETE
  TO authenticated
  USING (workspace_id = public.current_app_org_id());

-- Documentation comment for future readers + tooling.
COMMENT ON TABLE public.workspace_members IS
  'Workspace membership table. RLS enabled in live DB since early 2026 '
  '(Studio UI); migration 0018 brings repo to source-of-truth and adds '
  'workspace-scoped SELECT + DELETE policies (via current_app_org_id()). '
  'INSERT/UPDATE via SECURITY DEFINER RPCs (bootstrap_organization_membership, '
  'accept_invite_membership, transfer_workspace_ownership) bypass RLS. '
  'Action-layer admin/self checks (members.ts callerMembership.role) are '
  'the fine-grained security boundary; RLS provides workspace-scoping '
  'defense-in-depth.';

-- NOTE: notifications + stream_guests have RLS enabled with ZERO policies
-- post-this-migration. Per 0018 design + parking-lot: SELECT/INSERT/UPDATE/
-- DELETE policies deferred to RLS Architectural Cleanup Arc. Under
-- authenticated role, /api/notifications and /api/inbox will return []
-- (silent-narrow surface tracked in ROADMAP). Pre-customer state; acceptable.

-- =========================================================================
-- Step 5 — §4.1.3 backfill INSERT + multi-owner-collapse UPDATE
-- =========================================================================
-- Per user-flows-spec.md §4.1.3 (small-scale single-query path). Targets
-- the 16 C1 violators surfaced at Probe E (E1=17 total, 16 missing
-- workspace_members rows, all is_sample=false). Per Probe G G2=0, all
-- 17 profiles have auth.users backing — the backfill INSERT will not
-- fire any FK violations.
--
-- Mapping: profiles.role IN ('lead','admin') → workspace_members.role = 'owner'
--          other profile roles                → workspace_members.role = 'member'
--
-- Multi-owner cases (2 of 5 violator orgs land multi-owner per analysis:
-- b0c66017 = 2 owners; 86e5c9f8 = 3 owners) are demoted by the collapse
-- UPDATE below. Earliest-by-created_at retains 'owner'; rest demote to
-- 'admin'.
-- =========================================================================

INSERT INTO public.workspace_members (workspace_id, user_id, role, invited_by, created_at)
SELECT
  p.org_id,
  p.id,
  CASE
    WHEN p.role IN ('lead', 'admin') THEN 'owner'::public.workspace_role
    ELSE 'member'::public.workspace_role
  END,
  NULL,
  p.created_at
FROM public.profiles p
LEFT JOIN public.workspace_members wm ON wm.user_id = p.id AND wm.workspace_id = p.org_id
WHERE wm.user_id IS NULL
ON CONFLICT (workspace_id, user_id) DO NOTHING;

-- Multi-owner collapse: per §4.1.3 ranked_owners CTE. Mandatory step;
-- without it, Q2 invariant (Step 6) fails on 2 of 5 violator orgs and
-- the whole transaction rolls back.
WITH ranked_owners AS (
  SELECT workspace_id, user_id, created_at,
    ROW_NUMBER() OVER (PARTITION BY workspace_id ORDER BY created_at ASC) AS rn
  FROM public.workspace_members
  WHERE role = 'owner'::public.workspace_role
)
UPDATE public.workspace_members
SET role = 'admin'::public.workspace_role
FROM ranked_owners
WHERE workspace_members.workspace_id = ranked_owners.workspace_id
  AND workspace_members.user_id = ranked_owners.user_id
  AND ranked_owners.rn > 1;

-- =========================================================================
-- Step 6 — Add 2 auth.users FKs (plain ADD CONSTRAINT)
-- =========================================================================
-- Per Q-F3-1 LOCK: plain ADD, no EXCEPTION handling. Safe per Probe G
-- G2=0 (no auth.users-orphaned profiles). Idempotent via pg_constraint
-- check (handles Lane Dev no-op + production add).

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'profiles_id_auth_users_id_fk'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_id_auth_users_id_fk
      FOREIGN KEY (id) REFERENCES auth.users(id)
      ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'workspace_members_user_id_auth_users_id_fk'
      AND conrelid = 'public.workspace_members'::regclass
  ) THEN
    ALTER TABLE public.workspace_members
      ADD CONSTRAINT workspace_members_user_id_auth_users_id_fk
      FOREIGN KEY (user_id) REFERENCES auth.users(id)
      ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;

-- =========================================================================
-- Step 7 — §4.1.3 invariant assertions
-- =========================================================================
-- Q1: every profile has a workspace_members row
-- Q2: every workspace has exactly one owner
-- RAISE EXCEPTION on either → entire transaction rolls back.

DO $$
DECLARE
  v_q1_count int;
  v_q2_count int;
BEGIN
  -- Q1: every profile should have a workspace_members row
  SELECT count(*) INTO v_q1_count
  FROM public.profiles p
  LEFT JOIN public.workspace_members wm
    ON wm.user_id = p.id AND wm.workspace_id = p.org_id
  WHERE wm.user_id IS NULL;

  IF v_q1_count > 0 THEN
    RAISE EXCEPTION
      '§4.1.3 invariant Q1 violation: % profile(s) have no workspace_members row. Transaction aborted; production state unchanged.',
      v_q1_count;
  END IF;

  -- Q2: every workspace should have exactly one owner
  SELECT count(*) INTO v_q2_count
  FROM (
    SELECT workspace_id
    FROM public.workspace_members
    WHERE role = 'owner'
    GROUP BY workspace_id
    HAVING count(*) != 1
  ) violators;

  IF v_q2_count > 0 THEN
    RAISE EXCEPTION
      '§4.1.3 invariant Q2 violation: % workspace(s) have != 1 owner. Transaction aborted; production state unchanged.',
      v_q2_count;
  END IF;

  RAISE NOTICE '§4.1.3 invariants pass: Q1 = 0 rows, Q2 = 0 violator workspaces.';
END $$;

-- =========================================================================
-- Step 8 — Ledger backfill (drizzle.__drizzle_migrations)
-- =========================================================================
-- Ledger backfill: 17 rows total = 16 from Lane Dev probe (idx=0..15,
-- migrations 0000-0015) + 0021's self-reference row.
--
-- Lane Dev's ledger has only 16 rows because migrations 0016-0020 are
-- silent-skip class (function-only, policy-only, COMMENT-only) — they
-- were hand-applied via tsx-script + raw SQL execution per Lane's
-- documented "Function-only migration scaffold pattern" (WORKING-RULES.md
-- §1419+); drizzle-kit migrate never ran them, so no ledger rows exist
-- in Lane Dev for them. Production after this migration applies will
-- have the SAME structural ledger shape — 0000-0015 + 0021 — which is
-- honest accounting: 0016-0020's effects are folded INTO 0021's body
-- (Steps 1-7), so a single row for 0021 with when=1778758879855
-- supersedes them in the "latest applied" sense.
--
-- Per Finding 2 (drizzle-orm/pg-core/dialect.js migrate logic): only the
-- latest row's created_at matters for future drizzle-kit migrate
-- ordering; existing-row hashes are never re-read. 0021's when
-- (1778758879855) > Dev's latest applied (1777357918203 = idx=15) so
-- future drizzle-kit migrate runs correctly resume from 0022+.
--
-- Idempotent against Lane Dev (no duplicate hash inserts) via WHERE
-- NOT EXISTS check.
-- ─────────────────────────────────────────────────────────────────────

-- Ensure drizzle schema + table exist (idempotent; production's table
-- may not exist yet — pg-core dialect.js:47-53 shape).
CREATE SCHEMA IF NOT EXISTS drizzle;

CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (
  id SERIAL PRIMARY KEY,
  hash text NOT NULL,
  created_at bigint
);

-- Ledger backfill: 17 rows = 16 from Lane Dev probe (0000-0015) + 0021
-- self-reference. The 5 silent-skip-class migrations (0016, 0017, 0018,
-- 0019, 0020) have no rows in Lane Dev's ledger either — their effects
-- are folded INTO 0021's body, so 0021's row supersedes them in the
-- "latest applied" sense. Per Finding 2 (drizzle-orm/pg-core/dialect.js
-- migrate logic): only the latest row's created_at matters for future
-- drizzle-kit migrate ordering; existing-row hashes are never re-read.
-- 0021's when (1778758879855) > Dev's latest applied (1777357918203 =
-- idx=15) so future drizzle-kit migrate runs correctly resume from 0022+.
INSERT INTO drizzle.__drizzle_migrations (hash, created_at)
SELECT * FROM (VALUES
  -- 0000_youthful_puma
  ('c7ab61984761fc1bc9733a5e9854728d9714c01265aa50008d02fc559027d701', 1775196942881::bigint),
  -- 0001_certain_santa_claus
  ('f381229812501315958e1d21a2321214b2a47b983a5fb7cf57a8408423bf7f5e', 1775210006265::bigint),
  -- 0002_cheerful_the_executioner
  ('46efee54b69cc0167c546fb720ba66b8be4c397c0494b4dbd5290ae766ff080a', 1775505038908::bigint),
  -- 0003_icy_hemingway
  ('2cb11bb90f3f5c4e5c7f8bd54518f56c3b54b63b02e0d3165d1a89c6db7c2cfa', 1775549761862::bigint),
  -- 0004_curvy_vulcan
  ('bb5dd13f8e26d32424202351912cc63c7b0891f68518abf54ad2b9d51245b493', 1775619390460::bigint),
  -- 0005_brisk_canary
  ('7632cf25497f8c53a478630ac235efdef73e3c37dbae15a650db12db8975ad38', 1775730600000::bigint),
  -- 0006_alert_rls_tighten
  ('f48552d9dfd034189655119babe9fd924516b88b784f6079db7e876e883ab8fd', 1775817000000::bigint),
  -- 0007_fancy_wild_pack
  ('9466c557bbacfa8a4bed82507b00d50e5b3d0a3bfc26f220f9dfd2c76d9ac289', 1775819705403::bigint),
  -- 0008_ordinary_warbird
  ('dc5dd7578266e93c27a0ad9a1823bb20e605aedf7816e2a3ed2908ff5ae7f89a', 1775819796074::bigint),
  -- 0009_rls_coverage_0007
  ('17402ab325f3926371cc31e5582f6f5309189e0a86f2067413c207a975aed7f0', 1776772800000::bigint),
  -- 0010_catchup_orphan_schema
  ('6eadf67df1b509d89b20ada2f5fb60990301935d24637c678e8f924ee171ddd0', 1776859200000::bigint),
  -- 0011_steady_fixer
  ('fad319b6c3dabe0e410efc315e5c424a73e28ffcf5317eca45f4f4eac73c0acd', 1776859200001::bigint),
  -- 0012_fix_rpc_org_id_ambiguity
  ('d592cfe6831e5061eca9a3deb508c919c76fb6abb7ee55778bc4349198382497', 1776859201001::bigint),
  -- 0013_b2_invite_team_scoping
  ('f2d6adb1b11e5ee24d9366fb67b541e9c7bd1ae76a94e245d88d5bd6565ab9d2', 1776910937969::bigint),
  -- 0014_b3_ownership_transfer
  ('5b68908f5b7e1ef76fea9f8c687213b0470e593fd24f919b6375b619051d8cd1', 1776932594433::bigint),
  -- 0015_b4_left_at_orphan_view
  ('3cd527cf9d2e6f3447ccab794dc521af58b85bde1382eba111d687727d64324a', 1777357918203::bigint),
  -- 0016/0017/0018/0019/0020 OMITTED — silent-skip class (function-only,
  --   policy-only, COMMENT-only); never had ledger rows in Lane Dev
  --   either; effects folded into 0021's body. 0021's row below
  --   supersedes them in the "latest applied" sense.
  -- 0021_production_reconciliation (this migration)
  -- hash = SHA-256 of finalized 0021.sql at scaffold time (cosmetic
  --   per Finding 2 — drizzle-kit migrate only reads latest row's
  --   created_at, not existing-row hashes; self-reference is harmless)
  -- when = 1778758879855 (matches journal entry idx=21)
  ('8633a6600fc0bc6a2d6f19650fa811c8c9ac8d4ada74d1950bc64bdaa3a3afe3', 1778758879855::bigint)
) AS new_rows (hash, created_at)
WHERE NOT EXISTS (
  SELECT 1 FROM drizzle.__drizzle_migrations existing
  WHERE existing.hash = new_rows.hash
);

COMMIT;

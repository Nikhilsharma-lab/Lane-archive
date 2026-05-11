-- =========================================================================
-- 0020_cleanup_sample_profiles_function.sql
-- =========================================================================
-- Adds public.cleanup_sample_profiles() SECURITY DEFINER RPC per Auth Arc
-- spec DOCS BIG/docs/auth-arc-spec.md §4.1 (Q-AUTH-4 option (c) impl).
-- Provides the canonical sample-team teardown path that the
-- seed-sample-team rewrite (per spec §4.2 + Q-AUTH-4 admin.createUser
-- adoption) requires once sample profiles gain real auth.users backing.
--
-- Schema state at composition time (canon-16 sub-class B catch at
-- recon, 2026-05-08): profiles.is_sample + projects.is_sample (Drizzle
-- property `teams` = SQL identifier `projects` per Lane's documented
-- dual-naming pattern, same as `workspaces`/`organizations`) were
-- ALREADY added by migration 0010 (catchup_orphan_schema, 2026-04-21).
-- The original auth-arc-spec.md composition 2026-05-07 missed this
-- state and described 0020 as adding the column. Spec amendment in
-- this same commit corrects §4.1 + §3 Q-AUTH-4 narrative + §4.5
-- pgtap fixture. This migration adds ONLY the cleanup helper; no
-- ALTER TABLE.
--
-- 5-step FK-safe delete order (canon-16 sub-class B catch at Step 2
-- entry: 3-step hypothesis from prompt direction was based on
-- schema-level FK reasoning alone; reading actual seed-sample-team.ts
-- + existing clear-sample-team.ts surfaced 2 additional required
-- layers — requests + project_members):
--
--   1. requests           — designer_owner_id, requester_id, project_id
--                           FKs to profiles + projects (NO ACTION on
--                           profile FKs; must clear before profile
--                           delete or step 4 fires FK violation).
--   2. project_members    — user_id → profiles.id is CASCADE
--                           (CASCADE-redundant against step 4); team_id
--                           → projects.id is also handled. Explicit
--                           delete here matches existing
--                           app/actions/clear-sample-team.ts pattern
--                           (defense-in-depth + consistency).
--   3. projects           — created_by, lead_id FKs to profiles
--                           (NO ACTION; must clear before profile
--                           delete or step 4 fires FK violation).
--   4. profiles           — capture user_ids first for step 5;
--                           workspace_members.user_id has no FK to
--                           profiles so doesn't block.
--   5. auth.users         — Q-AUTH-4's new step. The existing
--                           app/actions/clear-sample-team.ts cannot do
--                           this (server-action context lacks admin
--                           privileges). SECURITY DEFINER lets this
--                           function reach the auth schema as the
--                           postgres role.
--
-- Service-role only: REVOKE FROM PUBLIC + GRANT EXECUTE TO
-- service_role. SECURITY DEFINER makes the function execute with
-- postgres role privileges (function owner) regardless of caller.
-- Idempotent: returns all-zeros when no sample rows exist; safe to
-- re-call.
--
-- Working Rule 1 application: re-uses the FK-safe order from the
-- existing clear-sample-team.ts (which Lane has used since Item 8
-- shipped at 2026-04-18). New work limited to: (a) wrapping in
-- SECURITY DEFINER, (b) adding step 5 for auth.users, (c) returning
-- jsonb with per-step counts.
-- =========================================================================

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
  -- Capture sample project_ids + user_ids BEFORE any DELETE.
  -- v_user_ids is needed for step 5 (auth.users); v_project_ids
  -- scopes steps 1+2 without sub-selecting on already-modified state.
  SELECT array_agg(id) INTO v_project_ids
  FROM public.projects
  WHERE is_sample = true;

  SELECT array_agg(id) INTO v_user_ids
  FROM public.profiles
  WHERE is_sample = true;

  -- Idempotent no-op: nothing to clean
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

  -- Step 1: Delete requests scoped to sample projects.
  -- Clears requests' FKs to profiles (designer_owner_id,
  -- requester_id) + projects (project_id).
  IF v_project_ids IS NOT NULL AND array_length(v_project_ids, 1) IS NOT NULL THEN
    DELETE FROM public.requests
    WHERE project_id = ANY(v_project_ids);
    GET DIAGNOSTICS v_deleted_requests = ROW_COUNT;
  END IF;

  -- Step 2: Delete project_members scoped to sample projects.
  -- CASCADE-redundant via step 4's profile delete, but explicit
  -- per existing clear-sample-team.ts pattern (defense-in-depth +
  -- consistency). Note: Drizzle property `teamId` maps to SQL
  -- column `project_id` — same `teams`/`projects` aliasing as
  -- the table-level pattern.
  IF v_project_ids IS NOT NULL AND array_length(v_project_ids, 1) IS NOT NULL THEN
    DELETE FROM public.project_members
    WHERE project_id = ANY(v_project_ids);
    GET DIAGNOSTICS v_deleted_project_members = ROW_COUNT;
  END IF;

  -- Step 3: Delete sample projects.
  -- Clears projects' FKs to profiles (created_by, lead_id) which
  -- are NO ACTION; without this step, profile delete fires FK
  -- violation.
  IF v_project_ids IS NOT NULL AND array_length(v_project_ids, 1) IS NOT NULL THEN
    DELETE FROM public.projects
    WHERE id = ANY(v_project_ids);
    GET DIAGNOSTICS v_deleted_projects = ROW_COUNT;
  END IF;

  -- Step 4: Delete sample profiles.
  -- project_members CASCADE auto-cleans any leftover refs;
  -- workspace_members.user_id has no FK to profiles so doesn't block.
  IF v_user_ids IS NOT NULL AND array_length(v_user_ids, 1) IS NOT NULL THEN
    DELETE FROM public.profiles
    WHERE id = ANY(v_user_ids);
    GET DIAGNOSTICS v_deleted_profiles = ROW_COUNT;
  END IF;

  -- Step 5: Delete corresponding auth.users entries.
  -- Q-AUTH-4's new step; SECURITY DEFINER + search_path=auth
  -- gives access. The existing clear-sample-team.ts cannot do
  -- this (server-action context lacks admin privilege).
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

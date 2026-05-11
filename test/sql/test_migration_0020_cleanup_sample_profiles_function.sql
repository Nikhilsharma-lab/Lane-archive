-- =========================================================================
-- test_migration_0020_cleanup_sample_profiles_function.sql
-- =========================================================================
-- Regression test for migration 0020 — public.cleanup_sample_profiles()
-- SECURITY DEFINER RPC.
--
-- Coverage:
--   1. profiles.is_sample column shape (added in 0010, tested here as
--      pre-condition for the cleanup function — column drift would
--      silently break the cleanup).
--   2. cleanup_sample_profiles() function exists + SECURITY DEFINER set.
--   3. Pentet fixture + 5-step cleanup verification:
--      - Insert sample team (auth.users + profile is_sample=true +
--        project is_sample=true + project_member + request) — all 5
--        layers per Auth Arc spec §4.5 amended.
--      - Insert parallel non-sample team (same 5 layers but
--        is_sample=false everywhere) for "intact" assertions.
--      - Call cleanup_sample_profiles(); assert 5-count return shape
--        with each count = 1.
--      - Assert non-sample equivalents stay intact (5 layers).
--      - Assert sample-flagged tables are now empty (sentinel checks).
--      - Idempotency: 2nd call returns all-zeros (5 counts).
--
-- pgtap convention:
--   - BEGIN/SELECT plan(N)/SELECT * FROM finish()/ROLLBACK wrapper
--     keeps test-local function definitions transient.
--   - Direct assertions (has_column, has_function, etc.) for static
--     structure.
--   - Multi-statement test wrapped in CREATE OR REPLACE FUNCTION
--     RETURNS SETOF TEXT pattern per CLAUDE.md Part 15.
-- =========================================================================

BEGIN;

SELECT plan(23);

-- =========================================================================
-- Direct assertions: column shape (profiles.is_sample, added in 0010)
-- =========================================================================

SELECT has_column('public', 'profiles', 'is_sample',
  'profiles.is_sample column exists');

SELECT col_type_is('public', 'profiles', 'is_sample', 'boolean',
  'profiles.is_sample is boolean');

SELECT col_not_null('public', 'profiles', 'is_sample',
  'profiles.is_sample is NOT NULL');

SELECT is(
  (SELECT column_default FROM information_schema.columns
   WHERE table_schema = 'public'
     AND table_name = 'profiles'
     AND column_name = 'is_sample'),
  'false',
  'profiles.is_sample default is false'
);

-- =========================================================================
-- Direct assertions: function existence + SECURITY DEFINER (added in 0020)
-- =========================================================================

SELECT has_function('public', 'cleanup_sample_profiles', '{}'::name[],
  'cleanup_sample_profiles() function exists with no args');

SELECT is(
  (SELECT prosecdef FROM pg_proc
   WHERE proname = 'cleanup_sample_profiles'
     AND pronamespace = 'public'::regnamespace),
  true,
  'cleanup_sample_profiles is SECURITY DEFINER'
);

-- =========================================================================
-- Multi-statement: pentet fixture + 5-step cleanup + idempotency
-- =========================================================================

CREATE OR REPLACE FUNCTION test_20_cleanup_full_lifecycle()
RETURNS SETOF TEXT
LANGUAGE plpgsql AS $$
DECLARE
  v_sample_user_id        uuid := gen_random_uuid();
  v_nonsample_user_id     uuid := gen_random_uuid();
  v_workspace_id          uuid := gen_random_uuid();
  v_sample_project_id     uuid := gen_random_uuid();
  v_nonsample_project_id  uuid := gen_random_uuid();
  v_result                jsonb;
  v_idempotent_result     jsonb;
BEGIN
  -- ─── Pre-fixture cleanup ─────────────────────────────────────────
  -- Clear any residual sample data within the test's transaction so
  -- the count assertions see ONLY the fixture rows. cleanup_sample_-
  -- profiles is globally scoped (deletes everywhere is_sample=true);
  -- Lane Dev typically has stale sample data from prior dev sessions.
  -- The transactional sandbox keeps this scoped to the test only —
  -- ROLLBACK at file end restores everything.
  PERFORM public.cleanup_sample_profiles();

  -- ─── Setup: pentet fixture ───────────────────────────────────────
  -- Layer 0: workspace (organizations, drizzle alias = workspaces)
  INSERT INTO public.organizations (id, name, slug)
  VALUES (
    v_workspace_id,
    'Test Workspace 0020',
    'test-ws-0020-' || substring(v_workspace_id::text, 1, 8)
  );

  -- Layer 1: auth.users (sample + non-sample)
  INSERT INTO auth.users (id, email)
  VALUES
    (v_sample_user_id,
     'sample-' || substring(v_sample_user_id::text, 1, 8) || '@test.lane.local'),
    (v_nonsample_user_id,
     'nonsample-' || substring(v_nonsample_user_id::text, 1, 8) || '@test.lane.local');

  -- Layer 2: profiles (sample + non-sample, both in same workspace)
  INSERT INTO public.profiles (id, org_id, full_name, email, is_sample)
  VALUES
    (v_sample_user_id, v_workspace_id, 'Sample Person',
     'sample-test@example.com', true),
    (v_nonsample_user_id, v_workspace_id, 'Non-Sample Person',
     'nonsample-test@example.com', false);

  -- Layer 3: projects (drizzle alias `teams` → SQL `projects`)
  -- Sample project's created_by → sample profile (matches seed pattern
  -- where fake teammates can lead sample projects); non-sample project
  -- created_by → non-sample profile (typical real-team shape).
  INSERT INTO public.projects (id, org_id, name, slug, created_by, is_sample)
  VALUES
    (v_sample_project_id, v_workspace_id, 'Sample Team',
     'sample-team-' || substring(v_sample_project_id::text, 1, 8),
     v_sample_user_id, true),
    (v_nonsample_project_id, v_workspace_id, 'Real Team',
     'real-team-' || substring(v_nonsample_project_id::text, 1, 8),
     v_nonsample_user_id, false);

  -- Layer 4: project_members (one sample link, one non-sample link)
  -- Drizzle `teamId` → SQL `project_id` (same aliasing as table level)
  INSERT INTO public.project_members (project_id, user_id, team_role)
  VALUES
    (v_sample_project_id, v_sample_user_id, 'lead'),
    (v_nonsample_project_id, v_nonsample_user_id, 'lead');

  -- Layer 5: requests (one in sample project, one in non-sample project)
  INSERT INTO public.requests
    (org_id, project_id, requester_id, title, description,
     phase, stage, status)
  VALUES
    (v_workspace_id, v_sample_project_id, v_sample_user_id,
     'Sample Request', 'Sample request body',
     'predesign', 'intake', 'triaged'),
    (v_workspace_id, v_nonsample_project_id, v_nonsample_user_id,
     'Real Request', 'Real request body',
     'predesign', 'intake', 'triaged');

  -- ─── Action: invoke cleanup ──────────────────────────────────────
  v_result := public.cleanup_sample_profiles();

  -- ─── Assertions: 5 deletion counts (per spec §4.1 5-step shape) ──
  RETURN NEXT is(
    (v_result->>'deleted_requests')::int, 1,
    'cleanup deletes 1 sample request'
  );
  RETURN NEXT is(
    (v_result->>'deleted_project_members')::int, 1,
    'cleanup deletes 1 sample project_member'
  );
  RETURN NEXT is(
    (v_result->>'deleted_projects')::int, 1,
    'cleanup deletes 1 sample project'
  );
  RETURN NEXT is(
    (v_result->>'deleted_profiles')::int, 1,
    'cleanup deletes 1 sample profile'
  );
  RETURN NEXT is(
    (v_result->>'deleted_users')::int, 1,
    'cleanup deletes 1 sample auth.users entry'
  );

  -- ─── Assertions: non-sample rows intact (5 layers) ───────────────
  RETURN NEXT ok(
    EXISTS (SELECT 1 FROM public.profiles WHERE id = v_nonsample_user_id),
    'non-sample profile intact'
  );
  RETURN NEXT ok(
    EXISTS (SELECT 1 FROM auth.users WHERE id = v_nonsample_user_id),
    'non-sample auth.users entry intact'
  );
  RETURN NEXT ok(
    EXISTS (SELECT 1 FROM public.projects WHERE id = v_nonsample_project_id),
    'non-sample project intact'
  );
  RETURN NEXT ok(
    EXISTS (SELECT 1 FROM public.project_members
            WHERE project_id = v_nonsample_project_id),
    'non-sample project_member intact'
  );
  RETURN NEXT ok(
    EXISTS (SELECT 1 FROM public.requests
            WHERE project_id = v_nonsample_project_id),
    'non-sample request intact'
  );

  -- ─── Assertions: sample-flagged rows are gone (sentinels) ────────
  RETURN NEXT ok(
    NOT EXISTS (SELECT 1 FROM public.profiles
                WHERE id = v_sample_user_id),
    'sample profile is gone'
  );
  RETURN NEXT ok(
    NOT EXISTS (SELECT 1 FROM auth.users
                WHERE id = v_sample_user_id),
    'sample auth.users entry is gone'
  );

  -- ─── Idempotency: 2nd call returns all-zeros ─────────────────────
  v_idempotent_result := public.cleanup_sample_profiles();
  RETURN NEXT is(
    (v_idempotent_result->>'deleted_requests')::int, 0,
    'idempotent: 2nd call returns 0 requests'
  );
  RETURN NEXT is(
    (v_idempotent_result->>'deleted_project_members')::int, 0,
    'idempotent: 2nd call returns 0 project_members'
  );
  RETURN NEXT is(
    (v_idempotent_result->>'deleted_projects')::int, 0,
    'idempotent: 2nd call returns 0 projects'
  );
  RETURN NEXT is(
    (v_idempotent_result->>'deleted_profiles')::int, 0,
    'idempotent: 2nd call returns 0 profiles'
  );
  RETURN NEXT is(
    (v_idempotent_result->>'deleted_users')::int, 0,
    'idempotent: 2nd call returns 0 users'
  );
END $$;

SELECT * FROM test_20_cleanup_full_lifecycle();

SELECT * FROM finish();
ROLLBACK;

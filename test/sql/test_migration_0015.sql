-- =========================================================================
-- test_migration_0015.sql — pg-tap assertions for migration 0015
-- =========================================================================
-- Purpose: verify migration 0015_b4_left_at_orphan_view applied correctly.
-- Covers:
--   Structural (4):
--     1. profiles.left_at column exists.
--     2. profiles.left_at is nullable.
--     3. profiles.left_at is timestamptz.
--     4. orphaned_workspaces view exists in public schema.
--   Behavioral (3) — view membership across the three cases:
--     5. count of view rows seeded by this test = 1 (only orphan surfaces).
--     6. healthy workspace (has owner) NOT in view.
--     7. orphan workspace (no owner, no admin) IS in view.
--   Shape invariant (1):
--     8. view returns exactly the 4 columns: id, name, slug, created_at.
--        (Guards against a future migration leaking columns like owner_id
--        or member_count into the admin-facing view.)
--
-- Run: npm run test:sql
--
-- Isolation: BEGIN ... ROLLBACK wraps the whole file. Synthetic data seeded
-- inside test_view_membership() with gen_random_uuid() per test — the
-- file-level ROLLBACK undoes both seeded rows and the function definitions
-- themselves (functions defined inside the BEGIN/ROLLBACK wrapper auto-drop
-- at rollback).
--
-- Composition notes:
--   - 4 direct-helper assertions inline (#1-4) using has_column,
--     col_is_null, col_type_is, has_view.
--   - 1 behavioral function (test_view_membership) with 3 RETURN NEXTs
--     covering assertions 5-7. Mirrors the smoke test from PART 4d but
--     packaged as a pg-tap function so it runs inside the suite.
--   - 1 shape function (test_view_column_shape) with 1 RETURN NEXT for
--     assertion 8 — uses pg-tap's bag_eq to compare the view's actual
--     column list against the expected literal set.
--   - Slug prefix 'b4-pgtap-' isolates synthetic rows from any concurrent
--     state (and from the smoke probe's 'b4-smoke-' prefix).
--
-- Admin-only exclusion is implicit (not a 9th assertion): assertion 5
-- requires count=1 across 3 seeded prefix-matching orgs, and assertion 7
-- pins the orphan as the one row — together they force admin-only out.
-- =========================================================================

BEGIN;
SELECT plan(8);

-- -----------------------------------------------------------------------
-- Structural assertions 1-4 (inline, direct helpers)
-- -----------------------------------------------------------------------

SELECT has_column(
  'public', 'profiles', 'left_at',
  'profiles.left_at column exists'
);

SELECT col_is_null(
  'public', 'profiles', 'left_at',
  'profiles.left_at is nullable'
);

SELECT col_type_is(
  'public', 'profiles', 'left_at',
  'timestamp with time zone',
  'profiles.left_at is timestamptz'
);

SELECT has_view(
  'public', 'orphaned_workspaces',
  'orphaned_workspaces view exists in public schema'
);

-- -----------------------------------------------------------------------
-- Behavioral function — assertions 5-7 (view membership)
-- -----------------------------------------------------------------------

CREATE OR REPLACE FUNCTION test_view_membership() RETURNS SETOF TEXT
LANGUAGE plpgsql AS $$
DECLARE
  v_owner_id    uuid := gen_random_uuid();
  v_admin_id    uuid := gen_random_uuid();
  v_org_healthy uuid := gen_random_uuid();
  v_org_admin   uuid := gen_random_uuid();
  v_org_orphan  uuid := gen_random_uuid();
  v_count       int;
  v_has_healthy boolean;
  v_has_orphan  boolean;
BEGIN
  -- Seed two auth.users (owner of healthy, admin of admin-only)
  INSERT INTO auth.users (id, email) VALUES
    (v_owner_id, 'b4-pgtap-owner-' || v_owner_id::text || '@example.com'),
    (v_admin_id, 'b4-pgtap-admin-' || v_admin_id::text || '@example.com');

  -- Seed three organizations:
  --   healthy:    has owner_id set
  --   admin-only: NULL owner_id (cron-promotable; should NOT surface in view)
  --   orphan:     NULL owner_id (the view's actual surface)
  INSERT INTO public.organizations (id, name, slug, owner_id) VALUES
    (v_org_healthy, 'B4 pgtap healthy',    'b4-pgtap-healthy-'    || v_org_healthy::text, v_owner_id),
    (v_org_admin,   'B4 pgtap admin-only', 'b4-pgtap-admin-only-' || v_org_admin::text,   NULL),
    (v_org_orphan,  'B4 pgtap orphan',     'b4-pgtap-orphan-'     || v_org_orphan::text,  NULL);

  INSERT INTO public.workspace_members (workspace_id, user_id, role) VALUES
    (v_org_healthy, v_owner_id, 'owner'),
    (v_org_admin,   v_admin_id, 'admin');
  -- v_org_orphan has zero workspace_members rows.

  -- Assertion 5: exactly 1 row from this test's seed appears in view
  SELECT count(*) INTO v_count
  FROM public.orphaned_workspaces
  WHERE slug LIKE 'b4-pgtap-%';

  RETURN NEXT ok(
    v_count = 1,
    'orphaned_workspaces returns exactly 1 row for the 3 seeded orgs (only orphan surfaces; healthy + admin-only excluded)'
  );

  -- Assertion 6: healthy NOT in view
  SELECT EXISTS (
    SELECT 1 FROM public.orphaned_workspaces WHERE id = v_org_healthy
  ) INTO v_has_healthy;

  RETURN NEXT ok(
    NOT v_has_healthy,
    'healthy workspace (has owner) is NOT in orphaned_workspaces'
  );

  -- Assertion 7: orphan IN view
  SELECT EXISTS (
    SELECT 1 FROM public.orphaned_workspaces WHERE id = v_org_orphan
  ) INTO v_has_orphan;

  RETURN NEXT ok(
    v_has_orphan,
    'orphan workspace (no owner, no admin) IS in orphaned_workspaces'
  );
END $$;

SELECT * FROM test_view_membership();

-- -----------------------------------------------------------------------
-- Shape function — assertion 8 (view column set)
-- -----------------------------------------------------------------------

CREATE OR REPLACE FUNCTION test_view_column_shape() RETURNS SETOF TEXT
LANGUAGE plpgsql AS $$
BEGIN
  RETURN NEXT bag_eq(
    $q$ SELECT column_name::text
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name   = 'orphaned_workspaces' $q$,
    $q$ VALUES ('id'), ('name'), ('slug'), ('created_at') $q$,
    'orphaned_workspaces view returns exactly 4 columns: id, name, slug, created_at (no leaked columns)'
  );
END $$;

SELECT * FROM test_view_column_shape();

SELECT * FROM finish();
ROLLBACK;

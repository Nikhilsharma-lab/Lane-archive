-- =========================================================================
-- test_migration_0027.sql — pg-tap assertions for migration 0027
-- =========================================================================
-- Purpose: verify migration 0027_create_additional_workspace applied
-- correctly. The RPC mints an ADDITIONAL workspace for an existing user
-- (multi-org), distinct from bootstrap_organization_membership which has a
-- single-org idempotency guard.
-- Covers:
--   Structural: function exists, signature (uuid, text, text), SECURITY DEFINER.
--   Behavioral — happy path (one seed, multiple assertions):
--     Returns a new org_id distinct from the caller's primary org.
--     New workspace_members row: role='admin' + is_billing_contact=true.
--     profiles.org_id is UNCHANGED (legacy primary pointer preserved).
--     audit_log row created (event_type='workspace.created', additional=true).
--   Behavioral — guard:
--     Raises when the caller has no profile (first workspace must go
--     through bootstrap_organization_membership).
--
-- Run: npm run test:sql
-- Isolation: BEGIN ... ROLLBACK wraps the file; synthetic data per function
-- with gen_random_uuid(); no effect on lane dev state.
-- =========================================================================

BEGIN;

SELECT plan(8);

-- =========================================================================
-- 1. Function exists in public schema
-- =========================================================================
SELECT has_function(
  'public',
  'create_additional_workspace',
  'create_additional_workspace exists in public schema'
);

-- =========================================================================
-- 2. Function signature is (uuid, text, text)
-- =========================================================================
SELECT has_function(
  'public',
  'create_additional_workspace',
  ARRAY['uuid', 'text', 'text'],
  'create_additional_workspace signature is (uuid, text, text)'
);

-- =========================================================================
-- 3. Function is SECURITY DEFINER
-- =========================================================================
CREATE OR REPLACE FUNCTION test_03_security_definer() RETURNS SETOF TEXT
LANGUAGE plpgsql AS $$
DECLARE
  is_sd boolean;
BEGIN
  SELECT prosecdef INTO is_sd
    FROM pg_proc
    WHERE pronamespace = 'public'::regnamespace
      AND proname = 'create_additional_workspace';
  RETURN NEXT ok(is_sd, 'create_additional_workspace is SECURITY DEFINER');
END $$;
SELECT * FROM test_03_security_definer();

-- =========================================================================
-- 4-7. Happy path: one seed, four assertions.
-- =========================================================================
CREATE OR REPLACE FUNCTION test_happy_path() RETURNS SETOF TEXT
LANGUAGE plpgsql AS $$
DECLARE
  t_user_id uuid := gen_random_uuid();
  t_primary_org uuid := gen_random_uuid();
  t_new_org uuid;
  t_role public.workspace_role;
  t_is_bc boolean;
  t_profile_org uuid;
  t_audit_count int;
BEGIN
  -- Seed: auth.users backing + primary org + profile pointing at it +
  -- a workspace_members row making the user a real member of the primary.
  INSERT INTO auth.users (id, email) VALUES (t_user_id, 'b3-027-happy@example.com');
  INSERT INTO public.organizations (id, name, slug)
    VALUES (t_primary_org, 'Primary Org', 'b3-027-primary');
  INSERT INTO public.profiles (id, org_id, full_name, email, role)
    VALUES (t_user_id, t_primary_org, 'Test User', 'b3-027-happy@example.com', 'lead'::public.role);
  INSERT INTO public.workspace_members (workspace_id, user_id, role)
    VALUES (t_primary_org, t_user_id, 'admin'::public.workspace_role);

  -- Create an ADDITIONAL workspace.
  SELECT org_id INTO t_new_org
    FROM public.create_additional_workspace(t_user_id, 'Client B', 'b3-027-client-b');

  -- 4. New org id is distinct from the caller's primary org.
  RETURN NEXT ok(
    t_new_org IS NOT NULL AND t_new_org <> t_primary_org,
    'create_additional_workspace returns a new org distinct from the primary'
  );

  -- 5. New workspace_members row: role='admin' + is_billing_contact=true.
  SELECT role, is_billing_contact INTO t_role, t_is_bc
    FROM public.workspace_members
    WHERE workspace_id = t_new_org AND user_id = t_user_id;
  RETURN NEXT ok(
    t_role = 'admin'::public.workspace_role AND t_is_bc = true,
    'caller is Admin + Billing Contact of the new workspace'
  );

  -- 6. profiles.org_id is UNCHANGED (legacy primary pointer preserved).
  SELECT org_id INTO t_profile_org FROM public.profiles WHERE id = t_user_id;
  RETURN NEXT ok(
    t_profile_org = t_primary_org,
    'profiles.org_id unchanged — new workspace does not repoint the primary'
  );

  -- 7. audit_log row created for the new org.
  SELECT COUNT(*)::int INTO t_audit_count
    FROM public.audit_log
    WHERE workspace_id = t_new_org
      AND event_type = 'workspace.created'
      AND (event_data->>'additional')::boolean = true;
  RETURN NEXT ok(
    t_audit_count = 1,
    'audit_log has one workspace.created row with additional=true'
  );
END $$;
SELECT * FROM test_happy_path();

-- =========================================================================
-- 8. Guard: raises when the caller has no profile.
-- =========================================================================
CREATE OR REPLACE FUNCTION test_no_profile_raises() RETURNS SETOF TEXT
LANGUAGE plpgsql AS $$
DECLARE
  t_ghost uuid := gen_random_uuid();
BEGIN
  RETURN NEXT throws_ok(
    format(
      'SELECT public.create_additional_workspace(%L::uuid, %L, %L)',
      t_ghost, 'Orphan Org', 'b3-027-orphan'
    ),
    'P0001',  -- raise_exception (plpgsql RAISE EXCEPTION)
    NULL,
    'raises when the caller has no profile (first workspace must use bootstrap)'
  );
END $$;
SELECT * FROM test_no_profile_raises();

SELECT * FROM finish();
ROLLBACK;

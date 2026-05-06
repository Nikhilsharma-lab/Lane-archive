-- =========================================================================
-- test_migration_0017_audit_log_insert_policy.sql
-- =========================================================================
-- pgtap regression test for migration 0017's INSERT policy on audit_log.
-- (Renumbered from 0016 to resolve mid-session collision with Nischal's
-- PR #96 migration 0016_audit_log_waitlist_lockdown_comments. See
-- 0017_audit_log_insert_policy.sql header for reconciliation context.)
-- Covers 6 scenarios per Q-T2-2 lock:
--   (a) authenticated member CAN INSERT for own workspace
--   (b) authenticated user CANNOT INSERT for non-member workspace
--   (c) authenticated user without any workspace membership CANNOT INSERT
--   (d) anon role CANNOT INSERT (RLS still blocks pre-auth surface)
--   (e) actor_user_id spoof attempt blocked (member A logging event
--       attributed to member B)
--   (f) actor_user_id IS NULL allowed for system events
--
-- Run: npm run test:sql
--
-- Isolation: BEGIN ... ROLLBACK wraps file. Synthetic data seeds, tests,
-- rolls back; lane dev state untouched.
--
-- Seed pattern: borrows from test_issue_71_rls_role_enforcement.sql.
-- Seeds under postgres role (BYPASSRLS) to bypass policy at seed time;
-- assertions then SET LOCAL ROLE authenticated + set_config app.current_user_id
-- so current_app_user_id() resolves correctly. The policy is what's under
-- test, not the seed.
-- =========================================================================

BEGIN;

SELECT plan(6);

-- =========================================================================
-- Fixture: two orgs (A, B), one member each, IDs stashed in GUCs for
-- reuse across assertions.
-- =========================================================================

DO $$
DECLARE
  v_org_a uuid := gen_random_uuid();
  v_org_b uuid := gen_random_uuid();
  v_user_a uuid := gen_random_uuid();
  v_user_b uuid := gen_random_uuid();
  v_user_orphan uuid := gen_random_uuid();
BEGIN
  PERFORM set_config('test.user_a_id', v_user_a::text, false);
  PERFORM set_config('test.user_b_id', v_user_b::text, false);
  PERFORM set_config('test.user_orphan_id', v_user_orphan::text, false);
  PERFORM set_config('test.org_a_id', v_org_a::text, false);
  PERFORM set_config('test.org_b_id', v_org_b::text, false);

  -- Seed auth.users (FK target for profiles.id).
  INSERT INTO auth.users (id, email, instance_id, aud, role)
  VALUES
    (v_user_a, 'test-0016-a@example.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
    (v_user_b, 'test-0016-b@example.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
    (v_user_orphan, 'test-0016-orphan@example.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');

  -- Seed organizations.
  INSERT INTO public.organizations (id, name, slug, owner_id)
  VALUES
    (v_org_a, 'Org A 0016', 'org-a-0016', v_user_a),
    (v_org_b, 'Org B 0016', 'org-b-0016', v_user_b);

  -- Seed profiles for User A and User B only.
  -- v_user_orphan deliberately has NO profile row → current_app_org_id()
  -- returns NULL → is_current_org_member returns false → policy rejects.
  -- This tests the policy's defense against users with no Lane profile
  -- (e.g., raw auth.users row without bootstrap completion). Lane's
  -- invariants prevent profile-without-workspace_members from being a
  -- normal state (profiles.org_id is set at bootstrap; left_at marks
  -- soft-removal but org_id stays); the meaningful boundary the policy
  -- defends is "no profile = no workspace context."
  INSERT INTO public.profiles (id, org_id, email, full_name, role)
  VALUES
    (v_user_a, v_org_a, 'test-0016-a@example.test', 'User A', 'lead'),
    (v_user_b, v_org_b, 'test-0016-b@example.test', 'User B', 'lead');

  -- Seed workspace_members (only A and B; orphan deliberately absent).
  INSERT INTO public.workspace_members (workspace_id, user_id, role)
  VALUES
    (v_org_a, v_user_a, 'owner'),
    (v_org_b, v_user_b, 'owner');
END $$;

-- =========================================================================
-- (a) authenticated member CAN INSERT for own workspace
-- =========================================================================

SET LOCAL ROLE authenticated;
SELECT set_config('app.current_user_id', current_setting('test.user_a_id'), true);

SELECT lives_ok(
  format(
    $sql$
      INSERT INTO public.audit_log (workspace_id, actor_user_id, event_type, event_data)
      VALUES (%L::uuid, %L::uuid, 'test.scenario_a', '{}'::jsonb)
    $sql$,
    current_setting('test.org_a_id'),
    current_setting('test.user_a_id')
  ),
  '(a) authenticated member CAN INSERT for own workspace'
);

RESET ROLE;

-- =========================================================================
-- (b) authenticated user CANNOT INSERT for non-member workspace
-- (User A attempts to write audit for Org B)
-- =========================================================================

SET LOCAL ROLE authenticated;
SELECT set_config('app.current_user_id', current_setting('test.user_a_id'), true);

SELECT throws_ok(
  format(
    $sql$
      INSERT INTO public.audit_log (workspace_id, actor_user_id, event_type, event_data)
      VALUES (%L::uuid, %L::uuid, 'test.scenario_b', '{}'::jsonb)
    $sql$,
    current_setting('test.org_b_id'),
    current_setting('test.user_a_id')
  ),
  '42501',
  NULL,
  '(b) authenticated user CANNOT INSERT for non-member workspace'
);

RESET ROLE;

-- =========================================================================
-- (c) authenticated user without a Lane profile CANNOT INSERT
-- (Orphan user has auth.users row but no profile → current_app_org_id()
--  returns NULL → is_current_org_member returns false)
-- =========================================================================

SET LOCAL ROLE authenticated;
SELECT set_config('app.current_user_id', current_setting('test.user_orphan_id'), true);

SELECT throws_ok(
  format(
    $sql$
      INSERT INTO public.audit_log (workspace_id, actor_user_id, event_type, event_data)
      VALUES (%L::uuid, %L::uuid, 'test.scenario_c', '{}'::jsonb)
    $sql$,
    current_setting('test.org_a_id'),
    current_setting('test.user_orphan_id')
  ),
  '42501',
  NULL,
  '(c) authenticated user without a Lane profile CANNOT INSERT'
);

RESET ROLE;

-- =========================================================================
-- (d) anon role CANNOT INSERT
-- The policy grants only `authenticated`; anon has no INSERT path.
-- =========================================================================

SET LOCAL ROLE anon;

SELECT throws_ok(
  format(
    $sql$
      INSERT INTO public.audit_log (workspace_id, actor_user_id, event_type, event_data)
      VALUES (%L::uuid, %L::uuid, 'test.scenario_d', '{}'::jsonb)
    $sql$,
    current_setting('test.org_a_id'),
    current_setting('test.user_a_id')
  ),
  '42501',
  NULL,
  '(d) anon role CANNOT INSERT'
);

RESET ROLE;

-- =========================================================================
-- (e) actor_user_id spoof attempt blocked
-- User A (member of Org A) attempts to log an event for Org A but
-- with actor_user_id = User B → policy should reject because
-- actor_user_id != current_app_user_id().
-- =========================================================================

SET LOCAL ROLE authenticated;
SELECT set_config('app.current_user_id', current_setting('test.user_a_id'), true);

SELECT throws_ok(
  format(
    $sql$
      INSERT INTO public.audit_log (workspace_id, actor_user_id, event_type, event_data)
      VALUES (%L::uuid, %L::uuid, 'test.scenario_e', '{}'::jsonb)
    $sql$,
    current_setting('test.org_a_id'),
    current_setting('test.user_b_id')
  ),
  '42501',
  NULL,
  '(e) actor_user_id spoof attempt blocked'
);

RESET ROLE;

-- =========================================================================
-- (f) actor_user_id IS NULL allowed for system events
-- =========================================================================

SET LOCAL ROLE authenticated;
SELECT set_config('app.current_user_id', current_setting('test.user_a_id'), true);

SELECT lives_ok(
  format(
    $sql$
      INSERT INTO public.audit_log (workspace_id, actor_user_id, event_type, event_data)
      VALUES (%L::uuid, NULL, 'test.scenario_f', '{}'::jsonb)
    $sql$,
    current_setting('test.org_a_id')
  ),
  '(f) actor_user_id IS NULL allowed for system events'
);

RESET ROLE;

SELECT * FROM finish();

ROLLBACK;

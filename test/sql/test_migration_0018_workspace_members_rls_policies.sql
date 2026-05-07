-- =========================================================================
-- test_migration_0018_workspace_members_rls_policies.sql
-- =========================================================================
-- pgtap regression test for migration 0018's SELECT + DELETE policies on
-- workspace_members. Resolves Tier 3 surface — verifies that authenticated
-- role can read + delete workspace_members rows in own workspace, and
-- cannot in other workspaces.
--
-- Run: npm run test:sql
--
-- Isolation: BEGIN ... ROLLBACK wraps file. Synthetic data seeds, tests,
-- rolls back; lane dev state untouched.
--
-- Seed pattern: borrows from test_migration_0017_audit_log_insert_policy.sql
-- (Working Rule 1 reuse). Seeds under postgres role (BYPASSRLS) to bypass
-- policy at seed time; assertions then SET LOCAL ROLE authenticated +
-- set_config app.current_user_id so current_app_user_id() / current_app_org_id()
-- resolve correctly. Policies are what's under test, not the seed.
-- =========================================================================

BEGIN;

SELECT plan(9);

-- =========================================================================
-- Fixture: 2 orgs + 3 users (A-owner, A-member in Org A; B-user in Org B)
-- =========================================================================

DO $$
DECLARE
  v_org_a uuid := gen_random_uuid();
  v_org_b uuid := gen_random_uuid();
  v_user_a_owner uuid := gen_random_uuid();
  v_user_a_member uuid := gen_random_uuid();
  v_user_b uuid := gen_random_uuid();
BEGIN
  PERFORM set_config('test.user_a_owner_id', v_user_a_owner::text, false);
  PERFORM set_config('test.user_a_member_id', v_user_a_member::text, false);
  PERFORM set_config('test.user_b_id', v_user_b::text, false);
  PERFORM set_config('test.org_a_id', v_org_a::text, false);
  PERFORM set_config('test.org_b_id', v_org_b::text, false);

  INSERT INTO auth.users (id, email, instance_id, aud, role) VALUES
    (v_user_a_owner, 'tier3-aowner@example.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
    (v_user_a_member, 'tier3-amember@example.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
    (v_user_b, 'tier3-buser@example.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');

  INSERT INTO public.organizations (id, name, slug, owner_id) VALUES
    (v_org_a, 'Org A 0018', 'org-a-0018', v_user_a_owner),
    (v_org_b, 'Org B 0018', 'org-b-0018', v_user_b);

  -- profiles.org_id ties each user to a workspace; current_app_org_id()
  -- reads this to determine the user's "current" workspace.
  INSERT INTO public.profiles (id, org_id, email, full_name, role) VALUES
    (v_user_a_owner, v_org_a, 'tier3-aowner@example.test', 'A Owner', 'lead'),
    (v_user_a_member, v_org_a, 'tier3-amember@example.test', 'A Member', 'designer'),
    (v_user_b, v_org_b, 'tier3-buser@example.test', 'B User', 'lead');

  INSERT INTO public.workspace_members (workspace_id, user_id, role) VALUES
    (v_org_a, v_user_a_owner, 'owner'),
    (v_org_a, v_user_a_member, 'member'),
    (v_org_b, v_user_b, 'owner');
END $$;

-- =========================================================================
-- (a) authenticated A-owner CAN SELECT 2 own-workspace members
-- =========================================================================

SET LOCAL ROLE authenticated;
SELECT set_config('app.current_user_id', current_setting('test.user_a_owner_id'), true);

SELECT is(
  (SELECT count(*)::int FROM public.workspace_members
    WHERE workspace_id = current_setting('test.org_a_id')::uuid),
  2,
  '(a) authenticated A-owner CAN SELECT 2 own workspace members'
);

RESET ROLE;

-- =========================================================================
-- (b) authenticated A-owner CANNOT SELECT B's workspace_members
-- =========================================================================

SET LOCAL ROLE authenticated;
SELECT set_config('app.current_user_id', current_setting('test.user_a_owner_id'), true);

SELECT is(
  (SELECT count(*)::int FROM public.workspace_members
    WHERE workspace_id = current_setting('test.org_b_id')::uuid),
  0,
  '(b) authenticated A-owner CANNOT SELECT B-workspace members (RLS filtered)'
);

RESET ROLE;

-- =========================================================================
-- (c) authenticated A-member CAN DELETE own workspace_members row (self-leave)
-- =========================================================================

SET LOCAL ROLE authenticated;
SELECT set_config('app.current_user_id', current_setting('test.user_a_member_id'), true);

DELETE FROM public.workspace_members
WHERE workspace_id = current_setting('test.org_a_id')::uuid
  AND user_id = current_setting('test.user_a_member_id')::uuid;

RESET ROLE;

-- Verify under postgres (BYPASSRLS) that the row is actually gone.
SELECT is(
  (SELECT count(*)::int FROM public.workspace_members
    WHERE workspace_id = current_setting('test.org_a_id')::uuid
      AND user_id = current_setting('test.user_a_member_id')::uuid),
  0,
  '(c) authenticated A-member self-DELETE removed the row'
);

-- Re-seed A-member's row for scenario (d).
INSERT INTO public.workspace_members (workspace_id, user_id, role) VALUES
  (current_setting('test.org_a_id')::uuid,
   current_setting('test.user_a_member_id')::uuid,
   'member');

-- =========================================================================
-- (d) authenticated A-owner CAN DELETE A-member's row
-- (permissive workspace-scoped — admin enforcement is at app layer)
-- =========================================================================

SET LOCAL ROLE authenticated;
SELECT set_config('app.current_user_id', current_setting('test.user_a_owner_id'), true);

DELETE FROM public.workspace_members
WHERE workspace_id = current_setting('test.org_a_id')::uuid
  AND user_id = current_setting('test.user_a_member_id')::uuid;

RESET ROLE;

SELECT is(
  (SELECT count(*)::int FROM public.workspace_members
    WHERE workspace_id = current_setting('test.org_a_id')::uuid
      AND user_id = current_setting('test.user_a_member_id')::uuid),
  0,
  '(d) authenticated A-owner CAN DELETE A-member row (permissive workspace-scoped)'
);

-- =========================================================================
-- (e) authenticated A-owner CANNOT DELETE B-user's row (cross-workspace)
-- =========================================================================

SET LOCAL ROLE authenticated;
SELECT set_config('app.current_user_id', current_setting('test.user_a_owner_id'), true);

DELETE FROM public.workspace_members
WHERE workspace_id = current_setting('test.org_b_id')::uuid
  AND user_id = current_setting('test.user_b_id')::uuid;

RESET ROLE;

SELECT is(
  (SELECT count(*)::int FROM public.workspace_members
    WHERE workspace_id = current_setting('test.org_b_id')::uuid
      AND user_id = current_setting('test.user_b_id')::uuid),
  1,
  '(e) authenticated A-owner CANNOT DELETE B-workspace member (RLS filtered)'
);

-- =========================================================================
-- (f) anon role CANNOT SELECT (policies grant only TO authenticated)
-- =========================================================================

SET LOCAL ROLE anon;

SELECT is(
  (SELECT count(*)::int FROM public.workspace_members
    WHERE workspace_id = current_setting('test.org_a_id')::uuid),
  0,
  '(f) anon role CANNOT SELECT workspace_members (no policy applies)'
);

RESET ROLE;

-- =========================================================================
-- Structural assertions
-- =========================================================================

-- (g) RLS enabled on all 3 #95 tables (idempotent backfill verified)
SELECT is(
  (SELECT count(*)::int FROM pg_class
    WHERE relname IN ('workspace_members', 'notifications', 'stream_guests')
      AND relrowsecurity = true
      AND relkind = 'r'),
  3,
  '(g) RLS enabled on all 3 #95 tables (workspace_members + notifications + stream_guests)'
);

-- (h) workspace_members has exactly 2 policies (SELECT + DELETE)
SELECT is(
  (SELECT count(*)::int FROM pg_policies WHERE tablename = 'workspace_members'),
  2,
  '(h) workspace_members has exactly 2 policies (SELECT + DELETE)'
);

-- (i) notifications + stream_guests have ZERO policies (intentional —
-- #95 deferred surface; eventual RLS Architectural Cleanup Arc).
SELECT is(
  (SELECT count(*)::int FROM pg_policies
    WHERE tablename IN ('notifications', 'stream_guests')),
  0,
  '(i) notifications + stream_guests have ZERO policies (deferred under #95)'
);

SELECT * FROM finish();
ROLLBACK;

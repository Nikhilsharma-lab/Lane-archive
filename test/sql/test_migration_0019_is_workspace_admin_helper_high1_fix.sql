-- =========================================================================
-- test_migration_0019_is_workspace_admin_helper_high1_fix.sql
-- =========================================================================
-- pgtap regression test for migration 0019's is_workspace_admin helper +
-- profiles UPDATE policy structural-admin replacement. Resolves Tier 4
-- surface (HIGH-1) — verifies that authenticated structural-admin users
-- (workspace_members.role IN owner/admin) can UPDATE other members'
-- profiles within own workspace; non-admins can only self-update.
--
-- Run: npm run test:sql
--
-- Isolation: BEGIN ... ROLLBACK wraps file. Synthetic data seeds, tests,
-- rolls back; lane dev state untouched.
-- =========================================================================

BEGIN;

SELECT plan(8);

-- =========================================================================
-- Fixture: 2 orgs + 4 users
-- Org A: owner (lead/owner), admin (designer/admin), member (designer/member)
-- Org B: another owner (lead/owner) — for cross-workspace tests
-- =========================================================================

DO $$
DECLARE
  v_org_a uuid := gen_random_uuid();
  v_org_b uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
  v_admin uuid := gen_random_uuid();
  v_member uuid := gen_random_uuid();
  v_b_user uuid := gen_random_uuid();
BEGIN
  PERFORM set_config('test.owner_id', v_owner::text, false);
  PERFORM set_config('test.admin_id', v_admin::text, false);
  PERFORM set_config('test.member_id', v_member::text, false);
  PERFORM set_config('test.b_user_id', v_b_user::text, false);
  PERFORM set_config('test.org_a_id', v_org_a::text, false);
  PERFORM set_config('test.org_b_id', v_org_b::text, false);

  INSERT INTO auth.users (id, email, instance_id, aud, role) VALUES
    (v_owner, 'tier4-owner@example.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
    (v_admin, 'tier4-admin@example.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
    (v_member, 'tier4-member@example.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
    (v_b_user, 'tier4-buser@example.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');

  INSERT INTO public.organizations (id, name, slug, owner_id) VALUES
    (v_org_a, 'Org A 0019', 'org-a-0019', v_owner),
    (v_org_b, 'Org B 0019', 'org-b-0019', v_b_user);

  -- Owner is functional 'lead' (Lane bootstrap default — the original
  -- HIGH-1 trigger condition). Admin is functional 'designer' but
  -- structural workspace_members.role='admin'. Member is both functional
  -- 'designer' and structural 'member'.
  INSERT INTO public.profiles (id, org_id, email, full_name, role) VALUES
    (v_owner, v_org_a, 'tier4-owner@example.test', 'A Owner', 'lead'),
    (v_admin, v_org_a, 'tier4-admin@example.test', 'A Admin', 'designer'),
    (v_member, v_org_a, 'tier4-member@example.test', 'A Member', 'designer'),
    (v_b_user, v_org_b, 'tier4-buser@example.test', 'B User', 'lead');

  INSERT INTO public.workspace_members (workspace_id, user_id, role) VALUES
    (v_org_a, v_owner, 'owner'),
    (v_org_a, v_admin, 'admin'),
    (v_org_a, v_member, 'member'),
    (v_org_b, v_b_user, 'owner');
END $$;

-- =========================================================================
-- Helper unit tests (4 sub-assertions in 1 plan slot)
-- =========================================================================

-- (a) is_workspace_admin returns expected booleans across owner/admin/
-- member/non-member cases. Tests SECURITY DEFINER bypass + structural
-- check correctness. Uses 4-row VALUES with expected booleans.
SELECT bag_eq(
  $$ SELECT
       set_config('app.current_user_id', v.user_id::text, false) IS NOT NULL,
       public.is_workspace_admin(v.workspace_id) AS got
     FROM (VALUES
       (current_setting('test.owner_id')::uuid,  current_setting('test.org_a_id')::uuid),
       (current_setting('test.admin_id')::uuid,  current_setting('test.org_a_id')::uuid),
       (current_setting('test.member_id')::uuid, current_setting('test.org_a_id')::uuid),
       (current_setting('test.b_user_id')::uuid, current_setting('test.org_a_id')::uuid)
     ) AS v(user_id, workspace_id) $$,
  $$ VALUES (true, true), (true, true), (true, false), (true, false) $$,
  '(a) is_workspace_admin: owner=true, admin=true, member=false, b_user(non-member)=false'
);

-- =========================================================================
-- profiles UPDATE policy under new helper
-- =========================================================================

-- (b) authenticated owner CAN UPDATE non-self member's profile (own workspace)
-- This is the d1 happy-remove fix: owner-as-actor sets member's leftAt.
SET LOCAL ROLE authenticated;
SELECT set_config('app.current_user_id', current_setting('test.owner_id'), true);

UPDATE public.profiles
SET full_name = 'A Member UPDATED by owner'
WHERE id = current_setting('test.member_id')::uuid;

RESET ROLE;

SELECT is(
  (SELECT full_name FROM public.profiles WHERE id = current_setting('test.member_id')::uuid),
  'A Member UPDATED by owner',
  '(b) authenticated owner CAN UPDATE non-self member profile (own workspace) — d1 happy-remove root fix'
);

-- =========================================================================
-- (c) authenticated structural admin CAN UPDATE non-self member's profile
-- (admin's profiles.role='designer' but workspace_members.role='admin')
-- =========================================================================

SET LOCAL ROLE authenticated;
SELECT set_config('app.current_user_id', current_setting('test.admin_id'), true);

UPDATE public.profiles
SET full_name = 'A Member UPDATED by admin'
WHERE id = current_setting('test.member_id')::uuid;

RESET ROLE;

SELECT is(
  (SELECT full_name FROM public.profiles WHERE id = current_setting('test.member_id')::uuid),
  'A Member UPDATED by admin',
  '(c) authenticated structural admin CAN UPDATE non-self member profile (workspace_members.role=admin even though profiles.role=designer)'
);

-- =========================================================================
-- (d) authenticated member CAN UPDATE own profile (self-path short-circuit)
-- =========================================================================

SET LOCAL ROLE authenticated;
SELECT set_config('app.current_user_id', current_setting('test.member_id'), true);

UPDATE public.profiles
SET full_name = 'A Member self-update'
WHERE id = current_setting('test.member_id')::uuid;

RESET ROLE;

SELECT is(
  (SELECT full_name FROM public.profiles WHERE id = current_setting('test.member_id')::uuid),
  'A Member self-update',
  '(d) authenticated member CAN UPDATE own profile (self-path short-circuit)'
);

-- =========================================================================
-- (e) authenticated member CANNOT UPDATE non-self other member's profile
-- (member.role=designer functional + workspace_members.role=member structural)
-- Owner's full_name is 'A Owner' from seed; attack should leave it unchanged.
-- =========================================================================

SET LOCAL ROLE authenticated;
SELECT set_config('app.current_user_id', current_setting('test.member_id'), true);

UPDATE public.profiles
SET full_name = 'OWNER COMPROMISED BY MEMBER'
WHERE id = current_setting('test.owner_id')::uuid;

RESET ROLE;

SELECT isnt(
  (SELECT full_name FROM public.profiles WHERE id = current_setting('test.owner_id')::uuid),
  'OWNER COMPROMISED BY MEMBER',
  '(e) authenticated member CANNOT UPDATE non-self other member profile (admin gate denies)'
);

-- =========================================================================
-- (f) authenticated owner CANNOT UPDATE other-workspace member's profile
-- =========================================================================

SET LOCAL ROLE authenticated;
SELECT set_config('app.current_user_id', current_setting('test.owner_id'), true);

UPDATE public.profiles
SET full_name = 'B USER COMPROMISED'
WHERE id = current_setting('test.b_user_id')::uuid;

RESET ROLE;

SELECT isnt(
  (SELECT full_name FROM public.profiles WHERE id = current_setting('test.b_user_id')::uuid),
  'B USER COMPROMISED',
  '(f) authenticated A-owner CANNOT UPDATE B-workspace member profile (cross-workspace; is_current_org_member denies)'
);

-- =========================================================================
-- Structural assertions
-- =========================================================================

-- (g) is_workspace_admin function exists with expected signature
SELECT has_function(
  'public', 'is_workspace_admin', ARRAY['uuid'],
  '(g) is_workspace_admin(uuid) function exists'
);

-- (h) profiles_update_self_or_admin policy targets authenticated role
-- (post-0019 tightening; was TO public in 0005)
SELECT is(
  (SELECT array_to_string(roles, ',')
   FROM pg_policies
   WHERE tablename = 'profiles'
     AND policyname = 'profiles_update_self_or_admin'),
  'authenticated',
  '(h) profiles_update_self_or_admin TO authenticated (tightened from TO public)'
);

SELECT * FROM finish();
ROLLBACK;

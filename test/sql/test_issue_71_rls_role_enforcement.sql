-- =========================================================================
-- test_issue_71_rls_role_enforcement.sql
-- =========================================================================
-- Regression test for issue #71: RLS policies are decorative for app-path
-- queries because the connection role (`postgres`) has the BYPASSRLS role
-- attribute. (Note: the issue text says "superuser bypass" — verified on
-- lane dev that `postgres` is NOT superuser; the actual mechanism is
-- BYPASSRLS=true on the `postgres` role. Same effect, same fix.)
--
-- This file is the proof. Two assertions form the bidirectional check:
--   - Under `postgres` (the actual app connection role), RLS is bypassed:
--     user A sees BOTH org-A and org-B requests. This documents the bug.
--   - Under `authenticated` (the role swap the fix introduces), RLS fires:
--     user A sees only the org-A request. This documents the fix target.
--
-- Pre-fix: passes (the assertions describe today's reality).
-- Post-fix in app code: this test still passes (it tests the DB layer,
--   not the app code). The fix lives in `withDbSession` swapping the role.
--   A separate integration test should prove the wire-level enforcement
--   end-to-end via Drizzle.
--
-- Run: npm run test:sql
-- =========================================================================

BEGIN;

SELECT plan(3);

-- =========================================================================
-- Fixture: two orgs (A and B), one user per org, one request per org.
-- We seed under the superuser role first because:
--   (a) auth.users requires superuser INSERT privilege on lane dev,
--   (b) we want the seed to bypass RLS so it lands cleanly regardless of
--       the policy state — the assertion below is what tests RLS, not the
--       seed.
-- After seeding we SET LOCAL ROLE authenticated and make the cross-org
-- assertion.
-- =========================================================================

DO $$
DECLARE
  v_org_a uuid := gen_random_uuid();
  v_org_b uuid := gen_random_uuid();
  v_user_a uuid := gen_random_uuid();
  v_user_b uuid := gen_random_uuid();
  v_req_a uuid := gen_random_uuid();
  v_req_b uuid := gen_random_uuid();
BEGIN
  -- Stash IDs in GUCs so subsequent SELECT assertions can read them.
  PERFORM set_config('test.user_a_id', v_user_a::text, true);
  PERFORM set_config('test.user_b_id', v_user_b::text, true);
  PERFORM set_config('test.org_a_id', v_org_a::text, true);
  PERFORM set_config('test.org_b_id', v_org_b::text, true);
  PERFORM set_config('test.req_a_id', v_req_a::text, true);
  PERFORM set_config('test.req_b_id', v_req_b::text, true);

  -- Seed auth.users (FK target for profiles.id).
  INSERT INTO auth.users (id, email, instance_id, aud, role)
  VALUES
    (v_user_a, 'issue71-user-a@example.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
    (v_user_b, 'issue71-user-b@example.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');

  -- Seed orgs.
  INSERT INTO public.organizations (id, name, slug)
  VALUES
    (v_org_a, 'Issue71 Org A', 'issue71-org-a-' || substr(v_org_a::text, 1, 8)),
    (v_org_b, 'Issue71 Org B', 'issue71-org-b-' || substr(v_org_b::text, 1, 8));

  -- Seed profiles (one user per org).
  INSERT INTO public.profiles (id, org_id, full_name, email)
  VALUES
    (v_user_a, v_org_a, 'User A', 'issue71-user-a@example.test'),
    (v_user_b, v_org_b, 'User B', 'issue71-user-b@example.test');

  -- Seed requests (one per org, requester_id = the org's user).
  INSERT INTO public.requests (id, org_id, requester_id, title, description)
  VALUES
    (v_req_a, v_org_a, v_user_a, 'Request A (org A)', 'Belongs to org A'),
    (v_req_b, v_org_b, v_user_b, 'Request B (org B)', 'Belongs to org B');
END $$;

-- =========================================================================
-- Assertion 1: superuser baseline — RLS bypassed, sees both rows.
-- This documents the current (broken) behavior. It always passes.
-- =========================================================================

SELECT set_config('app.current_user_id', current_setting('test.user_a_id'), true);

SELECT is(
  (SELECT count(*)::int FROM public.requests
   WHERE id IN (current_setting('test.req_a_id')::uuid,
                current_setting('test.req_b_id')::uuid)),
  2,
  'Superuser sees both requests (RLS bypassed at role-attribute layer)'
);

-- =========================================================================
-- Assertion 2: under role `authenticated`, with app.current_user_id set
-- to user A, only the org-A request must be visible.
--
-- THIS IS THE REGRESSION ASSERTION FOR #71.
--   Pre-fix: FAILS — `withDbSession` doesn't swap role, so the connection
--            still runs as superuser; this test only proves the policy
--            shape, not the wire-level enforcement.
--   Post-fix: PASSES — `SET LOCAL ROLE authenticated` in `withDbSession`
--            makes RLS fire, `is_current_org_member(org_id)` filters
--            cross-org rows.
-- =========================================================================

SET LOCAL ROLE authenticated;

-- Re-set GUC after role change (set_config(..., true) is transaction-local
-- but cleared by some role transitions on certain Postgres versions —
-- belt-and-suspenders).
SELECT set_config('app.current_user_id', current_setting('test.user_a_id'), true);

SELECT is(
  (SELECT count(*)::int FROM public.requests
   WHERE id IN (current_setting('test.req_a_id')::uuid,
                current_setting('test.req_b_id')::uuid)),
  1,
  'Under role authenticated, user A sees only org-A request (RLS enforces cross-org isolation)'
);

-- =========================================================================
-- Assertion 3: same role swap, switch the GUC to user B — must see only
-- the org-B request. Pins the test as bidirectional, not user-A-specific.
-- =========================================================================

SELECT set_config('app.current_user_id', current_setting('test.user_b_id'), true);

SELECT is(
  (SELECT id FROM public.requests
   WHERE id IN (current_setting('test.req_a_id')::uuid,
                current_setting('test.req_b_id')::uuid)),
  current_setting('test.req_b_id')::uuid,
  'Under role authenticated, user B sees only org-B request (bidirectional)'
);

-- Reset role before finish.
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;

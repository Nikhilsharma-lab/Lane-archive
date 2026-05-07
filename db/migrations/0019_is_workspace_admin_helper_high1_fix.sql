-- =========================================================================
-- 0019_is_workspace_admin_helper_high1_fix.sql
-- =========================================================================
-- Resolves Tier 4 surface (HIGH-1): migration 0005's profiles_update_self_or_admin
-- policy uses functional admin check (current_app_role() = 'admin') which
-- reads profiles.role enum (pm/designer/developer/lead/admin). Lane's
-- bootstrap assigns 'lead' to workspace owners (per migration 0011 line 119);
-- the policy treats 'lead' as not-admin even though the workspace_members.role
-- is 'owner'. Result: owner-as-actor UPDATE on a different user's profile
-- silently 0-rows under USING-clause filtering, breaking removeMember's
-- soft-delete (profile.left_at stays NULL).
--
-- Tier 3 (migration 0018) closed 3 of 4 failing e2e tests (workspace_members
-- RLS-enabled-no-policies). The 4th (d1 happy-remove on profile.leftAt
-- assertion) progressed past Tier 3 surface and surfaced HIGH-1 empirically
-- as the active blocker. Per Q-DIAG-5 LOCKED Path Y(a) (premise-inversion
-- relaxation of Q-DIAG-3's workspace_members-only scope; "actively broken
-- vs latent" criterion bounds scope to HIGH-1 only).
--
-- Architectural fix per planning STOP 5 design constraint #1 option (b):
-- introduce SECURITY DEFINER helper that bypasses RLS for the workspace_members
-- lookup; replace functional admin check with structural via the helper.
-- Closes C4 enum-overlap rule's pre-discipline drift on this specific
-- policy. Other functional-admin policies (HIGH-2: idea_validations,
-- figma_connections, weekly_digests, proactive_alerts, invites) remain
-- parking-lot for RLS Architectural Cleanup Arc — not actively breaking
-- under owners-as-'lead' bootstrap (accidentally-pass via
-- is_current_org_privileged() which accepts 'lead' OR 'admin').
--
-- Working Rule 1 application: re-uses public.current_app_user_id() helper
-- from migration 0005; SECURITY DEFINER pattern matches existing helpers
-- (current_app_org_id, is_current_org_member, etc.). New helper
-- is_workspace_admin becomes the canonical structural-admin gate for
-- future policies.

-- =========================================================================
-- Helper: is_workspace_admin(workspace_id)
-- =========================================================================
-- SECURITY DEFINER bypasses RLS for the workspace_members lookup. This is
-- critical for two reasons:
--   1. Avoids recursive policy evaluation if this helper is ever called
--      from a workspace_members policy USING/WITH CHECK clause (would
--      otherwise re-trigger workspace_members RLS evaluation for the
--      EXISTS subquery).
--   2. workspace_members has SELECT policy from migration 0018 that gates
--      visibility to current_app_org_id() — but this helper needs to read
--      ANY workspace_members row to determine admin status, not just the
--      caller's "current" workspace's rows. SECURITY DEFINER lifts that
--      gate for this controlled function.
--
-- Returns: true if current_app_user_id() has workspace_members.role IN
-- ('owner', 'admin') for the given workspace_id; false otherwise.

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

-- Restrict to authenticated callers; system role gets it via SECURITY
-- DEFINER ownership. anon and PUBLIC have no need for this helper.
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

-- =========================================================================
-- Replace HIGH-1 policy with structural admin via the new helper
-- =========================================================================
-- DROP + CREATE pattern (Postgres doesn't support ALTER POLICY for clauses;
-- only the role can be ALTER'd in-place).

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

-- Note: this migration changes the policy's TO clause from `public` (the
-- 0005 migration's original) to `authenticated` (matches 0018 + 0017
-- canonical post-discipline pattern). `public` would have included anon;
-- profile UPDATE under anon was already filtered by USING (no GUC = NULL
-- helpers = false), so this tightens defense without changing observable
-- behavior.

-- =========================================================================
-- 0017_audit_log_insert_policy.sql
-- =========================================================================
-- Adds INSERT policy for audit_log enabling the `authenticated` role to
-- write audit events for workspaces they are members of, with an actor
-- identity constraint preventing audit log spoofing.
--
-- Reconciliation context (collision with migration 0016 #96):
--   Migration 0016 (Nischal, PR #96, commit f42ef3e) added COMMENT ON TABLE
--   statements documenting audit_log as service-role-only based on the
--   migration 0011 compose-time invariant. That invariant became false
--   after F1 added direct authenticated-role audit emissions via
--   withAuthContext (G6-A invite.created, G11 admin_remove.succeeded,
--   G13 self_remove.succeeded) and PR #94 (#71) activated RLS enforcement
--   by swapping to the authenticated role inside withDbSession.
--
--   PR #96 was generated against incomplete context (no visibility into
--   F1 emissions or PR #94 role-swap impact). This migration corrects
--   both the policy gap (CI red on 9049e72: 'new row violates row-level
--   security policy for table audit_log' x 3 on invite.created) and the
--   resulting documentation drift (the COMMENT from 0016 is amended at
--   the end of this file to reflect current architecture).
--
--   waitlist_approvals lockdown comment from 0016 remains intact and
--   uncontested — that surface IS service-role-only.
--
-- Resolves PR #94 (commit 6b4e17a) role-swap RLS rejection on 7 audit_log
-- INSERT call sites in withDbSession-wrapped server actions:
--   - app/actions/invites.ts:43   rate_limit.exceeded (createInvite)
--   - app/actions/invites.ts:163  invite.created (F1 G6-A emission)
--   - app/actions/members.ts:83   member.self_remove.blocked_owner
--   - app/actions/members.ts:125  member.self_remove.succeeded (F1 G13)
--   - app/actions/members.ts:214  member.admin_remove.blocked_owner
--   - app/actions/members.ts:260  member.admin_remove.succeeded (F1 G11)
--   - app/actions/ownership.ts:168 ownership.transfer.notification.sent
--
-- Pre-auth audit emissions (signup, acceptInvite rate-limit, acceptInvite
-- success — F1 G7-A, cron auto-promotion) use direct @/db BYPASSRLS path
-- and are unaffected; this policy does not need to grant them anything.
--
-- Background:
--   Migration 0011 created audit_log + enabled RLS but added zero policies.
--   Under postgres BYPASSRLS that lockdown was empirical fiction (writes
--   succeeded via the bypass). PR #94's role swap to `authenticated`
--   exposed reality — every withDbSession-wrapped audit INSERT now hits
--   "new row violates row-level security policy for table audit_log"
--   AND poisons the surrounding transaction.
--
-- Policy shape (Q-T2-1 lock — tighter variant):
--   1. workspace_id constraint via is_current_org_member (SECURITY DEFINER
--      from 0005). Confines audit writes to the actor's workspace.
--   2. actor_user_id = public.current_app_user_id() OR actor_user_id
--      IS NULL. Prevents spoofing (user A logging events attributed to
--      user B). NULL allowance covers system-initiated events (rate-limit
--      pre-auth paths use BYPASSRLS, but defense-in-depth allows them
--      through this policy too if they ever migrate to the user role
--      surface).
--
-- Why current_app_user_id() not auth.uid():
--   Lane's withDbSession sets `app.current_user_id` GUC (not
--   `request.jwt.claim.sub`). Supabase's auth.uid() reads only the JWT
--   claim, so in Lane's transaction context it returns NULL → would
--   reject every non-NULL actor_user_id INSERT. public.current_app_user_id
--   (defined in 0005) reads app.current_user_id first then falls back to
--   the JWT claim, covering both Lane app context AND CI/test contexts.
--
-- Working Rule 1 application: re-uses existing is_current_org_member +
-- current_app_user_id SECURITY DEFINER helpers from migration 0005
-- instead of duplicating membership-check / actor-resolution logic.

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

-- COMMENT correction: migration 0016 (#96) labeled audit_log as
-- service-role-only based on a compose-time invariant that became
-- false after F1 emissions + PR #94 role swap. Updated to reflect
-- current architecture: authenticated INSERT is allowed under
-- workspace + actor constraints (this policy); UPDATE and DELETE
-- remain service-role-only per migration 0011's REVOKE.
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

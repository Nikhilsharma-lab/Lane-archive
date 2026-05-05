-- =========================================================================
-- Hand-appended: lockdown documentation comments (closes #96)
-- =========================================================================
-- Purpose: document the intentional service-role-only access pattern on
-- audit_log and waitlist_approvals so future readers don't mistake
-- "RLS enabled, no policies" for an oversight (the same shape as the
-- real bugs being fixed in #95) and "fix" it by adding permissive policies.
--
-- These tables have RLS enabled but ZERO policies by design. They are
-- written exclusively via SECURITY DEFINER RPCs which bypass RLS. Adding
-- permissive policies would defeat the lockdown.
--
-- audit_log additionally has REVOKE UPDATE,DELETE FROM authenticated,
-- anon, service_role (per migration 0011) — the table is append-only.
--
-- No DDL changes, no behavior change. Pure documentation hardening.
-- =========================================================================

COMMENT ON TABLE public.audit_log IS
  'Append-only audit trail. RLS enabled with ZERO policies INTENTIONALLY: '
  'all writes go through SECURITY DEFINER RPCs (e.g. transfer_workspace_ownership, '
  'accept_invite_membership) which bypass RLS by design. Migration 0011 also '
  'REVOKEs UPDATE,DELETE from authenticated, anon, service_role to enforce '
  'append-only semantics. DO NOT add permissive policies — would defeat the '
  'lockdown. See issue #96.';

COMMENT ON TABLE public.waitlist_approvals IS
  'Waitlist approval records. RLS enabled with ZERO policies INTENTIONALLY: '
  'written exclusively by ops/admin tooling via service-role connections. '
  'DO NOT add permissive policies — would expose approval state to '
  'unauthenticated users. See issue #96.';

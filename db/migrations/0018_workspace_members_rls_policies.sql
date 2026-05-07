-- =========================================================================
-- 0018_workspace_members_rls_policies.sql
-- =========================================================================
-- Adds SELECT + DELETE policies for workspace_members enabling the
-- `authenticated` role to read members of their own workspace and
-- DELETE workspace_members rows scoped to their workspace.
--
-- Resolves Tier 3 surface (Issue #95): under PR #94's role swap to
-- authenticated (db/user.ts:74 SET LOCAL ROLE authenticated), workspace_members
-- has RLS enabled (live DB; canon-16 sub-class B 16th instance — repo
-- migrations vs live DB enforcement-state drift; RLS was enabled out-of-band
-- via Supabase Studio UI / manual SQL during early development) with zero
-- policies, causing all 4 failing e2e tests to short-circuit at the first
-- workspace_members SELECT under authenticated role.
--
-- Diagnostic empirical evidence (Tier 3 diagnostic session 2026-05-07,
-- commit 5ee1230 instrumentation):
--   d1 removeMember: callerMembership SELECT returns [] →
--     early-return "Only admins or the owner..."
--   d2 transferOwnership: count() returns 0 →
--     early-return "You need at least one other workspace member..."
--   d2 audit-event-recorded: identical to d2 transferOwnership (shared path)
--   d3 leaveWorkspace: callerMembership SELECT returns [] →
--     early-return "Membership not found."
--
-- Under PostgreSQL RLS-enabled-no-policies semantics, all queries return
-- empty by default — no exception, no [TIER3:*:catch] log entries, no
-- console.error from action layer.
--
-- Policy shape:
--   1. workspace_members_select_own_workspace:
--        USING (workspace_id = public.current_app_org_id())
--      Lane convention (Pattern A from rls-audit.md). Single-workspace-per-
--      user data model means the actor's own workspace is unambiguous.
--      Forward-compat: if multi-workspace membership lands, this widens
--      to an EXISTS sub-query OR a SECURITY DEFINER helper.
--
--   2. workspace_members_delete_own_workspace:
--        USING (workspace_id = public.current_app_org_id())
--      Permissive workspace-scoped (locked at Tier 3 diagnostic STOP 4
--      design constraint #1 option (c)). Lane's documented pattern (per
--      rls-audit.md + STOP 2 of this session): page renders bypass RLS by
--      design (use @/db); only actions exercise authenticated role; RLS
--      provides workspace-scoping defense-in-depth, not fine-grained
--      access control. Action-layer enforces admin/self check via
--      callerMembership.role BEFORE invoking DELETE — that gate is the
--      actual security boundary. RLS catches "user from workspace A trying
--      to delete workspace B member" as defense-in-depth.
--
--      Rejected alternatives:
--        (a) functional admin check via current_app_role() = 'admin' —
--            regresses to PRE-DISCIPLINE C4 violation (the very thing the
--            architectural cleanup arc was meant to fix)
--        (b) new is_workspace_admin() SECURITY DEFINER helper bypassing
--            RLS for the lookup — proper architectural fix but expands
--            scope from "Tier 3 fix" to "Tier 3 + new helper" — deferred
--            to RLS Architectural Cleanup Arc
--
--   INSERT/UPDATE policies intentionally absent: workspace_members
--   INSERTs happen via bootstrap_organization_membership /
--   accept_invite_membership (both SECURITY DEFINER, bypass RLS); UPDATEs
--   happen via transfer_workspace_ownership RPC (SECURITY DEFINER, bypass
--   RLS). No authenticated-role mutation paths exist for INSERT/UPDATE.
--
-- Idempotent ENABLE backfill (canon-16 sub-class B 16th instance):
--   Lane Dev has RLS enabled on workspace_members + notifications +
--   stream_guests but no migration in repo enables them. This migration
--   explicitly ENABLE ROW LEVEL SECURITY on all three (idempotent against
--   live state) so repo is source-of-truth and Lane App at production
--   deploy gets matching state. notifications + stream_guests policies
--   stay deferred under #95 (eventual RLS Architectural Cleanup Arc) —
--   not in scope for Tier 3 fix.
--
-- Working Rule 1 application: re-uses existing public.current_app_org_id()
-- helper from migration 0005 (Pattern A). No new helpers; no new RPCs.

-- Idempotent RLS-enable backfill (no-op if already enabled in live DB).
ALTER TABLE public.workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stream_guests ENABLE ROW LEVEL SECURITY;

-- Workspace-scoped SELECT policy.
CREATE POLICY "workspace_members_select_own_workspace" ON public.workspace_members
  FOR SELECT
  TO authenticated
  USING (workspace_id = public.current_app_org_id());

-- Workspace-scoped DELETE policy. Permissive — fine-grained admin/self
-- enforcement happens at app layer (members.ts callerMembership.role
-- check BEFORE the DELETE).
CREATE POLICY "workspace_members_delete_own_workspace" ON public.workspace_members
  FOR DELETE
  TO authenticated
  USING (workspace_id = public.current_app_org_id());

-- Documentation comment for future readers + tooling (psql \d+, Supabase
-- Studio, Drizzle introspection). Tighter durable phrasing per STOP 5
-- review — Lane developers find the canon-16 narrative in WORKING-RULES.md;
-- the table comment is for the broader audience.
COMMENT ON TABLE public.workspace_members IS
  'Workspace membership table. RLS enabled in live DB since early 2026 '
  '(Studio UI); migration 0018 brings repo to source-of-truth and adds '
  'workspace-scoped SELECT + DELETE policies (via current_app_org_id()). '
  'INSERT/UPDATE via SECURITY DEFINER RPCs (bootstrap_organization_membership, '
  'accept_invite_membership, transfer_workspace_ownership) bypass RLS. '
  'Action-layer admin/self checks (members.ts callerMembership.role) are '
  'the fine-grained security boundary; RLS provides workspace-scoping '
  'defense-in-depth.';

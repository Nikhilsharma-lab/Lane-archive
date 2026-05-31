-- =========================================================================
-- 0028_user_functional_tags_rls_policies.sql
-- =========================================================================
-- Adds SELECT + INSERT + DELETE policies for user_functional_tags so the
-- `authenticated` role can read and manage ITS OWN functional tags.
--
-- Bug: onboarding's functional-tag picker (setFunctionalTags in
-- app/actions/functional-tags.ts) runs under withUserDb → SET LOCAL ROLE
-- authenticated (the #71 role-swap that makes RLS actually fire). The table
-- has RLS ENABLED in the live DB (enabled out-of-band via Supabase Studio
-- during early dev — same canon-16 "repo-vs-live enforcement drift" class as
-- workspace_members in migration 0018) but ZERO policies were ever written.
-- Result: every insert is denied with
--   "new row violates row-level security policy" (SQLSTATE 42501)
-- → onboarding's "Saving..." hangs and 500s. Surfaced by the first real
-- production signup (recovery=needs_completion path), 2026-05-31.
--
-- Policy shape — per-USER ownership (not just workspace scope), because a
-- user reads and rewrites only their own tags:
--   user_id = public.current_app_user_id()
--     AND workspace_id = public.current_app_org_id()
--
-- The action does DELETE-then-INSERT and the picker reads existing tags, so
-- all three of SELECT / INSERT / DELETE are needed. UPDATE is intentionally
-- absent — the action never UPDATEs, it replaces the row set.
--
-- Working Rule 1: re-uses existing public.current_app_user_id() +
-- public.current_app_org_id() helpers from migration 0005. No new helpers.
-- Mirrors the migration 0018 pattern (idempotent ENABLE backfill + named
-- policies + table COMMENT).

-- Idempotent RLS-enable backfill (no-op if already enabled in live DB).
ALTER TABLE public.user_functional_tags ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- Drop-and-recreate so the migration is idempotent against any partial /
-- out-of-band policy state.
DROP POLICY IF EXISTS "user_functional_tags_select_own" ON public.user_functional_tags;
--> statement-breakpoint
DROP POLICY IF EXISTS "user_functional_tags_insert_own" ON public.user_functional_tags;
--> statement-breakpoint
DROP POLICY IF EXISTS "user_functional_tags_delete_own" ON public.user_functional_tags;
--> statement-breakpoint

-- A user can read their own tags (the picker pre-checks existing tags).
CREATE POLICY "user_functional_tags_select_own" ON public.user_functional_tags
  FOR SELECT
  TO authenticated
  USING (
    user_id = public.current_app_user_id()
    AND workspace_id = public.current_app_org_id()
  );
--> statement-breakpoint

-- A user can insert tags for themselves in their own workspace.
CREATE POLICY "user_functional_tags_insert_own" ON public.user_functional_tags
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = public.current_app_user_id()
    AND workspace_id = public.current_app_org_id()
  );
--> statement-breakpoint

-- A user can delete their own tags (setFunctionalTags clears before re-insert).
CREATE POLICY "user_functional_tags_delete_own" ON public.user_functional_tags
  FOR DELETE
  TO authenticated
  USING (
    user_id = public.current_app_user_id()
    AND workspace_id = public.current_app_org_id()
  );
--> statement-breakpoint

COMMENT ON TABLE public.user_functional_tags IS
  'Per-user functional tags (pm / designer / developer) scoped to a workspace. '
  'RLS enabled in live DB since early 2026 (Studio UI); migration 0028 brings '
  'repo to source-of-truth and adds own-row SELECT/INSERT/DELETE policies '
  '(user_id = current_app_user_id() AND workspace_id = current_app_org_id()). '
  'setFunctionalTags (app/actions/functional-tags.ts) replaces the row set via '
  'DELETE-then-INSERT under the authenticated role. No UPDATE path.';

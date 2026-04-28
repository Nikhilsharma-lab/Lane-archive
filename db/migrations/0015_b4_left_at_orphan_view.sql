ALTER TABLE "profiles" ADD COLUMN "left_at" timestamp with time zone;
--> statement-breakpoint

-- =========================================================================
-- Hand-appended: orphaned_workspaces admin view (B4)
-- =========================================================================
-- Purpose: surface workspaces requiring manual intervention (no current
-- owner AND no admin to auto-promote).
-- Spec: §12.5 step 3.
--
-- Narrow definition (locked during B4 pre-work):
--   Phase E3 cron handles auto-promotion when an admin exists
--   ('orphan with admin' → cron picks earliest-joined admin).
--   This view surfaces only workspaces the cron CANNOT auto-resolve.
--
-- Column shape: id, name, slug, created_at — minimal viable for admin
-- recognition + URL access. Member count / activity_at deferred to a
-- future migration if admins request them.
--
-- Permissions: inherits SELECT from underlying tables. No explicit
-- GRANT — admin role-gating is enforced at the application layer.
-- =========================================================================

CREATE OR REPLACE VIEW public.orphaned_workspaces AS
SELECT
  o.id,
  o.name,
  o.slug,
  o.created_at
FROM public.organizations o
WHERE NOT EXISTS (
  SELECT 1
  FROM public.workspace_members wm
  WHERE wm.workspace_id = o.id
    AND wm.role IN ('owner', 'admin')
);

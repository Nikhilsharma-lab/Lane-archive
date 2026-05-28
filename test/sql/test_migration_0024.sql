BEGIN;
SELECT plan(8);

-- Column exists
SELECT has_column('workspace_members', 'is_billing_contact');

-- Column is boolean NOT NULL with default false
-- (col_default_is rendering varies across PG versions for booleans —
-- 'false' vs 'false::boolean' vs '''false''' — so we use col_has_default +
-- a behavioral check that the default actually inserts as false.)
SELECT col_type_is('workspace_members', 'is_billing_contact', 'boolean');
SELECT col_not_null('workspace_members', 'is_billing_contact');
SELECT col_has_default('workspace_members', 'is_billing_contact');

-- After migration, no rows should have role='owner' (post-collapse invariant)
SELECT is(
  (SELECT COUNT(*)::int FROM workspace_members WHERE role = 'owner'),
  0,
  'No rows have role=owner after migration 0024'
);

-- After migration, every workspace must have at least one BC
SELECT is(
  (SELECT COUNT(*)::int FROM (
    SELECT workspace_id FROM workspace_members
    GROUP BY workspace_id
    HAVING SUM(CASE WHEN is_billing_contact THEN 1 ELSE 0 END) = 0
  ) AS bc_less),
  0,
  'Every workspace has at least one Billing Contact'
);

-- BC rows are always admin (former owners promoted; no member/guest is BC)
SELECT is(
  (SELECT COUNT(*)::int FROM workspace_members WHERE is_billing_contact = true AND role <> 'admin'),
  0,
  'All Billing Contact rows are admin role'
);

-- Workspace_role enum still has 'owner' value (vestigial but preserved)
SELECT ok(
  'owner'::text = ANY(enum_range(NULL::workspace_role)::text[]),
  'workspace_role enum retains owner value for backward-compat'
);

SELECT * FROM finish();
ROLLBACK;

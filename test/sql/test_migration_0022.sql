BEGIN;
SELECT plan(19);

-- 6 new columns on requests
SELECT has_column('requests', 'go_live_date');
SELECT has_column('requests', 'impact_due_date');
SELECT has_column('requests', 'launched_at');
SELECT has_column('requests', 'gate_overridden_by');
SELECT has_column('requests', 'gate_override_reason');
SELECT has_column('requests', 'gate_override_at');

-- All 6 are nullable
SELECT col_is_null('requests', 'go_live_date');
SELECT col_is_null('requests', 'impact_due_date');
SELECT col_is_null('requests', 'launched_at');
SELECT col_is_null('requests', 'gate_overridden_by');
SELECT col_is_null('requests', 'gate_override_reason');
SELECT col_is_null('requests', 'gate_override_at');

-- user_functional_tags table exists with composite PK
SELECT has_table('user_functional_tags');
SELECT col_is_pk('user_functional_tags', ARRAY['user_id', 'workspace_id', 'tag']);

-- gate_override_requests table exists with single PK
SELECT has_table('gate_override_requests');
SELECT col_is_pk('gate_override_requests', 'id');

-- Notification enum has the new GTM v1 values
SELECT ok(
  'request_assigned'::text = ANY(enum_range(NULL::notification_type)::text[]),
  'notification_type enum includes request_assigned'
);
SELECT ok(
  'impact_overdue'::text = ANY(enum_range(NULL::notification_type)::text[]),
  'notification_type enum includes impact_overdue'
);
SELECT ok(
  'override_requested'::text = ANY(enum_range(NULL::notification_type)::text[]),
  'notification_type enum includes override_requested'
);

SELECT * FROM finish();
ROLLBACK;

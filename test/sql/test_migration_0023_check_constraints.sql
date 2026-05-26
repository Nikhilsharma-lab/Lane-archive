BEGIN;
SELECT plan(3);

-- Verify the 3 new CHECK constraints exist by name in pg_constraint.
-- has_check (no args) only confirms ANY check exists on the table; we need
-- name-level assertions because the table has multiple CHECKs and we want
-- each one explicitly pinned.

-- I1: aiClassification CHECK constraint exists on gate_override_requests
SELECT ok(
  EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'gate_override_requests_classification_check'
      AND conrelid = 'public.gate_override_requests'::regclass
      AND contype = 'c'
  ),
  'gate_override_requests_classification_check exists'
);

-- I2a: gate_override_requests resolution coherence CHECK exists
SELECT ok(
  EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'gate_override_requests_resolution_coherence_check'
      AND conrelid = 'public.gate_override_requests'::regclass
      AND contype = 'c'
  ),
  'gate_override_requests_resolution_coherence_check exists'
);

-- I2b: requests gate-override coherence CHECK exists
SELECT ok(
  EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'requests_gate_override_coherence_check'
      AND conrelid = 'public.requests'::regclass
      AND contype = 'c'
  ),
  'requests_gate_override_coherence_check exists'
);

SELECT * FROM finish();
ROLLBACK;

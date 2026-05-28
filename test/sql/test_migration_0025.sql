BEGIN;
SELECT plan(5);

-- No rows have deprecated tag values after migration
SELECT is(
  (SELECT COUNT(*)::int FROM user_functional_tags WHERE tag IN ('design_head', 'lead_designer')),
  0,
  'No rows have deprecated tag values (design_head, lead_designer)'
);

-- CHECK constraint rejects deprecated values
-- Note: CHECK (23514) fires before FK validation in Postgres' row-level enforcement
-- order, confirmed empirically against Lane Dev with throwaway verify script.
SELECT throws_ok(
  $$INSERT INTO user_functional_tags (user_id, workspace_id, tag)
    VALUES (gen_random_uuid(), gen_random_uuid(), 'design_head')$$,
  '23514',
  NULL,
  'CHECK constraint rejects design_head'
);

SELECT throws_ok(
  $$INSERT INTO user_functional_tags (user_id, workspace_id, tag)
    VALUES (gen_random_uuid(), gen_random_uuid(), 'lead_designer')$$,
  '23514',
  NULL,
  'CHECK constraint rejects lead_designer'
);

-- CHECK constraint exists with the expected name
SELECT ok(
  EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'user_functional_tags_tag_check'
      AND contype = 'c'
  ),
  'tag_check constraint exists'
);

-- All distinct tag values in the table are in the allowed set
SELECT is(
  (SELECT COUNT(*)::int FROM (
    SELECT DISTINCT tag FROM user_functional_tags
    WHERE tag NOT IN ('pm', 'designer', 'developer')
  ) AS bad),
  0,
  'All existing tag values are in the allowed 3-value set'
);

SELECT * FROM finish();
ROLLBACK;

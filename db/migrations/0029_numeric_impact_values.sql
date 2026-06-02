-- Migration 0029: Add numeric impact value columns
--
-- Adds real numeric columns for predicted and actual impact values alongside
-- the existing free-text columns. The text columns are preserved for display
-- (metric name + human description); the numeric columns drive variance
-- computation and the PM calibration dashboard.
--
-- Backfills numeric columns from existing text data using the same
-- number-extraction pattern the app already uses (first signed decimal number).

BEGIN;

-- ── 1. Add numeric columns to requests ──────────────────────────────────────

ALTER TABLE requests
  ADD COLUMN IF NOT EXISTS impact_predicted_value numeric,
  ADD COLUMN IF NOT EXISTS impact_actual_value numeric;

COMMENT ON COLUMN requests.impact_predicted_value IS 'Numeric predicted impact value entered at intake (e.g. 5 for "+5%"). Metric name lives in impact_metric (text).';
COMMENT ON COLUMN requests.impact_actual_value IS 'Numeric actual impact value logged by PM after launch. Drives variance computation.';

-- ── 2. Add numeric columns to impact_records ────────────────────────────────

ALTER TABLE impact_records
  ADD COLUMN IF NOT EXISTS predicted_value_numeric numeric,
  ADD COLUMN IF NOT EXISTS actual_value_numeric numeric;

COMMENT ON COLUMN impact_records.predicted_value_numeric IS 'Numeric predicted value (copied from requests.impact_predicted_value at record creation).';
COMMENT ON COLUMN impact_records.actual_value_numeric IS 'Numeric actual value entered by PM.';

-- ── 3. Backfill: extract first number from existing text columns ────────────
-- Uses the same regex pattern as the app's extractNumber(): first signed decimal.

-- Backfill requests.impact_predicted_value from impact_prediction text
UPDATE requests
SET impact_predicted_value = (regexp_match(impact_prediction, '([+-]?\d+(?:\.\d+)?)'))[1]::numeric
WHERE impact_prediction IS NOT NULL
  AND impact_predicted_value IS NULL
  AND (regexp_match(impact_prediction, '([+-]?\d+(?:\.\d+)?)')) IS NOT NULL;

-- Backfill requests.impact_actual_value from impact_actual text
UPDATE requests
SET impact_actual_value = (regexp_match(impact_actual, '([+-]?\d+(?:\.\d+)?)'))[1]::numeric
WHERE impact_actual IS NOT NULL
  AND impact_actual_value IS NULL
  AND (regexp_match(impact_actual, '([+-]?\d+(?:\.\d+)?)')) IS NOT NULL;

-- Backfill impact_records.predicted_value_numeric from predicted_value text
UPDATE impact_records
SET predicted_value_numeric = (regexp_match(predicted_value, '([+-]?\d+(?:\.\d+)?)'))[1]::numeric
WHERE predicted_value IS NOT NULL
  AND predicted_value_numeric IS NULL
  AND (regexp_match(predicted_value, '([+-]?\d+(?:\.\d+)?)')) IS NOT NULL;

-- Backfill impact_records.actual_value_numeric from actual_value text
UPDATE impact_records
SET actual_value_numeric = (regexp_match(actual_value, '([+-]?\d+(?:\.\d+)?)'))[1]::numeric
WHERE actual_value IS NOT NULL
  AND actual_value_numeric IS NULL
  AND (regexp_match(actual_value, '([+-]?\d+(?:\.\d+)?)')) IS NOT NULL;

-- ── 4. Recompute variance_percent from numeric columns where both exist ─────
-- This ensures any existing records get accurate variance from real numbers
-- instead of the legacy regex-on-text approach.

UPDATE impact_records
SET variance_percent = ROUND(((actual_value_numeric - predicted_value_numeric) / ABS(predicted_value_numeric)) * 100, 1)
WHERE predicted_value_numeric IS NOT NULL
  AND actual_value_numeric IS NOT NULL
  AND predicted_value_numeric != 0;

COMMIT;

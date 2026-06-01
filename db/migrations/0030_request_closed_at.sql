-- Migration 0030: Add closed_at timestamp to requests
--
-- Adds a nullable closed_at column to track when a request was explicitly
-- closed by the requester (PM) after impact is logged. A request with
-- closed_at IS NULL is still open; closed_at IS NOT NULL means closed.
--
-- This is the canonical "closed" signal — the legacy status enum ("shipped",
-- "completed") is left unchanged for backward compatibility but is NOT used
-- for open/closed determination.

ALTER TABLE requests
  ADD COLUMN IF NOT EXISTS closed_at timestamptz;

COMMENT ON COLUMN requests.closed_at IS 'When the requester explicitly closed this request after logging impact. NULL = still open.';

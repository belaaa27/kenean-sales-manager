
-- Milestone 8: Retention ZIP Export
-- Extends the existing stock_cleanup_logs table.
-- Existing rows remain assigned to the legacy stock cleanup scope.

ALTER TABLE stock_cleanup_logs
  ADD COLUMN cleanup_scope VARCHAR(32)
  NOT NULL DEFAULT 'STOCK_MOVEMENTS_ONLY'
  AFTER user_id;

ALTER TABLE stock_cleanup_logs
  ADD COLUMN snapshot_fingerprint CHAR(64)
  NULL DEFAULT NULL
  AFTER deleted_movements_count;

CREATE INDEX idx_stock_cleanup_logs_scope_status
  ON stock_cleanup_logs (cleanup_scope, status);

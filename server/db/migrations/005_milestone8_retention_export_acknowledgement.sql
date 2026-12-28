-- Migration: 005_milestone8_retention_export_acknowledgement.sql
-- Adds only acknowledged_at to stock_cleanup_logs for explicit ZIP save acknowledgement.
-- Reuses user_id as owner/acknowledger; adds no extra foreign keys or status changes.

ALTER TABLE stock_cleanup_logs
  ADD COLUMN acknowledged_at DATETIME NULL DEFAULT NULL AFTER exported_at;
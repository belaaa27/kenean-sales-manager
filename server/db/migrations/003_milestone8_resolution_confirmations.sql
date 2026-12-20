-- Milestone 8: Resolution Confirmations
-- Adds external-resolution confirmation fields to financial settlements
-- and stock reconciliations.
-- Execution: Manual, through TiDB Cloud SQL Editor.
-- Execute only once.

ALTER TABLE daily_financial_settlements
  ADD COLUMN shortage_resolution_confirmed_at DATETIME NULL,
  ADD COLUMN shortage_resolution_confirmed_by INT UNSIGNED NULL,
  ADD COLUMN shortage_resolution_note TEXT NULL,
  ADD CONSTRAINT fk_dfs_shortage_resolution_confirmed_by
    FOREIGN KEY (shortage_resolution_confirmed_by)
    REFERENCES users(id)
    ON DELETE RESTRICT
    ON UPDATE RESTRICT;

ALTER TABLE stock_reconciliations
  ADD COLUMN discrepancy_resolution_confirmed_at DATETIME NULL,
  ADD COLUMN discrepancy_resolution_confirmed_by INT UNSIGNED NULL,
  ADD COLUMN discrepancy_resolution_note TEXT NULL,
  ADD CONSTRAINT fk_sr_discrepancy_resolution_confirmed_by
    FOREIGN KEY (discrepancy_resolution_confirmed_by)
    REFERENCES users(id)
    ON DELETE RESTRICT
    ON UPDATE RESTRICT;
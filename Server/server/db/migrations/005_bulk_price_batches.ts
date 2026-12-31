import type { MigrationV2 } from './002_phase2_sales_pos.ts';

export const migration005: MigrationV2 = {
  version: 5,
  name: 'bulk_price_batches',
  sql: `
-- ============================================================
-- BULK PRICE CHANGE BATCHES & SNAPSHOTS (for transactional undo)
-- ============================================================
CREATE TABLE IF NOT EXISTS bulk_price_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mode TEXT NOT NULL CHECK (mode IN ('percent', 'amount')),
  direction TEXT NOT NULL CHECK (direction IN ('increase', 'decrease')),
  value REAL NOT NULL,
  rounding TEXT NOT NULL CHECK (rounding IN ('none', 'toman_1000', 'toman_10000')),
  targets_json TEXT NOT NULL,
  filters_json TEXT NOT NULL,
  affected_count INTEGER NOT NULL,
  warning_count INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by_name TEXT,
  created_at TEXT NOT NULL,
  undone_at TEXT,
  undone_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  undone_by_name TEXT,
  undo_restored_count INTEGER,
  undo_skipped_json TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS bulk_price_batch_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id INTEGER NOT NULL REFERENCES bulk_price_batches(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  sku TEXT NOT NULL,
  product_name TEXT NOT NULL,
  old_retail_price_rial INTEGER NOT NULL,
  old_colleague_price_rial INTEGER NOT NULL,
  old_installer_price_rial INTEGER NOT NULL,
  new_retail_price_rial INTEGER NOT NULL,
  new_colleague_price_rial INTEGER NOT NULL,
  new_installer_price_rial INTEGER NOT NULL,
  avg_cost_rial INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_bulk_price_items_batch ON bulk_price_batch_items(batch_id);
CREATE INDEX IF NOT EXISTS idx_bulk_price_batches_undone ON bulk_price_batches(undone_at, id DESC);
`,
};

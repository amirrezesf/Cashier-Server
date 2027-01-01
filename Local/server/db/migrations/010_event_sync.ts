import type { MigrationV2 } from './002_phase2_sales_pos.ts';

export const migration010: MigrationV2 = {
  version: 10,
  name: '010_event_sync',
  sql: `
CREATE TABLE IF NOT EXISTS event_sync_outbox (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL CHECK (
    event_type IN ('CATEGORY_UPSERT', 'WAREHOUSE_UPSERT', 'PRODUCT_UPSERT', 'STOCK_MOVEMENT_RECORDED')
  ),
  entity_key TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SYNCED', 'FAILED')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL,
  last_error TEXT,
  synced_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_event_sync_outbox_due
  ON event_sync_outbox(status, next_attempt_at, created_at);

CREATE TABLE IF NOT EXISTS event_sync_applied (
  event_id TEXT PRIMARY KEY,
  origin TEXT NOT NULL CHECK (origin IN ('local', 'server')),
  event_type TEXT NOT NULL,
  entity_key TEXT NOT NULL,
  result_note TEXT,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS event_sync_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`,
};

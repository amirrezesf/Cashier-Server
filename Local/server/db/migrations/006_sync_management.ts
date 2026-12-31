import type { MigrationV2 } from './002_phase2_sales_pos.ts';

export const migration006: MigrationV2 = {
  version: 6,
  name: 'sync_management',
  sql: `
-- ============================================================
-- SYNC MANAGEMENT, IDEMPOTENCY, CHANGE HISTORY, RESTORE POINTS & LOGS
-- ============================================================

CREATE TABLE IF NOT EXISTS sync_batches (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL DEFAULT 'manual',
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'PROCESSING', 'COMPLETED', 'COMPLETED_WITH_ERRORS', 'FAILED')),
  total_count INTEGER NOT NULL DEFAULT 0,
  synced_count INTEGER NOT NULL DEFAULT 0,
  conflict_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  pending_count INTEGER NOT NULL DEFAULT 0,
  restore_point_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by_name TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_sync_batches_created ON sync_batches(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sync_batches_status ON sync_batches(status);

CREATE TABLE IF NOT EXISTS sync_requests (
  id TEXT PRIMARY KEY,
  batch_id TEXT REFERENCES sync_batches(id) ON DELETE SET NULL,
  operation_type TEXT NOT NULL,
  entity_type TEXT NOT NULL DEFAULT 'unknown',
  entity_id TEXT,
  record_version INTEGER,
  payload_json TEXT NOT NULL,
  result_json TEXT,
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'PROCESSING', 'SYNCED', 'CONFLICT', 'FAILED')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  next_retry_at TEXT,
  error_code TEXT,
  error_message TEXT,
  is_retryable INTEGER NOT NULL DEFAULT 0,
  conflict_details_json TEXT,
  source TEXT NOT NULL DEFAULT 'manual',
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by_name TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  processed_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sync_requests_status_retry ON sync_requests(status, next_retry_at, created_at);
CREATE INDEX IF NOT EXISTS idx_sync_requests_batch ON sync_requests(batch_id, created_at);
CREATE INDEX IF NOT EXISTS idx_sync_requests_op ON sync_requests(operation_type);
CREATE INDEX IF NOT EXISTS idx_sync_requests_updated ON sync_requests(updated_at DESC);

CREATE TABLE IF NOT EXISTS sync_processed_ids (
  request_uuid TEXT PRIMARY KEY,
  operation_type TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  result_json TEXT,
  processed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_change_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_uuid TEXT,
  batch_id TEXT REFERENCES sync_batches(id) ON DELETE SET NULL,
  operation_type TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  record_version INTEGER,
  before_json TEXT,
  after_json TEXT,
  undoable INTEGER NOT NULL DEFAULT 0,
  undone_at TEXT,
  undone_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  undone_by_name TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sync_change_history_created ON sync_change_history(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_sync_change_history_request ON sync_change_history(request_uuid);
CREATE INDEX IF NOT EXISTS idx_sync_change_history_entity ON sync_change_history(entity_type, entity_id);

CREATE TABLE IF NOT EXISTS sync_restore_points (
  id TEXT PRIMARY KEY,
  batch_id TEXT,
  filename TEXT NOT NULL UNIQUE,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  integrity_status TEXT NOT NULL CHECK (integrity_status IN ('ok', 'failed', 'unknown')) DEFAULT 'unknown',
  integrity_message TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by_name TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sync_restore_points_created ON sync_restore_points(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sync_restore_points_batch ON sync_restore_points(batch_id);

CREATE TABLE IF NOT EXISTS sync_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  level TEXT NOT NULL CHECK (level IN ('info', 'warn', 'error')),
  event TEXT NOT NULL,
  batch_id TEXT,
  request_uuid TEXT,
  message TEXT NOT NULL,
  details_json TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sync_logs_created ON sync_logs(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_sync_logs_level ON sync_logs(level);
CREATE INDEX IF NOT EXISTS idx_sync_logs_batch ON sync_logs(batch_id);
CREATE INDEX IF NOT EXISTS idx_sync_logs_request ON sync_logs(request_uuid);
`,
};

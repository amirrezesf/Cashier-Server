import type { MigrationV2 } from './002_phase2_sales_pos.ts';

export const migration009: MigrationV2 = {
  version: 9,
  name: 'backup_uploads_queue',
  sql: `
CREATE TABLE IF NOT EXISTS backup_uploads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  filename TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'UPLOADING', 'UPLOADED', 'FAILED')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 8,
  next_attempt_at TEXT,
  uploaded_at TEXT,
  remote_backup_id INTEGER,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_backup_uploads_due
  ON backup_uploads(status, next_attempt_at);
`,
};

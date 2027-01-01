import type { DatabaseSync } from 'node:sqlite';
import { getDb } from '../db/index.ts';
import type { BackupFileInfo, BackupUploadStatus, BackupUploadSummary } from '../../shared/types.ts';

export interface BackupUploadRow {
  id: number;
  filename: string;
  kind: BackupFileInfo['kind'];
  status: BackupUploadStatus;
  attempt_count: number;
  max_attempts: number;
  next_attempt_at: string | null;
  uploaded_at: string | null;
  remote_backup_id: number | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

// Progressive retry schedule: 10s, 30s, 2m, 5m, 15m, 30m, 60m
const BACKOFF_SECONDS = [10, 30, 120, 300, 900, 1800, 3600];

export function computeUploadBackoffIso(attemptCount: number, nowMs = Date.now()): string {
  const idx = Math.max(0, Math.min(BACKOFF_SECONDS.length - 1, attemptCount - 1));
  return new Date(nowMs + BACKOFF_SECONDS[idx] * 1000).toISOString();
}

export const backupUploadsRepo = {
  /**
   * Idempotently enqueues a backup filename.
   * When forceRetry is true, resets FAILED/PENDING items so they run immediately.
   */
  enqueue(
    filename: string,
    kind: BackupFileInfo['kind'],
    options?: { maxAttempts?: number; forceRetry?: boolean },
    db: DatabaseSync = getDb()
  ): BackupUploadRow {
    const now = new Date().toISOString();
    const maxAttempts = Math.max(1, options?.maxAttempts ?? 8);
    const existing = db
      .prepare('SELECT * FROM backup_uploads WHERE filename = ?')
      .get(filename) as BackupUploadRow | undefined;

    if (existing) {
      if (options?.forceRetry && existing.status !== 'UPLOADING') {
        db.prepare(
          `UPDATE backup_uploads
           SET status = 'PENDING', attempt_count = 0, max_attempts = ?, next_attempt_at = ?,
               last_error = NULL, updated_at = ?
           WHERE id = ?`
        ).run(maxAttempts, now, now, existing.id);
        return db.prepare('SELECT * FROM backup_uploads WHERE id = ?').get(existing.id) as unknown as BackupUploadRow;
      }
      return existing;
    }

    const res = db
      .prepare(
        `INSERT INTO backup_uploads (filename, kind, status, attempt_count, max_attempts, next_attempt_at, created_at, updated_at)
         VALUES (?, ?, 'PENDING', 0, ?, ?, ?, ?)`
      )
      .run(filename, kind, maxAttempts, now, now, now);

    return db
      .prepare('SELECT * FROM backup_uploads WHERE id = ?')
      .get(Number(res.lastInsertRowid)) as unknown as BackupUploadRow;
  },

  /**
   * Recovers any rows left in UPLOADING after a crash or forced restart.
   */
  resetStuckUploading(db: DatabaseSync = getDb()): number {
    const now = new Date().toISOString();
    const res = db
      .prepare(
        `UPDATE backup_uploads
         SET status = 'PENDING', next_attempt_at = ?, updated_at = ?
         WHERE status = 'UPLOADING'`
      )
      .run(now, now);
    return Number(res.changes ?? 0);
  },

  /**
   * Re-queues all FAILED items (and speeds up delayed PENDING items) for immediate retry.
   */
  retryAllFailedOrPending(db: DatabaseSync = getDb()): number {
    const now = new Date().toISOString();
    const res = db
      .prepare(
        `UPDATE backup_uploads
         SET status = 'PENDING', attempt_count = CASE WHEN status = 'FAILED' THEN 0 ELSE attempt_count END,
             next_attempt_at = ?, last_error = NULL, updated_at = ?
         WHERE status IN ('FAILED', 'PENDING')`
      )
      .run(now, now);
    return Number(res.changes ?? 0);
  },

  findNextDue(nowIso: string = new Date().toISOString(), db: DatabaseSync = getDb()): BackupUploadRow | null {
    const row = db
      .prepare(
        `SELECT * FROM backup_uploads
         WHERE status = 'PENDING'
           AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
         ORDER BY created_at ASC, id ASC
         LIMIT 1`
      )
      .get(nowIso) as BackupUploadRow | undefined;
    return row ?? null;
  },

  claimForUpload(id: number, db: DatabaseSync = getDb()): BackupUploadRow | null {
    const now = new Date().toISOString();
    const res = db
      .prepare(
        `UPDATE backup_uploads
         SET status = 'UPLOADING', attempt_count = attempt_count + 1, updated_at = ?
         WHERE id = ? AND status = 'PENDING'`
      )
      .run(now, id);
    if (!res.changes) return null;
    return db.prepare('SELECT * FROM backup_uploads WHERE id = ?').get(id) as unknown as BackupUploadRow;
  },

  markUploaded(id: number, remoteBackupId: number | null, db: DatabaseSync = getDb()): void {
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE backup_uploads
       SET status = 'UPLOADED', uploaded_at = ?, remote_backup_id = ?,
           next_attempt_at = NULL, last_error = NULL, updated_at = ?
       WHERE id = ?`
    ).run(now, remoteBackupId, now, id);
  },

  markRetryOrFailed(
    id: number,
    attemptCount: number,
    maxAttempts: number,
    errorMessage: string,
    permanent: boolean,
    db: DatabaseSync = getDb()
  ): BackupUploadStatus {
    const now = new Date().toISOString();
    const shouldFail = permanent || attemptCount >= maxAttempts;
    if (shouldFail) {
      db.prepare(
        `UPDATE backup_uploads
         SET status = 'FAILED', next_attempt_at = NULL, last_error = ?, updated_at = ?
         WHERE id = ?`
      ).run(errorMessage, now, id);
      return 'FAILED';
    }
    const nextIso = computeUploadBackoffIso(attemptCount);
    db.prepare(
      `UPDATE backup_uploads
       SET status = 'PENDING', next_attempt_at = ?, last_error = ?, updated_at = ?
       WHERE id = ?`
    ).run(nextIso, errorMessage, now, id);
    return 'PENDING';
  },

  getMapByFilename(db: DatabaseSync = getDb()): Map<string, BackupUploadRow> {
    const rows = db.prepare('SELECT * FROM backup_uploads').all() as unknown as BackupUploadRow[];
    const map = new Map<string, BackupUploadRow>();
    for (const r of rows) {
      map.set(r.filename, r);
    }
    return map;
  },

  getSummary(db: DatabaseSync = getDb()): BackupUploadSummary {
    const rows = db
      .prepare('SELECT status, COUNT(*) as c FROM backup_uploads GROUP BY status')
      .all() as unknown as Array<{ status: BackupUploadStatus; c: number }>;
    const summary: BackupUploadSummary = { pending: 0, uploading: 0, uploaded: 0, failed: 0 };
    for (const r of rows) {
      if (r.status === 'PENDING') summary.pending = Number(r.c);
      else if (r.status === 'UPLOADING') summary.uploading = Number(r.c);
      else if (r.status === 'UPLOADED') summary.uploaded = Number(r.c);
      else if (r.status === 'FAILED') summary.failed = Number(r.c);
    }
    return summary;
  },
};

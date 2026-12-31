import type { DatabaseSync } from 'node:sqlite';
import { getDb } from '../db/index.ts';
import { paginateResult, type ListQuery } from '../utils/query.ts';
import type { PaginatedResult } from '../../shared/types.ts';
import type {
  SyncBatchRecord,
  SyncBatchStatus,
  SyncChangeHistoryRecord,
  SyncLogLevel,
  SyncLogRecord,
  SyncRequestRecord,
  SyncRequestStatus,
  SyncRestorePointRecord,
} from '../../shared/sync.ts';

interface BatchRow {
  id: string;
  source: string;
  status: SyncBatchStatus;
  total_count: number;
  synced_count: number;
  conflict_count: number;
  failed_count: number;
  pending_count: number;
  restore_point_id: string | null;
  note: string;
  created_by: number | null;
  created_by_name: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
}

interface RequestRow {
  id: string;
  batch_id: string | null;
  operation_type: string;
  entity_type: string;
  entity_id: string | null;
  record_version: number | null;
  payload_json: string;
  result_json: string | null;
  status: SyncRequestStatus;
  attempt_count: number;
  max_attempts: number;
  next_retry_at: string | null;
  error_code: string | null;
  error_message: string | null;
  is_retryable: number;
  conflict_details_json: string | null;
  source: string;
  created_by: number | null;
  created_by_name: string | null;
  created_at: string;
  started_at: string | null;
  processed_at: string | null;
  updated_at: string;
}

interface ChangeHistoryRow {
  id: number;
  request_uuid: string | null;
  batch_id: string | null;
  operation_type: string;
  entity_type: string;
  entity_id: string | null;
  record_version: number | null;
  before_json: string | null;
  after_json: string | null;
  undoable: number;
  undone_at: string | null;
  undone_by: number | null;
  undone_by_name: string | null;
  created_at: string;
}

interface RestorePointRow {
  id: string;
  batch_id: string | null;
  filename: string;
  size_bytes: number;
  integrity_status: 'ok' | 'failed' | 'unknown';
  integrity_message: string;
  note: string;
  created_by: number | null;
  created_by_name: string | null;
  created_at: string;
}

interface LogRow {
  id: number;
  level: SyncLogLevel;
  event: string;
  batch_id: string | null;
  request_uuid: string | null;
  message: string;
  details_json: string | null;
  created_at: string;
}

function mapBatch(r: BatchRow): SyncBatchRecord {
  return {
    id: r.id,
    source: r.source,
    status: r.status,
    totalCount: r.total_count,
    syncedCount: r.synced_count,
    conflictCount: r.conflict_count,
    failedCount: r.failed_count,
    pendingCount: r.pending_count,
    restorePointId: r.restore_point_id,
    note: r.note,
    createdBy: r.created_by,
    createdByName: r.created_by_name,
    createdAt: r.created_at,
    startedAt: r.started_at,
    completedAt: r.completed_at,
  };
}

function mapRequest(r: RequestRow): SyncRequestRecord {
  return {
    id: r.id,
    batchId: r.batch_id,
    operationType: r.operation_type,
    entityType: r.entity_type,
    entityId: r.entity_id,
    recordVersion: r.record_version,
    payloadJson: r.payload_json,
    resultJson: r.result_json,
    status: r.status,
    attemptCount: r.attempt_count,
    maxAttempts: r.max_attempts,
    nextRetryAt: r.next_retry_at,
    errorCode: r.error_code,
    errorMessage: r.error_message,
    isRetryable: Boolean(r.is_retryable),
    conflictDetailsJson: r.conflict_details_json,
    source: r.source,
    createdBy: r.created_by,
    createdByName: r.created_by_name,
    createdAt: r.created_at,
    startedAt: r.started_at,
    processedAt: r.processed_at,
    updatedAt: r.updated_at,
  };
}

function mapChangeHistory(r: ChangeHistoryRow): SyncChangeHistoryRecord {
  return {
    id: r.id,
    requestUuid: r.request_uuid,
    batchId: r.batch_id,
    operationType: r.operation_type,
    entityType: r.entity_type,
    entityId: r.entity_id,
    recordVersion: r.record_version,
    beforeJson: r.before_json,
    afterJson: r.after_json,
    undoable: Boolean(r.undoable),
    undoneAt: r.undone_at,
    undoneBy: r.undone_by,
    undoneByName: r.undone_by_name,
    createdAt: r.created_at,
  };
}

function mapRestorePoint(r: RestorePointRow): Omit<SyncRestorePointRecord, 'kind' | 'fileExists'> {
  return {
    id: r.id,
    batchId: r.batch_id,
    filename: r.filename,
    sizeBytes: r.size_bytes,
    integrityStatus: r.integrity_status,
    integrityMessage: r.integrity_message,
    note: r.note,
    createdBy: r.created_by,
    createdByName: r.created_by_name,
    createdAt: r.created_at,
  };
}

function mapLog(r: LogRow): SyncLogRecord {
  return {
    id: r.id,
    level: r.level,
    event: r.event,
    batchId: r.batch_id,
    requestUuid: r.request_uuid,
    message: r.message,
    detailsJson: r.details_json,
    createdAt: r.created_at,
  };
}

export const syncRepo = {
  // ---------------- Batches ----------------
  createBatch(
    data: {
      id: string;
      source: string;
      note: string;
      totalCount: number;
      createdBy: number | null;
      createdByName: string | null;
    },
    db: DatabaseSync = getDb()
  ): SyncBatchRecord {
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO sync_batches (
         id, source, status, total_count, pending_count, note, created_by, created_by_name, created_at
       ) VALUES (?, ?, 'PENDING', ?, ?, ?, ?, ?, ?)`
    ).run(
      data.id,
      data.source,
      data.totalCount,
      data.totalCount,
      data.note,
      data.createdBy,
      data.createdByName,
      now
    );
    return this.findBatchById(data.id, db)!;
  },

  findBatchById(id: string, db: DatabaseSync = getDb()): SyncBatchRecord | undefined {
    const row = db.prepare('SELECT * FROM sync_batches WHERE id = ?').get(id) as
      | BatchRow
      | undefined;
    return row ? mapBatch(row) : undefined;
  },

  setBatchRestorePoint(batchId: string, restorePointId: string, db: DatabaseSync = getDb()): void {
    db.prepare('UPDATE sync_batches SET restore_point_id = ? WHERE id = ?').run(
      restorePointId,
      batchId
    );
  },

  markBatchStarted(batchId: string, db: DatabaseSync = getDb()): void {
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE sync_batches
       SET status = 'PROCESSING', started_at = COALESCE(started_at, ?)
       WHERE id = ?`
    ).run(now, batchId);
  },

  recalculateBatchStats(batchId: string, db: DatabaseSync = getDb()): SyncBatchRecord | undefined {
    const stats = db
      .prepare(
        `SELECT
           COUNT(*) as total,
           SUM(CASE WHEN status = 'SYNCED' THEN 1 ELSE 0 END) as synced,
           SUM(CASE WHEN status = 'CONFLICT' THEN 1 ELSE 0 END) as conflicts,
           SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) as failed,
           SUM(CASE WHEN status IN ('PENDING', 'PROCESSING') THEN 1 ELSE 0 END) as pending
         FROM sync_requests
         WHERE batch_id = ?`
      )
      .get(batchId) as unknown as {
      total: number;
      synced: number | null;
      conflicts: number | null;
      failed: number | null;
      pending: number | null;
    };

    const total = Number(stats.total || 0);
    const synced = Number(stats.synced || 0);
    const conflicts = Number(stats.conflicts || 0);
    const failed = Number(stats.failed || 0);
    const pending = Number(stats.pending || 0);

    let status: SyncBatchStatus = 'PENDING';
    let completedAt: string | null = null;
    if (pending > 0) {
      status = synced + conflicts + failed > 0 ? 'PROCESSING' : 'PENDING';
    } else if (total > 0 && failed === total) {
      status = 'FAILED';
      completedAt = new Date().toISOString();
    } else if (conflicts > 0 || failed > 0) {
      status = 'COMPLETED_WITH_ERRORS';
      completedAt = new Date().toISOString();
    } else {
      status = 'COMPLETED';
      completedAt = new Date().toISOString();
    }

    db.prepare(
      `UPDATE sync_batches
       SET status = ?,
           total_count = ?,
           synced_count = ?,
           conflict_count = ?,
           failed_count = ?,
           pending_count = ?,
           completed_at = COALESCE(?, completed_at)
       WHERE id = ?`
    ).run(status, total, synced, conflicts, failed, pending, completedAt, batchId);

    return this.findBatchById(batchId, db);
  },

  listBatches(query: ListQuery, db: DatabaseSync = getDb()): PaginatedResult<SyncBatchRecord> {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (query.search) {
      where.push('(id LIKE ? OR source LIKE ? OR note LIKE ?)');
      const like = `%${query.search}%`;
      params.push(like, like, like);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (
      db.prepare(`SELECT COUNT(*) as c FROM sync_batches ${whereSql}`).get(...params) as {
        c: number;
      }
    ).c;
    const rows = db
      .prepare(
        `SELECT * FROM sync_batches ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`
      )
      .all(...params, query.pageSize, query.offset) as unknown as BatchRow[];
    return paginateResult(rows.map(mapBatch), total, query.page, query.pageSize);
  },

  // ---------------- Requests ----------------
  findRequestById(id: string, db: DatabaseSync = getDb()): SyncRequestRecord | undefined {
    const row = db.prepare('SELECT * FROM sync_requests WHERE id = ?').get(id) as
      | RequestRow
      | undefined;
    return row ? mapRequest(row) : undefined;
  },

  insertRequest(
    data: {
      id: string;
      batchId: string | null;
      operationType: string;
      entityType: string;
      recordVersion: number | null;
      payloadJson: string;
      source: string;
      maxAttempts: number;
      createdBy: number | null;
      createdByName: string | null;
    },
    db: DatabaseSync = getDb()
  ): SyncRequestRecord {
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO sync_requests (
         id, batch_id, operation_type, entity_type, record_version, payload_json,
         status, attempt_count, max_attempts, source, created_by, created_by_name,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING', 0, ?, ?, ?, ?, ?, ?)`
    ).run(
      data.id,
      data.batchId,
      data.operationType,
      data.entityType,
      data.recordVersion,
      data.payloadJson,
      data.maxAttempts,
      data.source,
      data.createdBy,
      data.createdByName,
      now,
      now
    );
    return this.findRequestById(data.id, db)!;
  },

  listRequests(
    query: ListQuery,
    filters: { status?: SyncRequestStatus; batchId?: string; operationType?: string },
    db: DatabaseSync = getDb()
  ): PaginatedResult<SyncRequestRecord> {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (filters.status) {
      where.push('status = ?');
      params.push(filters.status);
    }
    if (filters.batchId) {
      where.push('batch_id = ?');
      params.push(filters.batchId);
    }
    if (filters.operationType) {
      where.push('operation_type = ?');
      params.push(filters.operationType);
    }
    if (query.search) {
      where.push(
        '(id LIKE ? OR operation_type LIKE ? OR entity_id LIKE ? OR error_message LIKE ? OR payload_json LIKE ?)'
      );
      const like = `%${query.search}%`;
      params.push(like, like, like, like, like);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (
      db.prepare(`SELECT COUNT(*) as c FROM sync_requests ${whereSql}`).get(...params) as {
        c: number;
      }
    ).c;
    const rows = db
      .prepare(
        `SELECT * FROM sync_requests ${whereSql} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`
      )
      .all(...params, query.pageSize, query.offset) as unknown as RequestRow[];
    return paginateResult(rows.map(mapRequest), total, query.page, query.pageSize);
  },

  listRequestsByBatch(batchId: string, db: DatabaseSync = getDb()): SyncRequestRecord[] {
    const rows = db
      .prepare('SELECT * FROM sync_requests WHERE batch_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(batchId) as unknown as RequestRow[];
    return rows.map(mapRequest);
  },

  listDuePendingRequests(
    options: { batchId?: string; limit?: number; nowIso?: string } = {},
    db: DatabaseSync = getDb()
  ): SyncRequestRecord[] {
    const nowIso = options.nowIso || new Date().toISOString();
    const limit = options.limit || 200;
    if (options.batchId) {
      const rows = db
        .prepare(
          `SELECT * FROM sync_requests
           WHERE status = 'PENDING' AND batch_id = ?
             AND (next_retry_at IS NULL OR next_retry_at <= ?)
           ORDER BY created_at ASC, rowid ASC
           LIMIT ?`
        )
        .all(options.batchId, nowIso, limit) as unknown as RequestRow[];
      return rows.map(mapRequest);
    }
    const rows = db
      .prepare(
        `SELECT * FROM sync_requests
         WHERE status = 'PENDING'
           AND (next_retry_at IS NULL OR next_retry_at <= ?)
         ORDER BY created_at ASC, rowid ASC
         LIMIT ?`
      )
      .all(nowIso, limit) as unknown as RequestRow[];
    return rows.map(mapRequest);
  },

  listStaleProcessing(thresholdIso: string | null, db: DatabaseSync = getDb()): SyncRequestRecord[] {
    if (!thresholdIso) {
      const rows = db
        .prepare("SELECT * FROM sync_requests WHERE status = 'PROCESSING' ORDER BY started_at ASC")
        .all() as unknown as RequestRow[];
      return rows.map(mapRequest);
    }
    const rows = db
      .prepare(
        `SELECT * FROM sync_requests
         WHERE status = 'PROCESSING'
           AND (started_at IS NULL OR started_at <= ?)
         ORDER BY started_at ASC`
      )
      .all(thresholdIso) as unknown as RequestRow[];
    return rows.map(mapRequest);
  },

  claimRequestForProcessing(id: string, db: DatabaseSync = getDb()): boolean {
    const now = new Date().toISOString();
    const res = db
      .prepare(
        `UPDATE sync_requests
         SET status = 'PROCESSING',
             attempt_count = attempt_count + 1,
             started_at = ?,
             updated_at = ?
         WHERE id = ? AND status = 'PENDING'`
      )
      .run(now, now, id);
    return Number(res.changes) > 0;
  },

  markRequestSynced(
    id: string,
    data: { entityType: string; entityId: string | null; result: unknown },
    db: DatabaseSync = getDb()
  ): void {
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE sync_requests
       SET status = 'SYNCED',
           entity_type = ?,
           entity_id = ?,
           result_json = ?,
           error_code = NULL,
           error_message = NULL,
           is_retryable = 0,
           conflict_details_json = NULL,
           next_retry_at = NULL,
           processed_at = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(data.entityType, data.entityId, JSON.stringify(data.result ?? null), now, now, id);
  },

  markRequestConflict(
    id: string,
    data: { errorCode: string; errorMessage: string; details?: unknown },
    db: DatabaseSync = getDb()
  ): void {
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE sync_requests
       SET status = 'CONFLICT',
           error_code = ?,
           error_message = ?,
           is_retryable = 0,
           conflict_details_json = ?,
           next_retry_at = NULL,
           processed_at = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      data.errorCode,
      data.errorMessage,
      data.details ? JSON.stringify(data.details) : null,
      now,
      now,
      id
    );
  },

  markRequestFailed(
    id: string,
    data: { errorCode: string; errorMessage: string; isRetryable: boolean },
    db: DatabaseSync = getDb()
  ): void {
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE sync_requests
       SET status = 'FAILED',
           error_code = ?,
           error_message = ?,
           is_retryable = ?,
           next_retry_at = NULL,
           processed_at = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(data.errorCode, data.errorMessage, data.isRetryable ? 1 : 0, now, now, id);
  },

  rescheduleRequestPending(
    id: string,
    data: { errorCode: string; errorMessage: string; nextRetryAt: string | null; isRetryable?: boolean },
    db: DatabaseSync = getDb()
  ): void {
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE sync_requests
       SET status = 'PENDING',
           error_code = ?,
           error_message = ?,
           is_retryable = ?,
           next_retry_at = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      data.errorCode,
      data.errorMessage,
      data.isRetryable === false ? 0 : 1,
      data.nextRetryAt,
      now,
      id
    );
  },

  resetRequestForManualRetry(id: string, db: DatabaseSync = getDb()): void {
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE sync_requests
       SET status = 'PENDING',
           next_retry_at = NULL,
           error_code = NULL,
           error_message = NULL,
           conflict_details_json = NULL,
           max_attempts = CASE WHEN attempt_count >= max_attempts THEN attempt_count + 1 ELSE max_attempts END,
           updated_at = ?
       WHERE id = ?`
    ).run(now, id);
  },

  // ---------------- Idempotency ----------------
  findProcessedId(
    requestUuid: string,
    db: DatabaseSync = getDb()
  ): {
    requestUuid: string;
    operationType: string;
    entityType: string;
    entityId: string | null;
    resultJson: string | null;
    processedAt: string;
  } | null {
    const row = db
      .prepare('SELECT * FROM sync_processed_ids WHERE request_uuid = ?')
      .get(requestUuid) as
      | {
          request_uuid: string;
          operation_type: string;
          entity_type: string;
          entity_id: string | null;
          result_json: string | null;
          processed_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      requestUuid: row.request_uuid,
      operationType: row.operation_type,
      entityType: row.entity_type,
      entityId: row.entity_id,
      resultJson: row.result_json,
      processedAt: row.processed_at,
    };
  },

  recordProcessedId(
    data: {
      requestUuid: string;
      operationType: string;
      entityType: string;
      entityId: string | null;
      result: unknown;
    },
    db: DatabaseSync = getDb()
  ): void {
    db.prepare(
      `INSERT INTO sync_processed_ids (
         request_uuid, operation_type, entity_type, entity_id, result_json, processed_at
       ) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      data.requestUuid,
      data.operationType,
      data.entityType,
      data.entityId,
      JSON.stringify(data.result ?? null),
      new Date().toISOString()
    );
  },

  // ---------------- Change History ----------------
  insertChangeHistory(
    data: {
      requestUuid: string | null;
      batchId: string | null;
      operationType: string;
      entityType: string;
      entityId: string | null;
      recordVersion: number | null;
      before: unknown;
      after: unknown;
      undoable: boolean;
    },
    db: DatabaseSync = getDb()
  ): number {
    const res = db
      .prepare(
        `INSERT INTO sync_change_history (
           request_uuid, batch_id, operation_type, entity_type, entity_id, record_version,
           before_json, after_json, undoable, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        data.requestUuid,
        data.batchId,
        data.operationType,
        data.entityType,
        data.entityId,
        data.recordVersion,
        data.before !== undefined ? JSON.stringify(data.before) : null,
        data.after !== undefined ? JSON.stringify(data.after) : null,
        data.undoable ? 1 : 0,
        new Date().toISOString()
      );
    return Number(res.lastInsertRowid);
  },

  findChangeHistoryById(
    id: number,
    db: DatabaseSync = getDb()
  ): SyncChangeHistoryRecord | undefined {
    const row = db.prepare('SELECT * FROM sync_change_history WHERE id = ?').get(id) as
      | ChangeHistoryRow
      | undefined;
    return row ? mapChangeHistory(row) : undefined;
  },

  markChangeUndone(
    id: number,
    actor: { id: number | null; fullName: string | null },
    db: DatabaseSync = getDb()
  ): void {
    db.prepare(
      `UPDATE sync_change_history
       SET undone_at = ?, undone_by = ?, undone_by_name = ?, undoable = 0
       WHERE id = ?`
    ).run(new Date().toISOString(), actor.id, actor.fullName, id);
  },

  listChangeHistory(
    query: ListQuery,
    filters: { entityType?: string; batchId?: string } = {},
    db: DatabaseSync = getDb()
  ): PaginatedResult<SyncChangeHistoryRecord> {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (filters.entityType) {
      where.push('entity_type = ?');
      params.push(filters.entityType);
    }
    if (filters.batchId) {
      where.push('batch_id = ?');
      params.push(filters.batchId);
    }
    if (query.search) {
      where.push('(request_uuid LIKE ? OR operation_type LIKE ? OR entity_id LIKE ? OR after_json LIKE ?)');
      const like = `%${query.search}%`;
      params.push(like, like, like, like);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (
      db.prepare(`SELECT COUNT(*) as c FROM sync_change_history ${whereSql}`).get(...params) as {
        c: number;
      }
    ).c;
    const rows = db
      .prepare(
        `SELECT * FROM sync_change_history ${whereSql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
      )
      .all(...params, query.pageSize, query.offset) as unknown as ChangeHistoryRow[];
    return paginateResult(rows.map(mapChangeHistory), total, query.page, query.pageSize);
  },

  // ---------------- Restore Points ----------------
  insertRestorePoint(
    data: {
      id: string;
      batchId: string | null;
      filename: string;
      sizeBytes: number;
      integrityStatus: 'ok' | 'failed' | 'unknown';
      integrityMessage: string;
      note: string;
      createdBy: number | null;
      createdByName: string | null;
    },
    db: DatabaseSync = getDb()
  ): Omit<SyncRestorePointRecord, 'kind' | 'fileExists'> {
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO sync_restore_points (
         id, batch_id, filename, size_bytes, integrity_status, integrity_message,
         note, created_by, created_by_name, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      data.id,
      data.batchId,
      data.filename,
      data.sizeBytes,
      data.integrityStatus,
      data.integrityMessage,
      data.note,
      data.createdBy,
      data.createdByName,
      now
    );
    return this.findRestorePointById(data.id, db)!;
  },

  findRestorePointById(
    id: string,
    db: DatabaseSync = getDb()
  ): Omit<SyncRestorePointRecord, 'kind' | 'fileExists'> | undefined {
    const row = db.prepare('SELECT * FROM sync_restore_points WHERE id = ?').get(id) as
      | RestorePointRow
      | undefined;
    return row ? mapRestorePoint(row) : undefined;
  },

  findRestorePointByFilename(
    filename: string,
    db: DatabaseSync = getDb()
  ): Omit<SyncRestorePointRecord, 'kind' | 'fileExists'> | undefined {
    const row = db
      .prepare('SELECT * FROM sync_restore_points WHERE filename = ?')
      .get(filename) as RestorePointRow | undefined;
    return row ? mapRestorePoint(row) : undefined;
  },

  updateRestorePointIntegrity(
    id: string,
    status: 'ok' | 'failed',
    message: string,
    sizeBytes: number,
    db: DatabaseSync = getDb()
  ): void {
    db.prepare(
      `UPDATE sync_restore_points
       SET integrity_status = ?, integrity_message = ?, size_bytes = ?
       WHERE id = ?`
    ).run(status, message, sizeBytes, id);
  },

  deleteRestorePointsByFilenames(filenames: string[], db: DatabaseSync = getDb()): void {
    if (!filenames.length) return;
    const placeholders = filenames.map(() => '?').join(',');
    db.prepare(`DELETE FROM sync_restore_points WHERE filename IN (${placeholders})`).run(
      ...filenames
    );
  },

  listRestorePointRows(
    db: DatabaseSync = getDb()
  ): Array<Omit<SyncRestorePointRecord, 'kind' | 'fileExists'>> {
    const rows = db
      .prepare('SELECT * FROM sync_restore_points ORDER BY created_at DESC')
      .all() as unknown as RestorePointRow[];
    return rows.map(mapRestorePoint);
  },

  // ---------------- Logs ----------------
  insertLog(
    data: {
      level: SyncLogLevel;
      event: string;
      batchId?: string | null;
      requestUuid?: string | null;
      message: string;
      details?: unknown;
    },
    db: DatabaseSync = getDb()
  ): void {
    db.prepare(
      `INSERT INTO sync_logs (level, event, batch_id, request_uuid, message, details_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      data.level,
      data.event,
      data.batchId ?? null,
      data.requestUuid ?? null,
      data.message,
      data.details !== undefined ? JSON.stringify(data.details) : null,
      new Date().toISOString()
    );
  },

  listLogs(
    query: ListQuery,
    filters: { level?: SyncLogLevel; batchId?: string; requestUuid?: string } = {},
    db: DatabaseSync = getDb()
  ): PaginatedResult<SyncLogRecord> {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (filters.level) {
      where.push('level = ?');
      params.push(filters.level);
    }
    if (filters.batchId) {
      where.push('batch_id = ?');
      params.push(filters.batchId);
    }
    if (filters.requestUuid) {
      where.push('request_uuid = ?');
      params.push(filters.requestUuid);
    }
    if (query.search) {
      where.push('(event LIKE ? OR message LIKE ? OR request_uuid LIKE ? OR batch_id LIKE ?)');
      const like = `%${query.search}%`;
      params.push(like, like, like, like);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (
      db.prepare(`SELECT COUNT(*) as c FROM sync_logs ${whereSql}`).get(...params) as { c: number }
    ).c;
    const rows = db
      .prepare(
        `SELECT * FROM sync_logs ${whereSql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
      )
      .all(...params, query.pageSize, query.offset) as unknown as LogRow[];
    return paginateResult(rows.map(mapLog), total, query.page, query.pageSize);
  },

  // ---------------- Summary ----------------
  getStatusCounts(db: DatabaseSync = getDb()) {
    const row = db
      .prepare(
        `SELECT
           SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END) as pending_count,
           SUM(CASE WHEN status = 'PROCESSING' THEN 1 ELSE 0 END) as processing_count,
           SUM(CASE WHEN status = 'SYNCED' THEN 1 ELSE 0 END) as synced_count,
           SUM(CASE WHEN status = 'CONFLICT' THEN 1 ELSE 0 END) as conflict_count,
           SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) as failed_count,
           MAX(CASE WHEN status = 'SYNCED' THEN processed_at ELSE NULL END) as last_synced_at
         FROM sync_requests`
      )
      .get() as unknown as {
      pending_count: number | null;
      processing_count: number | null;
      synced_count: number | null;
      conflict_count: number | null;
      failed_count: number | null;
      last_synced_at: string | null;
    };

    const lastOp = db
      .prepare(
        `SELECT id, operation_type, status, error_message, processed_at, updated_at
         FROM sync_requests
         ORDER BY updated_at DESC, rowid DESC
         LIMIT 1`
      )
      .get() as
      | {
          id: string;
          operation_type: string;
          status: SyncRequestStatus;
          error_message: string | null;
          processed_at: string | null;
          updated_at: string;
        }
      | undefined;

    return {
      pendingCount: Number(row.pending_count || 0),
      processingCount: Number(row.processing_count || 0),
      syncedCount: Number(row.synced_count || 0),
      conflictCount: Number(row.conflict_count || 0),
      failedCount: Number(row.failed_count || 0),
      lastSuccessfulSyncAt: row.last_synced_at ?? null,
      lastOperation: lastOp
        ? {
            id: lastOp.id,
            operationType: lastOp.operation_type,
            status: lastOp.status,
            errorMessage: lastOp.error_message,
            processedAt: lastOp.processed_at,
            updatedAt: lastOp.updated_at,
          }
        : null,
    };
  },
};

import type { DatabaseSync } from 'node:sqlite';
import { getDb } from '../db/index.ts';
import type { EventSyncOrigin, EventSyncType } from '../../shared/eventSync.ts';

export interface OutboxEventRow {
  event_id: string;
  event_type: EventSyncType;
  entity_key: string;
  payload_json: string;
  occurred_at: string;
  status: 'PENDING' | 'SYNCED' | 'FAILED';
  attempt_count: number;
  next_attempt_at: string;
  last_error: string | null;
  synced_at: string | null;
  created_at: string;
}

const BACKOFF_SECONDS = [5, 15, 60, 180, 600, 1800];
const MAX_ATTEMPTS = 12;

export const eventSyncRepo = {
  insertOutboxEvent(
    data: {
      eventId: string;
      eventType: EventSyncType;
      entityKey: string;
      payload: Record<string, unknown>;
      occurredAt: string;
    },
    db: DatabaseSync = getDb()
  ): void {
    const now = new Date().toISOString();
    db.prepare(
      `INSERT OR IGNORE INTO event_sync_outbox (
        event_id, event_type, entity_key, payload_json, occurred_at,
        status, attempt_count, next_attempt_at, created_at
      ) VALUES (?, ?, ?, ?, ?, 'PENDING', 0, ?, ?)`
    ).run(
      data.eventId,
      data.eventType,
      data.entityKey,
      JSON.stringify(data.payload),
      data.occurredAt,
      now,
      now
    );
  },

  listDueOutbox(limit = 50, db: DatabaseSync = getDb()): OutboxEventRow[] {
    const now = new Date().toISOString();
    return db
      .prepare(
        `SELECT * FROM event_sync_outbox
         WHERE status = 'PENDING' AND next_attempt_at <= ?
         ORDER BY created_at ASC, rowid ASC
         LIMIT ?`
      )
      .all(now, limit) as unknown as OutboxEventRow[];
  },

  markSynced(eventId: string, db: DatabaseSync = getDb()): void {
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE event_sync_outbox
       SET status = 'SYNCED', synced_at = ?, last_error = NULL
       WHERE event_id = ?`
    ).run(now, eventId);
  },

  markRetryOrFailed(
    eventId: string,
    previousAttempts: number,
    errorMessage: string,
    db: DatabaseSync = getDb()
  ): 'PENDING' | 'FAILED' {
    const nextAttemptCount = previousAttempts + 1;
    const isFailed = nextAttemptCount >= MAX_ATTEMPTS;
    const delaySec = BACKOFF_SECONDS[Math.min(nextAttemptCount - 1, BACKOFF_SECONDS.length - 1)];
    const nextAttemptAt = new Date(Date.now() + delaySec * 1000).toISOString();
    db.prepare(
      `UPDATE event_sync_outbox
       SET status = ?, attempt_count = ?, next_attempt_at = ?, last_error = ?
       WHERE event_id = ?`
    ).run(
      isFailed ? 'FAILED' : 'PENDING',
      nextAttemptCount,
      nextAttemptAt,
      errorMessage.slice(0, 600),
      eventId
    );
    return isFailed ? 'FAILED' : 'PENDING';
  },

  retryAllFailedOrPending(db: DatabaseSync = getDb()): number {
    const now = new Date().toISOString();
    const res = db
      .prepare(
        `UPDATE event_sync_outbox
         SET status = 'PENDING', attempt_count = 0, next_attempt_at = ?, last_error = NULL
         WHERE status IN ('FAILED', 'PENDING')`
      )
      .run(now);
    return Number(res.changes ?? 0);
  },

  hasAppliedEvent(eventId: string, db: DatabaseSync = getDb()): boolean {
    const row = db
      .prepare('SELECT 1 as ok FROM event_sync_applied WHERE event_id = ? LIMIT 1')
      .get(eventId) as { ok: number } | undefined;
    return Boolean(row);
  },

  recordAppliedEvent(
    data: {
      eventId: string;
      origin: EventSyncOrigin;
      eventType: EventSyncType;
      entityKey: string;
      resultNote?: string | null;
    },
    db: DatabaseSync = getDb()
  ): void {
    db.prepare(
      `INSERT OR IGNORE INTO event_sync_applied (
        event_id, origin, event_type, entity_key, result_note, applied_at
      ) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      data.eventId,
      data.origin,
      data.eventType,
      data.entityKey,
      data.resultNote ?? null,
      new Date().toISOString()
    );
  },

  getState(key: string, db: DatabaseSync = getDb()): string | null {
    const row = db
      .prepare('SELECT value FROM event_sync_state WHERE key = ? LIMIT 1')
      .get(key) as { value: string } | undefined;
    return row?.value ?? null;
  },

  setState(key: string, value: string, db: DatabaseSync = getDb()): void {
    db.prepare(
      `INSERT INTO event_sync_state (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(key, value, new Date().toISOString());
  },

  getCounts(db: DatabaseSync = getDb()): {
    pending: number;
    failed: number;
    synced: number;
    applied: number;
  } {
    const rows = db
      .prepare('SELECT status, COUNT(*) as cnt FROM event_sync_outbox GROUP BY status')
      .all() as Array<{ status: string; cnt: number }>;
    let pending = 0;
    let failed = 0;
    let synced = 0;
    for (const r of rows) {
      if (r.status === 'PENDING') pending = r.cnt;
      else if (r.status === 'FAILED') failed = r.cnt;
      else if (r.status === 'SYNCED') synced = r.cnt;
    }
    const appliedRow = db
      .prepare('SELECT COUNT(*) as cnt FROM event_sync_applied')
      .get() as { cnt: number };
    return { pending, failed, synced, applied: appliedRow?.cnt ?? 0 };
  },
};

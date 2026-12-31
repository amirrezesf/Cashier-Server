import type { DatabaseSync } from 'node:sqlite';
import { getDb } from '../db/index.ts';
import type { AuditLogEntry, PaginatedResult } from '../../shared/types.ts';
import { paginateResult, type ListQuery } from '../utils/query.ts';

interface AuditRow {
  id: number;
  user_id: number | null;
  username: string | null;
  full_name: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  before_json: string | null;
  after_json: string | null;
  ip_address: string | null;
  created_at: string;
}

function mapAudit(row: AuditRow): AuditLogEntry {
  return {
    id: row.id,
    userId: row.user_id,
    username: row.username,
    fullName: row.full_name,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    beforeJson: row.before_json,
    afterJson: row.after_json,
    ipAddress: row.ip_address,
    createdAt: row.created_at,
  };
}

export const auditRepo = {
  insert(
    entry: {
      userId: number | null;
      username: string | null;
      fullName: string | null;
      action: string;
      entityType: string;
      entityId: string | number | null;
      before?: unknown;
      after?: unknown;
      ipAddress?: string | null;
    },
    db: DatabaseSync = getDb()
  ): void {
    db.prepare(
      `INSERT INTO audit_logs (
        user_id, username, full_name, action, entity_type, entity_id, before_json, after_json, ip_address, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      entry.userId,
      entry.username,
      entry.fullName,
      entry.action,
      entry.entityType,
      entry.entityId !== null && entry.entityId !== undefined ? String(entry.entityId) : null,
      entry.before !== undefined ? JSON.stringify(entry.before) : null,
      entry.after !== undefined ? JSON.stringify(entry.after) : null,
      entry.ipAddress || null,
      new Date().toISOString()
    );
  },

  list(
    query: ListQuery,
    filters: { entityType?: string; action?: string; userId?: number },
    db: DatabaseSync = getDb()
  ): PaginatedResult<AuditLogEntry> {
    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (query.search) {
      clauses.push('(username LIKE ? OR full_name LIKE ? OR entity_type LIKE ? OR entity_id LIKE ? OR action LIKE ?)');
      const s = `%${query.search}%`;
      params.push(s, s, s, s, s);
    }
    if (filters.entityType) {
      clauses.push('entity_type = ?');
      params.push(filters.entityType);
    }
    if (filters.action) {
      clauses.push('action = ?');
      params.push(filters.action);
    }
    if (filters.userId) {
      clauses.push('user_id = ?');
      params.push(filters.userId);
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const sortMap: Record<string, string> = {
      createdAt: 'created_at',
      entityType: 'entity_type',
      action: 'action',
      username: 'username',
      id: 'id',
    };
    const sortCol = sortMap[query.sortBy] || 'id';

    const total = (
      db.prepare(`SELECT COUNT(*) as c FROM audit_logs ${where}`).get(...params) as { c: number }
    ).c;

    const rows = db
      .prepare(
        `SELECT * FROM audit_logs ${where} ORDER BY ${sortCol} ${query.sortDir} LIMIT ? OFFSET ?`
      )
      .all(...params, query.pageSize, query.offset) as unknown as AuditRow[];

    return paginateResult(rows.map(mapAudit), total, query.page, query.pageSize);
  },
};

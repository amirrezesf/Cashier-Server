import type { DatabaseSync } from 'node:sqlite';
import { getDb } from '../db/index.ts';
import type { HeldCart } from '../../shared/types.ts';

interface HeldCartRow {
  id: number;
  label: string;
  payload_json: string;
  created_by: number | null;
  created_at: string;
  updated_at: string;
}

function mapRow(r: HeldCartRow): HeldCart {
  return {
    id: r.id,
    label: r.label,
    payloadJson: r.payload_json,
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export const heldCartsRepo = {
  list(userId: number | null = null, db: DatabaseSync = getDb()): HeldCart[] {
    const rows = userId
      ? (db
          .prepare('SELECT * FROM held_carts WHERE created_by = ? OR created_by IS NULL ORDER BY updated_at DESC')
          .all(userId) as unknown as HeldCartRow[])
      : (db.prepare('SELECT * FROM held_carts ORDER BY updated_at DESC').all() as unknown as HeldCartRow[]);
    return rows.map(mapRow);
  },

  findById(id: number, db: DatabaseSync = getDb()): HeldCart | null {
    const row = db.prepare('SELECT * FROM held_carts WHERE id = ?').get(id) as unknown as HeldCartRow | undefined;
    return row ? mapRow(row) : null;
  },

  create(label: string, payloadJson: string, userId: number, db: DatabaseSync = getDb()): HeldCart {
    const now = new Date().toISOString();
    const res = db
      .prepare('INSERT INTO held_carts (label, payload_json, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(label, payloadJson, userId, now, now);
    return this.findById(Number(res.lastInsertRowid), db)!;
  },

  delete(id: number, db: DatabaseSync = getDb()): void {
    db.prepare('DELETE FROM held_carts WHERE id = ?').run(id);
  },
};

import type { DatabaseSync } from 'node:sqlite';
import { getDb } from '../db/index.ts';
import type { AuthUser, UserRole } from '../../shared/types.ts';

interface UserRow {
  id: number;
  username: string;
  full_name: string;
  password_hash: string;
  role: UserRole;
  is_active: number;
  created_at: string;
  updated_at: string;
}

function mapUser(row: UserRow): AuthUser {
  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    role: row.role,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
  };
}

export const usersRepo = {
  count(db: DatabaseSync = getDb()): number {
    return (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  },

  findByUsername(username: string, db: DatabaseSync = getDb()): UserRow | undefined {
    return db.prepare('SELECT * FROM users WHERE username = ?').get(username) as UserRow | undefined;
  },

  findById(id: number, db: DatabaseSync = getDb()): AuthUser | undefined {
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
    return row ? mapUser(row) : undefined;
  },

  list(db: DatabaseSync = getDb()): AuthUser[] {
    const rows = db.prepare('SELECT * FROM users ORDER BY id ASC').all() as unknown as UserRow[];
    return rows.map(mapUser);
  },

  create(
    data: { username: string; fullName: string; passwordHash: string; role: UserRole; isActive: boolean },
    db: DatabaseSync = getDb()
  ): AuthUser {
    const now = new Date().toISOString();
    const res = db
      .prepare(
        `INSERT INTO users (username, full_name, password_hash, role, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(data.username, data.fullName, data.passwordHash, data.role, data.isActive ? 1 : 0, now, now);
    return this.findById(Number(res.lastInsertRowid), db)!;
  },

  update(
    id: number,
    data: { fullName?: string; passwordHash?: string; role?: UserRole; isActive?: boolean },
    db: DatabaseSync = getDb()
  ): AuthUser | undefined {
    const current = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
    if (!current) return undefined;
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE users SET full_name = ?, password_hash = ?, role = ?, is_active = ?, updated_at = ? WHERE id = ?`
    ).run(
      data.fullName ?? current.full_name,
      data.passwordHash ?? current.password_hash,
      data.role ?? current.role,
      data.isActive !== undefined ? (data.isActive ? 1 : 0) : current.is_active,
      now,
      id
    );
    return this.findById(id, db);
  },

  createSession(
    data: { tokenHash: string; userId: number; expiresAt: string; ipAddress: string; userAgent: string },
    db: DatabaseSync = getDb()
  ): void {
    db.prepare(
      `INSERT INTO sessions (token_hash, user_id, expires_at, ip_address, user_agent, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(data.tokenHash, data.userId, data.expiresAt, data.ipAddress, data.userAgent, new Date().toISOString());
  },

  deleteSession(tokenHash: string, db: DatabaseSync = getDb()): void {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  },

  deleteUserSessions(userId: number, db: DatabaseSync = getDb()): void {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  },

  pruneExpiredSessions(db: DatabaseSync = getDb()): void {
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());
  },
};

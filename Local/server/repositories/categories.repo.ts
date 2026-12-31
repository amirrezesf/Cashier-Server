import type { DatabaseSync } from 'node:sqlite';
import { getDb } from '../db/index.ts';
import type { Category } from '../../shared/types.ts';

interface CategoryRow {
  id: number;
  name: string;
  parent_id: number | null;
  sort_order: number;
  created_at: string;
  product_count?: number;
}

function mapCategory(row: CategoryRow): Category {
  return {
    id: row.id,
    name: row.name,
    parentId: row.parent_id,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    productCount: row.product_count ?? 0,
  };
}

export const categoriesRepo = {
  list(db: DatabaseSync = getDb()): Category[] {
    const rows = db
      .prepare(
        `SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id) as product_count
         FROM categories c
         ORDER BY c.sort_order ASC, c.name ASC`
      )
      .all() as unknown as CategoryRow[];
    return rows.map(mapCategory);
  },

  findById(id: number, db: DatabaseSync = getDb()): Category | undefined {
    const row = db
      .prepare(
        `SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id) as product_count
         FROM categories c WHERE c.id = ?`
      )
      .get(id) as CategoryRow | undefined;
    return row ? mapCategory(row) : undefined;
  },

  create(
    data: { name: string; parentId: number | null; sortOrder: number },
    db: DatabaseSync = getDb()
  ): Category {
    const now = new Date().toISOString();
    const res = db
      .prepare('INSERT INTO categories (name, parent_id, sort_order, created_at) VALUES (?, ?, ?, ?)')
      .run(data.name, data.parentId, data.sortOrder, now);
    return this.findById(Number(res.lastInsertRowid), db)!;
  },

  update(
    id: number,
    data: { name: string; parentId: number | null; sortOrder: number },
    db: DatabaseSync = getDb()
  ): Category | undefined {
    const res = db
      .prepare('UPDATE categories SET name = ?, parent_id = ?, sort_order = ? WHERE id = ?')
      .run(data.name, data.parentId, data.sortOrder, id);
    if (Number(res.changes) === 0) return undefined;
    return this.findById(id, db);
  },

  delete(id: number, db: DatabaseSync = getDb()): boolean {
    const res = db.prepare('DELETE FROM categories WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  },

  countChildren(id: number, db: DatabaseSync = getDb()): number {
    return (db.prepare('SELECT COUNT(*) as c FROM categories WHERE parent_id = ?').get(id) as { c: number }).c;
  },

  countProducts(id: number, db: DatabaseSync = getDb()): number {
    return (db.prepare('SELECT COUNT(*) as c FROM products WHERE category_id = ?').get(id) as { c: number }).c;
  },

  getDescendantIds(rootId: number, db: DatabaseSync = getDb()): number[] {
    const all = db.prepare('SELECT id, parent_id FROM categories').all() as Array<{
      id: number;
      parent_id: number | null;
    }>;
    const result: number[] = [rootId];
    const queue = [rootId];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const c of all) {
        if (c.parent_id === curr && !result.includes(c.id)) {
          result.push(c.id);
          queue.push(c.id);
        }
      }
    }
    return result;
  },
};

import type { DatabaseSync } from 'node:sqlite';
import { getDb } from '../db/index.ts';
import type {
  PaginatedResult,
  StockCountItem,
  StockCountSession,
  StockCountStatus,
} from '../../shared/types.ts';
import { paginateResult, type ListQuery } from '../utils/query.ts';

interface SessionRow {
  id: number;
  code: string;
  warehouse_id: number;
  warehouse_name: string;
  status: StockCountStatus;
  count_date: string;
  note: string;
  created_by: number | null;
  created_by_name: string | null;
  approved_by: number | null;
  approved_by_name: string | null;
  approved_at: string | null;
  item_count: number;
  discrepancy_count: number;
  created_at: string;
}

interface ItemRow {
  id: number;
  session_id: number;
  product_id: number;
  product_name: string;
  product_sku: string;
  unit: string;
  expected_qty: number;
  counted_qty: number;
  difference_qty: number;
  last_scanned_at: string | null;
}

function mapSession(row: SessionRow): StockCountSession {
  return {
    id: row.id,
    code: row.code,
    warehouseId: row.warehouse_id,
    warehouseName: row.warehouse_name,
    status: row.status,
    countDate: row.count_date,
    note: row.note,
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    approvedBy: row.approved_by,
    approvedByName: row.approved_by_name,
    approvedAt: row.approved_at,
    itemCount: row.item_count,
    discrepancyCount: row.discrepancy_count,
    createdAt: row.created_at,
  };
}

function mapItem(row: ItemRow): StockCountItem {
  return {
    id: row.id,
    sessionId: row.session_id,
    productId: row.product_id,
    productName: row.product_name,
    productSku: row.product_sku,
    unit: row.unit,
    expectedQty: row.expected_qty,
    countedQty: row.counted_qty,
    differenceQty: row.difference_qty,
    lastScannedAt: row.last_scanned_at,
  };
}

const SESSION_SELECT = `
  SELECT
    sc.*,
    w.name as warehouse_name,
    u1.full_name as created_by_name,
    u2.full_name as approved_by_name,
    (SELECT COUNT(*) FROM stock_count_items sci WHERE sci.session_id = sc.id) as item_count,
    (SELECT COUNT(*) FROM stock_count_items sci WHERE sci.session_id = sc.id AND ABS(sci.difference_qty) > 0.0001) as discrepancy_count
  FROM stock_count_sessions sc
  JOIN warehouses w ON w.id = sc.warehouse_id
  LEFT JOIN users u1 ON u1.id = sc.created_by
  LEFT JOIN users u2 ON u2.id = sc.approved_by
`;

export const stockCountsRepo = {
  list(query: ListQuery, status?: StockCountStatus, db: DatabaseSync = getDb()): PaginatedResult<StockCountSession> {
    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (query.search) {
      clauses.push('(sc.code LIKE ? OR w.name LIKE ? OR sc.note LIKE ?)');
      const s = `%${query.search}%`;
      params.push(s, s, s);
    }
    if (status) {
      clauses.push('sc.status = ?');
      params.push(status);
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const total = (
      db
        .prepare(
          `SELECT COUNT(*) as c FROM stock_count_sessions sc JOIN warehouses w ON w.id = sc.warehouse_id ${where}`
        )
        .get(...params) as { c: number }
    ).c;

    const rows = db
      .prepare(`${SESSION_SELECT} ${where} ORDER BY sc.id DESC LIMIT ? OFFSET ?`)
      .all(...params, query.pageSize, query.offset) as unknown as SessionRow[];

    return paginateResult(rows.map(mapSession), total, query.page, query.pageSize);
  },

  findById(id: number, db: DatabaseSync = getDb()): StockCountSession | undefined {
    const row = db.prepare(`${SESSION_SELECT} WHERE sc.id = ?`).get(id) as SessionRow | undefined;
    return row ? mapSession(row) : undefined;
  },

  getItems(sessionId: number, db: DatabaseSync = getDb()): StockCountItem[] {
    const rows = db
      .prepare(
        `SELECT sci.*, p.name as product_name, p.sku as product_sku, p.unit
         FROM stock_count_items sci
         JOIN products p ON p.id = sci.product_id
         WHERE sci.session_id = ?
         ORDER BY CASE WHEN ABS(sci.difference_qty) > 0.0001 THEN 0 ELSE 1 END, p.name ASC`
      )
      .all(sessionId) as unknown as ItemRow[];
    return rows.map(mapItem);
  },

  createSession(
    data: {
      code: string;
      warehouseId: number;
      countDate: string;
      note: string;
      createdBy: number | null;
      includeAllProducts: boolean;
    },
    db: DatabaseSync = getDb()
  ): StockCountSession {
    const now = new Date().toISOString();
    const res = db
      .prepare(
        `INSERT INTO stock_count_sessions (code, warehouse_id, status, count_date, note, created_by, created_at)
         VALUES (?, ?, 'draft', ?, ?, ?, ?)`
      )
      .run(data.code, data.warehouseId, data.countDate, data.note, data.createdBy, now);
    const sessionId = Number(res.lastInsertRowid);

    if (data.includeAllProducts) {
      db.prepare(
        `INSERT INTO stock_count_items (session_id, product_id, expected_qty, counted_qty, difference_qty, last_scanned_at)
         SELECT
           ?,
           p.id,
           COALESCE((SELECT SUM(sm.quantity) FROM stock_movements sm WHERE sm.product_id = p.id AND sm.warehouse_id = ?), 0),
           0,
           0 - COALESCE((SELECT SUM(sm.quantity) FROM stock_movements sm WHERE sm.product_id = p.id AND sm.warehouse_id = ?), 0),
           NULL
         FROM products p
         WHERE p.is_active = 1`
      ).run(sessionId, data.warehouseId, data.warehouseId);
    }

    return this.findById(sessionId, db)!;
  },

  upsertCountItem(
    sessionId: number,
    productId: number,
    expectedQty: number,
    mode: 'increment' | 'set',
    quantity: number,
    db: DatabaseSync = getDb()
  ): StockCountItem {
    const now = new Date().toISOString();
    const existing = db
      .prepare('SELECT id, counted_qty FROM stock_count_items WHERE session_id = ? AND product_id = ?')
      .get(sessionId, productId) as { id: number; counted_qty: number } | undefined;

    const nextCounted =
      mode === 'increment'
        ? Math.round(((existing?.counted_qty ?? 0) + quantity) * 1000) / 1000
        : Math.round(quantity * 1000) / 1000;
    const diff = Math.round((nextCounted - expectedQty) * 1000) / 1000;

    if (existing) {
      db.prepare(
        `UPDATE stock_count_items
         SET expected_qty = ?, counted_qty = ?, difference_qty = ?, last_scanned_at = ?
         WHERE id = ?`
      ).run(expectedQty, nextCounted, diff, now, existing.id);
    } else {
      db.prepare(
        `INSERT INTO stock_count_items (session_id, product_id, expected_qty, counted_qty, difference_qty, last_scanned_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(sessionId, productId, expectedQty, nextCounted, diff, now);
    }

    const row = db
      .prepare(
        `SELECT sci.*, p.name as product_name, p.sku as product_sku, p.unit
         FROM stock_count_items sci
         JOIN products p ON p.id = sci.product_id
         WHERE sci.session_id = ? AND sci.product_id = ?`
      )
      .get(sessionId, productId) as unknown as ItemRow;
    return mapItem(row);
  },

  setStatus(
    sessionId: number,
    status: StockCountStatus,
    approvedBy: number | null,
    db: DatabaseSync = getDb()
  ): StockCountSession {
    const now = new Date().toISOString();
    db.prepare(
      'UPDATE stock_count_sessions SET status = ?, approved_by = ?, approved_at = ? WHERE id = ?'
    ).run(status, status === 'approved' ? approvedBy : null, status === 'approved' ? now : null, sessionId);
    return this.findById(sessionId, db)!;
  },

  countOpen(db: DatabaseSync = getDb()): number {
    return (
      db.prepare("SELECT COUNT(*) as c FROM stock_count_sessions WHERE status = 'draft'").get() as {
        c: number;
      }
    ).c;
  },
};

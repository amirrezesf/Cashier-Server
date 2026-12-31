import type { DatabaseSync } from 'node:sqlite';
import { getDb } from '../db/index.ts';
import type { PaginatedResult, ProductSerial, SerialStatus } from '../../shared/types.ts';
import { paginateResult, type ListQuery } from '../utils/query.ts';

interface SerialRow {
  id: number;
  product_id: number;
  product_name: string;
  product_sku: string;
  warehouse_id: number | null;
  warehouse_name: string | null;
  serial_number: string;
  status: SerialStatus;
  warranty_months: number;
  warranty_expires_at: string | null;
  note: string;
  created_at: string;
  updated_at: string;
}

function mapSerial(row: SerialRow): ProductSerial {
  return {
    id: row.id,
    productId: row.product_id,
    productName: row.product_name,
    productSku: row.product_sku,
    warehouseId: row.warehouse_id,
    warehouseName: row.warehouse_name,
    serialNumber: row.serial_number,
    status: row.status,
    warrantyMonths: row.warranty_months,
    warrantyExpiresAt: row.warranty_expires_at,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export const serialsRepo = {
  list(
    query: ListQuery,
    filters: { productId?: number; warehouseId?: number; status?: SerialStatus },
    db: DatabaseSync = getDb()
  ): PaginatedResult<ProductSerial> {
    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (query.search) {
      clauses.push('(s.serial_number LIKE ? OR p.name LIKE ? OR p.sku LIKE ? OR s.note LIKE ?)');
      const s = `%${query.search}%`;
      params.push(s, s, s, s);
    }
    if (filters.productId) {
      clauses.push('s.product_id = ?');
      params.push(filters.productId);
    }
    if (filters.warehouseId) {
      clauses.push('s.warehouse_id = ?');
      params.push(filters.warehouseId);
    }
    if (filters.status) {
      clauses.push('s.status = ?');
      params.push(filters.status);
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const sortMap: Record<string, string> = {
      id: 's.id',
      serialNumber: 's.serial_number',
      status: 's.status',
      productName: 'p.name',
      updatedAt: 's.updated_at',
    };
    const sortCol = sortMap[query.sortBy] || 's.id';

    const total = (
      db
        .prepare(
          `SELECT COUNT(*) as c
           FROM product_serials s
           JOIN products p ON p.id = s.product_id
           ${where}`
        )
        .get(...params) as { c: number }
    ).c;

    const rows = db
      .prepare(
        `SELECT s.*, p.name as product_name, p.sku as product_sku, w.name as warehouse_name
         FROM product_serials s
         JOIN products p ON p.id = s.product_id
         LEFT JOIN warehouses w ON w.id = s.warehouse_id
         ${where}
         ORDER BY ${sortCol} ${query.sortDir}
         LIMIT ? OFFSET ?`
      )
      .all(...params, query.pageSize, query.offset) as unknown as SerialRow[];

    return paginateResult(rows.map(mapSerial), total, query.page, query.pageSize);
  },

  findById(id: number, db: DatabaseSync = getDb()): ProductSerial | undefined {
    const row = db
      .prepare(
        `SELECT s.*, p.name as product_name, p.sku as product_sku, w.name as warehouse_name
         FROM product_serials s
         JOIN products p ON p.id = s.product_id
         LEFT JOIN warehouses w ON w.id = s.warehouse_id
         WHERE s.id = ?`
      )
      .get(id) as SerialRow | undefined;
    return row ? mapSerial(row) : undefined;
  },

  findBySerialNumber(sn: string, db: DatabaseSync = getDb()): ProductSerial | undefined {
    const row = db
      .prepare(
        `SELECT s.*, p.name as product_name, p.sku as product_sku, w.name as warehouse_name
         FROM product_serials s
         JOIN products p ON p.id = s.product_id
         LEFT JOIN warehouses w ON w.id = s.warehouse_id
         WHERE s.serial_number = ?`
      )
      .get(sn) as SerialRow | undefined;
    return row ? mapSerial(row) : undefined;
  },

  create(
    data: {
      productId: number;
      warehouseId: number | null;
      serialNumber: string;
      status: SerialStatus;
      warrantyMonths: number;
      warrantyExpiresAt?: string | null;
      note: string;
    },
    db: DatabaseSync = getDb()
  ): ProductSerial {
    const now = new Date().toISOString();
    const res = db
      .prepare(
        `INSERT INTO product_serials (
          product_id, warehouse_id, serial_number, status, warranty_months, warranty_expires_at, note, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        data.productId,
        data.warehouseId,
        data.serialNumber,
        data.status,
        data.warrantyMonths,
        data.warrantyExpiresAt ?? null,
        data.note,
        now,
        now
      );
    return this.findById(Number(res.lastInsertRowid), db)!;
  },

  update(
    id: number,
    data: {
      warehouseId?: number | null;
      status?: SerialStatus;
      warrantyExpiresAt?: string | null;
      note?: string;
    },
    db: DatabaseSync = getDb()
  ): ProductSerial | undefined {
    const current = this.findById(id, db);
    if (!current) return undefined;
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE product_serials
       SET warehouse_id = ?, status = ?, warranty_expires_at = ?, note = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      data.warehouseId !== undefined ? data.warehouseId : current.warehouseId,
      data.status ?? current.status,
      data.warrantyExpiresAt !== undefined ? data.warrantyExpiresAt : current.warrantyExpiresAt,
      data.note !== undefined ? data.note : current.note,
      now,
      id
    );
    return this.findById(id, db);
  },

  countInStock(db: DatabaseSync = getDb()): number {
    return (
      db.prepare("SELECT COUNT(*) as c FROM product_serials WHERE status = 'in_stock'").get() as {
        c: number;
      }
    ).c;
  },
};

import type { DatabaseSync } from 'node:sqlite';
import { getDb } from '../db/index.ts';
import type { MovementType, PaginatedResult, StockMovement } from '../../shared/types.ts';
import { paginateResult, type ListQuery } from '../utils/query.ts';
import { serverEventSyncService } from '../services/eventSync.service.ts';

interface MovementRow {
  id: number;
  product_id: number;
  product_name: string;
  product_sku: string;
  warehouse_id: number;
  warehouse_name: string;
  movement_type: MovementType;
  quantity: number;
  unit_cost_rial: number | null;
  reference_type: string | null;
  reference_id: number | null;
  batch_id: string | null;
  note: string;
  movement_date: string;
  created_by: number | null;
  created_by_name: string | null;
  created_at: string;
}

function mapMovement(row: MovementRow, includeCost: boolean): StockMovement {
  const m: StockMovement = {
    id: row.id,
    productId: row.product_id,
    productName: row.product_name,
    productSku: row.product_sku,
    warehouseId: row.warehouse_id,
    warehouseName: row.warehouse_name,
    movementType: row.movement_type,
    quantity: Math.round(row.quantity * 1000) / 1000,
    referenceType: row.reference_type,
    referenceId: row.reference_id,
    batchId: row.batch_id,
    note: row.note,
    movementDate: row.movement_date,
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    createdAt: row.created_at,
  };
  if (includeCost) {
    m.unitCostRial = row.unit_cost_rial;
  }
  return m;
}

export const inventoryRepo = {
  getProductStockInWarehouse(productId: number, warehouseId: number, db: DatabaseSync = getDb()): number {
    const row = db
      .prepare('SELECT COALESCE(SUM(quantity), 0) as qty FROM stock_movements WHERE product_id = ? AND warehouse_id = ?')
      .get(productId, warehouseId) as { qty: number };
    return Math.round((row?.qty ?? 0) * 1000) / 1000;
  },

  getProductTotalStock(productId: number, db: DatabaseSync = getDb()): number {
    const row = db
      .prepare('SELECT COALESCE(SUM(quantity), 0) as qty FROM stock_movements WHERE product_id = ?')
      .get(productId) as { qty: number };
    return Math.round((row?.qty ?? 0) * 1000) / 1000;
  },

  insertMovement(
    data: {
      productId: number;
      warehouseId: number;
      movementType: MovementType;
      quantity: number;
      unitCostRial?: number | null;
      referenceType?: string | null;
      referenceId?: number | null;
      batchId?: string | null;
      note?: string;
      movementDate: string;
      createdBy: number | null;
    },
    db: DatabaseSync = getDb()
  ): number {
    const createdAt = new Date().toISOString();
    const res = db
      .prepare(
        `INSERT INTO stock_movements (
          product_id, warehouse_id, movement_type, quantity, unit_cost_rial,
          reference_type, reference_id, batch_id, note, movement_date, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        data.productId,
        data.warehouseId,
        data.movementType,
        data.quantity,
        data.unitCostRial ?? null,
        data.referenceType ?? null,
        data.referenceId ?? null,
        data.batchId ?? null,
        data.note ?? '',
        data.movementDate,
        data.createdBy,
        createdAt
      );
    serverEventSyncService.emitStockMovementFromActiveStore(db, {
      productId: data.productId,
      warehouseId: data.warehouseId,
      movementType: data.movementType,
      quantity: data.quantity,
      unitCostRial: data.unitCostRial ?? null,
      referenceType: data.referenceType ?? null,
      batchId: data.batchId ?? null,
      note: data.note ?? '',
      movementDate: data.movementDate,
      createdAt,
    });
    return Number(res.lastInsertRowid);
  },

  findById(id: number, includeCost: boolean, db: DatabaseSync = getDb()): StockMovement | undefined {
    const row = db
      .prepare(
        `SELECT sm.*, p.name as product_name, p.sku as product_sku, w.name as warehouse_name, u.full_name as created_by_name
         FROM stock_movements sm
         JOIN products p ON p.id = sm.product_id
         JOIN warehouses w ON w.id = sm.warehouse_id
         LEFT JOIN users u ON u.id = sm.created_by
         WHERE sm.id = ?`
      )
      .get(id) as MovementRow | undefined;
    return row ? mapMovement(row, includeCost) : undefined;
  },

  list(
    query: ListQuery,
    filters: {
      productId?: number;
      warehouseId?: number;
      movementType?: MovementType;
      fromDate?: string;
      toDate?: string;
    },
    includeCost: boolean,
    db: DatabaseSync = getDb()
  ): PaginatedResult<StockMovement> {
    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (query.search) {
      clauses.push('(p.name LIKE ? OR p.sku LIKE ? OR sm.note LIKE ? OR w.name LIKE ?)');
      const s = `%${query.search}%`;
      params.push(s, s, s, s);
    }
    if (filters.productId) {
      clauses.push('sm.product_id = ?');
      params.push(filters.productId);
    }
    if (filters.warehouseId) {
      clauses.push('sm.warehouse_id = ?');
      params.push(filters.warehouseId);
    }
    if (filters.movementType) {
      clauses.push('sm.movement_type = ?');
      params.push(filters.movementType);
    }
    if (filters.fromDate) {
      clauses.push('sm.movement_date >= ?');
      params.push(filters.fromDate);
    }
    if (filters.toDate) {
      clauses.push('sm.movement_date <= ?');
      params.push(filters.toDate);
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const sortMap: Record<string, string> = {
      id: 'sm.id',
      movementDate: 'sm.movement_date',
      quantity: 'sm.quantity',
      movementType: 'sm.movement_type',
      productName: 'p.name',
      warehouseName: 'w.name',
    };
    const sortCol = sortMap[query.sortBy] || 'sm.id';

    const total = (
      db
        .prepare(
          `SELECT COUNT(*) as c
           FROM stock_movements sm
           JOIN products p ON p.id = sm.product_id
           JOIN warehouses w ON w.id = sm.warehouse_id
           ${where}`
        )
        .get(...params) as { c: number }
    ).c;

    const rows = db
      .prepare(
        `SELECT sm.*, p.name as product_name, p.sku as product_sku, w.name as warehouse_name, u.full_name as created_by_name
         FROM stock_movements sm
         JOIN products p ON p.id = sm.product_id
         JOIN warehouses w ON w.id = sm.warehouse_id
         LEFT JOIN users u ON u.id = sm.created_by
         ${where}
         ORDER BY ${sortCol} ${query.sortDir}, sm.id DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, query.pageSize, query.offset) as unknown as MovementRow[];

    return paginateResult(
      rows.map((r) => mapMovement(r, includeCost)),
      total,
      query.page,
      query.pageSize
    );
  },

  recent(limit: number, includeCost: boolean, db: DatabaseSync = getDb()): StockMovement[] {
    const rows = db
      .prepare(
        `SELECT sm.*, p.name as product_name, p.sku as product_sku, w.name as warehouse_name, u.full_name as created_by_name
         FROM stock_movements sm
         JOIN products p ON p.id = sm.product_id
         JOIN warehouses w ON w.id = sm.warehouse_id
         LEFT JOIN users u ON u.id = sm.created_by
         ORDER BY sm.id DESC
         LIMIT ?`
      )
      .all(limit) as unknown as MovementRow[];
    return rows.map((r) => mapMovement(r, includeCost));
  },
};

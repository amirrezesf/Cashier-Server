import type { DatabaseSync } from 'node:sqlite';
import { getDb } from '../db/index.ts';
import type { Warehouse, WarehouseType } from '../../shared/types.ts';

interface WarehouseRow {
  id: number;
  name: string;
  code: string;
  type: WarehouseType;
  address: string;
  is_active: number;
  created_at: string;
  total_skus?: number;
  total_units?: number;
  stock_value_rial?: number;
}

function mapWarehouse(row: WarehouseRow, includeCost: boolean): Warehouse {
  const w: Warehouse = {
    id: row.id,
    name: row.name,
    code: row.code,
    type: row.type,
    address: row.address,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    totalSkus: row.total_skus ?? 0,
    totalUnits: Math.round((row.total_units ?? 0) * 1000) / 1000,
  };
  if (includeCost) {
    w.stockValueRial = Math.round(row.stock_value_rial ?? 0);
  }
  return w;
}

export const warehousesRepo = {
  list(includeCost: boolean, activeOnly = false, db: DatabaseSync = getDb()): Warehouse[] {
    const where = activeOnly ? 'WHERE w.is_active = 1' : '';
    const rows = db
      .prepare(
        `SELECT
           w.*,
           COALESCE(SUM(CASE WHEN agg.qty > 0 THEN 1 ELSE 0 END), 0) as total_skus,
           COALESCE(SUM(agg.qty), 0) as total_units,
           COALESCE(SUM(CASE WHEN agg.qty > 0 THEN agg.qty * p.avg_cost_rial ELSE 0 END), 0) as stock_value_rial
         FROM warehouses w
         LEFT JOIN (
           SELECT warehouse_id, product_id, SUM(quantity) as qty
           FROM stock_movements
           GROUP BY warehouse_id, product_id
         ) agg ON agg.warehouse_id = w.id
         LEFT JOIN products p ON p.id = agg.product_id
         ${where}
         GROUP BY w.id
         ORDER BY w.id ASC`
      )
      .all() as unknown as WarehouseRow[];
    return rows.map((r) => mapWarehouse(r, includeCost));
  },

  findById(id: number, includeCost = true, db: DatabaseSync = getDb()): Warehouse | undefined {
    const row = db
      .prepare(
        `SELECT
           w.*,
           COALESCE(SUM(CASE WHEN agg.qty > 0 THEN 1 ELSE 0 END), 0) as total_skus,
           COALESCE(SUM(agg.qty), 0) as total_units,
           COALESCE(SUM(CASE WHEN agg.qty > 0 THEN agg.qty * p.avg_cost_rial ELSE 0 END), 0) as stock_value_rial
         FROM warehouses w
         LEFT JOIN (
           SELECT warehouse_id, product_id, SUM(quantity) as qty
           FROM stock_movements
           GROUP BY warehouse_id, product_id
         ) agg ON agg.warehouse_id = w.id
         LEFT JOIN products p ON p.id = agg.product_id
         WHERE w.id = ?
         GROUP BY w.id`
      )
      .get(id) as WarehouseRow | undefined;
    return row ? mapWarehouse(row, includeCost) : undefined;
  },

  create(
    data: { name: string; code: string; type: WarehouseType; address: string; isActive: boolean },
    db: DatabaseSync = getDb()
  ): Warehouse {
    const now = new Date().toISOString();
    const res = db
      .prepare(
        'INSERT INTO warehouses (name, code, type, address, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(data.name, data.code, data.type, data.address, data.isActive ? 1 : 0, now);
    return this.findById(Number(res.lastInsertRowid), true, db)!;
  },

  update(
    id: number,
    data: { name: string; code: string; type: WarehouseType; address: string; isActive: boolean },
    db: DatabaseSync = getDb()
  ): Warehouse | undefined {
    const res = db
      .prepare(
        'UPDATE warehouses SET name = ?, code = ?, type = ?, address = ?, is_active = ? WHERE id = ?'
      )
      .run(data.name, data.code, data.type, data.address, data.isActive ? 1 : 0, id);
    if (Number(res.changes) === 0) return undefined;
    return this.findById(id, true, db);
  },

  getStockBreakdown(warehouseId: number, db: DatabaseSync = getDb()) {
    return db
      .prepare(
        `SELECT
           p.id as productId,
           p.sku,
           p.name,
           p.brand,
           p.unit,
           p.min_stock as minStock,
           p.tracks_serial as tracksSerial,
           SUM(sm.quantity) as quantity
         FROM stock_movements sm
         JOIN products p ON p.id = sm.product_id
         WHERE sm.warehouse_id = ?
         GROUP BY p.id
         HAVING ABS(SUM(sm.quantity)) > 0.0001
         ORDER BY p.name ASC`
      )
      .all(warehouseId) as Array<{
        productId: number;
        sku: string;
        name: string;
        brand: string;
        unit: string;
        minStock: number;
        tracksSerial: number;
        quantity: number;
      }>;
  },
};

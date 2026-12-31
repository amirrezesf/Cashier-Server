import type { DatabaseSync } from 'node:sqlite';
import { getDb } from '../db/index.ts';
import type {
  BulkPriceBatchSummary,
  BulkPriceDirection,
  BulkPriceMode,
  BulkPricePreviewItem,
  BulkPriceRounding,
  BulkPriceSkippedItem,
  BulkPriceTarget,
} from '../../shared/bulkPrice.ts';

export interface TargetProductRow {
  id: number;
  sku: string;
  name: string;
  brand: string;
  category_name: string | null;
  retail_price_rial: number;
  colleague_price_rial: number;
  installer_price_rial: number;
  avg_cost_rial: number;
}

interface BatchRow {
  id: number;
  mode: BulkPriceMode;
  direction: BulkPriceDirection;
  value: number;
  rounding: BulkPriceRounding;
  targets_json: string;
  filters_json: string;
  affected_count: number;
  warning_count: number;
  created_by: number | null;
  created_by_name: string | null;
  created_at: string;
  undone_at: string | null;
  undone_by: number | null;
  undone_by_name: string | null;
  undo_restored_count: number | null;
  undo_skipped_json: string;
}

export interface BatchItemRow {
  id: number;
  batch_id: number;
  product_id: number;
  sku: string;
  product_name: string;
  old_retail_price_rial: number;
  old_colleague_price_rial: number;
  old_installer_price_rial: number;
  new_retail_price_rial: number;
  new_colleague_price_rial: number;
  new_installer_price_rial: number;
  avg_cost_rial: number;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapBatch(row: BatchRow): BulkPriceBatchSummary {
  return {
    id: row.id,
    mode: row.mode,
    direction: row.direction,
    value: row.value,
    rounding: row.rounding,
    targets: safeJsonParse<BulkPriceTarget[]>(row.targets_json, []),
    filters: safeJsonParse<BulkPriceBatchSummary['filters']>(row.filters_json, {}),
    affectedCount: row.affected_count,
    warningCount: row.warning_count,
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    createdAt: row.created_at,
    undoneAt: row.undone_at,
    undoneBy: row.undone_by,
    undoneByName: row.undone_by_name,
    undoRestoredCount: row.undo_restored_count,
    undoSkipped: safeJsonParse<BulkPriceSkippedItem[]>(row.undo_skipped_json, []),
  };
}

export const bulkPriceRepo = {
  listBrands(db: DatabaseSync = getDb()): string[] {
    const rows = db
      .prepare(
        `SELECT DISTINCT TRIM(brand) as brand
         FROM products
         WHERE TRIM(brand) <> ''
         ORDER BY brand ASC`
      )
      .all() as Array<{ brand: string }>;
    return rows.map((r) => r.brand);
  },

  findTargetProducts(
    filters: {
      categoryIds?: number[];
      brand?: string;
      productIds?: number[];
    },
    db: DatabaseSync = getDb()
  ): TargetProductRow[] {
    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (filters.productIds && filters.productIds.length > 0) {
      clauses.push(`p.id IN (${filters.productIds.map(() => '?').join(',')})`);
      params.push(...filters.productIds);
    }

    if (filters.categoryIds && filters.categoryIds.length > 0) {
      clauses.push(`p.category_id IN (${filters.categoryIds.map(() => '?').join(',')})`);
      params.push(...filters.categoryIds);
    }

    if (filters.brand && filters.brand.trim()) {
      clauses.push('TRIM(p.brand) = ?');
      params.push(filters.brand.trim());
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    return db
      .prepare(
        `SELECT
          p.id, p.sku, p.name, p.brand,
          c.name as category_name,
          p.retail_price_rial, p.colleague_price_rial, p.installer_price_rial,
          p.avg_cost_rial
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
         ${where}
         ORDER BY p.id ASC`
      )
      .all(...params) as unknown as TargetProductRow[];
  },

  createBatch(
    params: {
      mode: BulkPriceMode;
      direction: BulkPriceDirection;
      value: number;
      rounding: BulkPriceRounding;
      targets: BulkPriceTarget[];
      filters: { categoryId?: number | null; brand?: string; productIds?: number[] };
      items: BulkPricePreviewItem[];
      warningCount: number;
      createdBy: number | null;
      createdByName: string | null;
      createdAt: string;
    },
    db: DatabaseSync
  ): BulkPriceBatchSummary {
    const res = db
      .prepare(
        `INSERT INTO bulk_price_batches (
          mode, direction, value, rounding, targets_json, filters_json,
          affected_count, warning_count, created_by, created_by_name, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.mode,
        params.direction,
        params.value,
        params.rounding,
        JSON.stringify(params.targets),
        JSON.stringify(params.filters),
        params.items.length,
        params.warningCount,
        params.createdBy,
        params.createdByName,
        params.createdAt
      );
    const batchId = Number(res.lastInsertRowid);

    const insItem = db.prepare(
      `INSERT INTO bulk_price_batch_items (
        batch_id, product_id, sku, product_name,
        old_retail_price_rial, old_colleague_price_rial, old_installer_price_rial,
        new_retail_price_rial, new_colleague_price_rial, new_installer_price_rial,
        avg_cost_rial
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const updProduct = db.prepare(
      `UPDATE products
       SET retail_price_rial = ?, colleague_price_rial = ?, installer_price_rial = ?, updated_at = ?
       WHERE id = ?`
    );

    for (const item of params.items) {
      insItem.run(
        batchId,
        item.productId,
        item.sku,
        item.name,
        item.oldRetailPriceRial,
        item.oldColleaguePriceRial,
        item.oldInstallerPriceRial,
        item.newRetailPriceRial,
        item.newColleaguePriceRial,
        item.newInstallerPriceRial,
        item.avgCostRial
      );
      updProduct.run(
        item.newRetailPriceRial,
        item.newColleaguePriceRial,
        item.newInstallerPriceRial,
        params.createdAt,
        item.productId
      );
    }

    return this.getBatchById(batchId, db)!;
  },

  getBatchById(id: number, db: DatabaseSync = getDb()): BulkPriceBatchSummary | null {
    const row = db
      .prepare('SELECT * FROM bulk_price_batches WHERE id = ?')
      .get(id) as unknown as BatchRow | undefined;
    return row ? mapBatch(row) : null;
  },

  getLastActiveBatch(db: DatabaseSync = getDb()): BulkPriceBatchSummary | null {
    const row = db
      .prepare('SELECT * FROM bulk_price_batches WHERE undone_at IS NULL ORDER BY id DESC LIMIT 1')
      .get() as unknown as BatchRow | undefined;
    return row ? mapBatch(row) : null;
  },

  getBatchItems(batchId: number, db: DatabaseSync = getDb()): BatchItemRow[] {
    return db
      .prepare('SELECT * FROM bulk_price_batch_items WHERE batch_id = ? ORDER BY id ASC')
      .all(batchId) as unknown as BatchItemRow[];
  },

  getCurrentProductPrices(
    productId: number,
    db: DatabaseSync
  ): {
    id: number;
    sku: string;
    name: string;
    retail_price_rial: number;
    colleague_price_rial: number;
    installer_price_rial: number;
  } | null {
    const row = db
      .prepare(
        `SELECT id, sku, name, retail_price_rial, colleague_price_rial, installer_price_rial
         FROM products WHERE id = ?`
      )
      .get(productId) as
      | {
          id: number;
          sku: string;
          name: string;
          retail_price_rial: number;
          colleague_price_rial: number;
          installer_price_rial: number;
        }
      | undefined;
    return row ?? null;
  },

  restoreProductPrices(
    productId: number,
    prices: { retail: number; colleague: number; installer: number },
    updatedAt: string,
    db: DatabaseSync
  ): void {
    db.prepare(
      `UPDATE products
       SET retail_price_rial = ?, colleague_price_rial = ?, installer_price_rial = ?, updated_at = ?
       WHERE id = ?`
    ).run(prices.retail, prices.colleague, prices.installer, updatedAt, productId);
  },

  markBatchUndone(
    params: {
      batchId: number;
      undoneAt: string;
      undoneBy: number | null;
      undoneByName: string | null;
      restoredCount: number;
      skipped: BulkPriceSkippedItem[];
    },
    db: DatabaseSync
  ): BulkPriceBatchSummary {
    db.prepare(
      `UPDATE bulk_price_batches
       SET undone_at = ?, undone_by = ?, undone_by_name = ?, undo_restored_count = ?, undo_skipped_json = ?
       WHERE id = ?`
    ).run(
      params.undoneAt,
      params.undoneBy,
      params.undoneByName,
      params.restoredCount,
      JSON.stringify(params.skipped),
      params.batchId
    );
    return this.getBatchById(params.batchId, db)!;
  },
};

import type { DatabaseSync } from 'node:sqlite';
import {
  categoryUpsertPayloadSchema,
  productUpsertPayloadSchema,
  stockMovementRecordedPayloadSchema,
  warehouseUpsertPayloadSchema,
  type SyncEventEnvelope,
} from '../../shared/eventSync.ts';

export class EventSyncApplyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EventSyncApplyError';
  }
}

export interface EventSyncApplyResult {
  warning?: string;
}

function findOrCreateCategoryId(
  db: DatabaseSync,
  name: string | null | undefined,
  occurredAt: string
): number | null {
  const trimmed = (name || '').trim();
  if (!trimmed) return null;
  const existing = db
    .prepare('SELECT id FROM categories WHERE LOWER(name) = LOWER(?) LIMIT 1')
    .get(trimmed) as { id: number } | undefined;
  if (existing) return existing.id;
  const res = db
    .prepare('INSERT INTO categories (name, parent_id, sort_order, created_at) VALUES (?, NULL, 0, ?)')
    .run(trimmed, occurredAt);
  return Number(res.lastInsertRowid);
}

/**
 * Applies a single sync event directly to the target SQLite database.
 * Uses business keys (SKU, warehouse code, category name) and append-only stock movements
 * so Local and Server converge cleanly without auto-increment ID collisions or echoes.
 */
export function applySyncEventToDb(
  db: DatabaseSync,
  event: SyncEventEnvelope
): EventSyncApplyResult {
  const occurredAt = event.occurredAt || new Date().toISOString();

  if (event.eventType === 'CATEGORY_UPSERT') {
    const p = categoryUpsertPayloadSchema.parse(event.payload);
    const parentId = findOrCreateCategoryId(db, p.parentName ?? null, occurredAt);
    const existing = db
      .prepare('SELECT id FROM categories WHERE LOWER(name) = LOWER(?) LIMIT 1')
      .get(p.name) as { id: number } | undefined;
    if (existing) {
      db.prepare('UPDATE categories SET name = ?, parent_id = ?, sort_order = ? WHERE id = ?').run(
        p.name,
        parentId === existing.id ? null : parentId,
        p.sortOrder,
        existing.id
      );
    } else {
      db.prepare(
        'INSERT INTO categories (name, parent_id, sort_order, created_at) VALUES (?, ?, ?, ?)'
      ).run(p.name, parentId, p.sortOrder, occurredAt);
    }
    return {};
  }

  if (event.eventType === 'WAREHOUSE_UPSERT') {
    const p = warehouseUpsertPayloadSchema.parse(event.payload);
    const existing = db
      .prepare('SELECT id, created_at FROM warehouses WHERE LOWER(code) = LOWER(?) LIMIT 1')
      .get(p.code) as { id: number; created_at: string } | undefined;
    if (existing) {
      db.prepare(
        'UPDATE warehouses SET name = ?, code = ?, type = ?, address = ?, is_active = ? WHERE id = ?'
      ).run(p.name, p.code, p.type, p.address, p.isActive ? 1 : 0, existing.id);
    } else {
      db.prepare(
        'INSERT INTO warehouses (name, code, type, address, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(p.name, p.code, p.type, p.address, p.isActive ? 1 : 0, occurredAt);
    }
    return {};
  }

  if (event.eventType === 'PRODUCT_UPSERT') {
    const p = productUpsertPayloadSchema.parse(event.payload);
    const categoryId = findOrCreateCategoryId(db, p.categoryName ?? null, occurredAt);
    const existing = db
      .prepare(
        'SELECT id, updated_at, last_cost_rial, avg_cost_rial FROM products WHERE LOWER(sku) = LOWER(?) LIMIT 1'
      )
      .get(p.sku) as
      | { id: number; updated_at: string; last_cost_rial: number; avg_cost_rial: number }
      | undefined;

    let productId: number;
    if (existing) {
      // Last-write-wins using occurredAt vs stored updated_at to avoid stale overwrites
      if (existing.updated_at && occurredAt < existing.updated_at) {
        return { warning: `Stale product update skipped for SKU ${p.sku}` };
      }
      const nextLastCost =
        typeof p.lastCostRial === 'number' && p.lastCostRial >= 0
          ? p.lastCostRial
          : existing.last_cost_rial;
      const nextAvgCost =
        typeof p.avgCostRial === 'number' && p.avgCostRial >= 0
          ? p.avgCostRial
          : existing.avg_cost_rial;

      db.prepare(
        `UPDATE products SET
          sku = ?, name = ?, category_id = ?, brand = ?, model = ?, color = ?,
          unit = ?, secondary_unit = ?, secondary_unit_ratio = ?,
          retail_price_rial = ?, colleague_price_rial = ?, installer_price_rial = ?,
          last_cost_rial = ?, avg_cost_rial = ?,
          min_stock = ?, max_stock = ?, warranty_months = ?, tracks_serial = ?,
          is_active = ?, description = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        p.sku,
        p.name,
        categoryId,
        p.brand,
        p.model,
        p.color,
        p.unit,
        p.secondaryUnit,
        p.secondaryUnitRatio,
        Math.round(p.retailPriceRial),
        Math.round(p.colleaguePriceRial),
        Math.round(p.installerPriceRial),
        Math.round(nextLastCost),
        Math.round(nextAvgCost),
        p.minStock,
        p.maxStock,
        p.warrantyMonths,
        p.tracksSerial ? 1 : 0,
        p.isActive ? 1 : 0,
        p.description,
        occurredAt,
        existing.id
      );
      productId = existing.id;
    } else {
      const res = db
        .prepare(
          `INSERT INTO products (
            sku, name, category_id, brand, model, color,
            unit, secondary_unit, secondary_unit_ratio,
            retail_price_rial, colleague_price_rial, installer_price_rial,
            last_cost_rial, avg_cost_rial,
            min_stock, max_stock, warranty_months, tracks_serial,
            is_active, description, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          p.sku,
          p.name,
          categoryId,
          p.brand,
          p.model,
          p.color,
          p.unit,
          p.secondaryUnit,
          p.secondaryUnitRatio,
          Math.round(p.retailPriceRial),
          Math.round(p.colleaguePriceRial),
          Math.round(p.installerPriceRial),
          Math.round(p.lastCostRial ?? 0),
          Math.round(p.avgCostRial ?? 0),
          p.minStock,
          p.maxStock,
          p.warrantyMonths,
          p.tracksSerial ? 1 : 0,
          p.isActive ? 1 : 0,
          p.description,
          occurredAt,
          occurredAt
        );
      productId = Number(res.lastInsertRowid);
    }

    if (p.primaryBarcode) {
      const bcOwner = db
        .prepare('SELECT id, product_id FROM product_barcodes WHERE LOWER(barcode) = LOWER(?) LIMIT 1')
        .get(p.primaryBarcode) as { id: number; product_id: number } | undefined;
      if (!bcOwner) {
        db.prepare('UPDATE product_barcodes SET is_primary = 0 WHERE product_id = ?').run(productId);
        db.prepare(
          `INSERT INTO product_barcodes (product_id, barcode, is_primary, label, created_at)
           VALUES (?, ?, 1, 'همگام‌سازی', ?)`
        ).run(productId, p.primaryBarcode, occurredAt);
      }
    }
    return {};
  }

  if (event.eventType === 'STOCK_MOVEMENT_RECORDED') {
    const p = stockMovementRecordedPayloadSchema.parse(event.payload);
    const product = db
      .prepare('SELECT id FROM products WHERE LOWER(sku) = LOWER(?) LIMIT 1')
      .get(p.productSku) as { id: number } | undefined;
    if (!product) {
      throw new EventSyncApplyError(`کالا با کد SKU «${p.productSku}» هنوز همگام‌سازی نشده است.`);
    }
    const warehouse = db
      .prepare('SELECT id FROM warehouses WHERE LOWER(code) = LOWER(?) LIMIT 1')
      .get(p.warehouseCode) as { id: number } | undefined;
    if (!warehouse) {
      throw new EventSyncApplyError(`انبار با کد «${p.warehouseCode}» هنوز همگام‌سازی نشده است.`);
    }

    // Append-only ledger replay: NEVER block negative stock during sync replay so
    // concurrent offline sales and online warehouse reductions both preserve reality.
    db.prepare(
      `INSERT INTO stock_movements (
        product_id, warehouse_id, movement_type, quantity, unit_cost_rial,
        reference_type, reference_id, batch_id, note, movement_date, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL, ?)`
    ).run(
      product.id,
      warehouse.id,
      p.movementType,
      p.quantity,
      typeof p.unitCostRial === 'number' ? Math.round(p.unitCostRial) : null,
      p.referenceType ?? `sync:${event.origin}`,
      p.batchId ?? `SYNC-${event.eventId.slice(0, 8)}`,
      p.note,
      p.movementDate,
      occurredAt
    );

    const stockRow = db
      .prepare(
        'SELECT COALESCE(SUM(quantity), 0) as qty FROM stock_movements WHERE product_id = ? AND warehouse_id = ?'
      )
      .get(product.id, warehouse.id) as { qty: number };
    const nextQty = Math.round((stockRow?.qty ?? 0) * 1000) / 1000;
    if (nextQty < 0) {
      return {
        warning: `موجودی کالای ${p.productSku} در انبار ${p.warehouseCode} پس از همگام‌سازی منفی (${nextQty}) شد و نیاز به بررسی دارد.`,
      };
    }
    return {};
  }

  throw new EventSyncApplyError(`نوع رویداد همگام‌سازی پشتیبانی نمی‌شود: ${event.eventType}`);
}

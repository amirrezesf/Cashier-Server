import type { DatabaseSync } from 'node:sqlite';
import { getDb } from '../db/index.ts';
import type {
  PaginatedResult,
  Product,
  ProductBarcode,
  ProductImage,
  ProductSpec,
  WarehouseStockSummary,
} from '../../shared/types.ts';
import { paginateResult, type ListQuery } from '../utils/query.ts';

interface ProductRow {
  id: number;
  sku: string;
  name: string;
  category_id: number | null;
  category_name: string | null;
  brand: string;
  model: string;
  color: string;
  unit: string;
  secondary_unit: string;
  secondary_unit_ratio: number;
  retail_price_rial: number;
  colleague_price_rial: number;
  installer_price_rial: number;
  last_cost_rial: number;
  avg_cost_rial: number;
  min_stock: number;
  max_stock: number;
  warranty_months: number;
  tracks_serial: number;
  is_active: number;
  description: string;
  total_stock: number;
  warehouse_stock?: number;
  primary_barcode: string | null;
  primary_image_url: string | null;
  created_at: string;
  updated_at: string;
}

function mapProduct(row: ProductRow, includeCost: boolean): Product {
  const product: Product = {
    id: row.id,
    sku: row.sku,
    name: row.name,
    categoryId: row.category_id,
    categoryName: row.category_name ?? null,
    brand: row.brand,
    model: row.model,
    color: row.color,
    unit: row.unit,
    secondaryUnit: row.secondary_unit,
    secondaryUnitRatio: row.secondary_unit_ratio,
    retailPriceRial: row.retail_price_rial,
    colleaguePriceRial: row.colleague_price_rial,
    installerPriceRial: row.installer_price_rial,
    minStock: row.min_stock,
    maxStock: row.max_stock,
    warrantyMonths: row.warranty_months,
    tracksSerial: Boolean(row.tracks_serial),
    isActive: Boolean(row.is_active),
    description: row.description,
    totalStock: Math.round((row.total_stock ?? 0) * 1000) / 1000,
    ...(typeof row.warehouse_stock === 'number'
      ? { warehouseStock: Math.round(row.warehouse_stock * 1000) / 1000 }
      : {}),
    primaryBarcode: row.primary_barcode ?? null,
    primaryImageUrl: row.primary_image_url ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (includeCost) {
    product.lastCostRial = row.last_cost_rial;
    product.avgCostRial = row.avg_cost_rial;
  }
  return product;
}

const BASE_SELECT = `
  SELECT
    p.*,
    c.name as category_name,
    COALESCE((SELECT SUM(sm.quantity) FROM stock_movements sm WHERE sm.product_id = p.id), 0) as total_stock,
    (SELECT pb.barcode FROM product_barcodes pb WHERE pb.product_id = p.id ORDER BY pb.is_primary DESC, pb.id ASC LIMIT 1) as primary_barcode,
    (SELECT pi.url FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.is_primary DESC, pi.sort_order ASC, pi.id ASC LIMIT 1) as primary_image_url
  FROM products p
  LEFT JOIN categories c ON c.id = p.category_id
`;

export const productsRepo = {
  list(
    query: ListQuery,
    filters: {
      categoryIds?: number[];
      warehouseId?: number;
      includeWarehouseBreakdown?: boolean;
      activeOnly?: boolean;
      status?: 'all' | 'active' | 'inactive';
      lowStockOnly?: boolean;
      tracksSerial?: boolean;
      withoutBarcode?: boolean;
    },
    includeCost: boolean,
    db: DatabaseSync = getDb()
  ): PaginatedResult<Product> {
    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (query.search) {
      clauses.push(
        `(p.name LIKE ? OR p.sku LIKE ? OR p.brand LIKE ? OR p.model LIKE ? OR EXISTS (
          SELECT 1 FROM product_barcodes pb WHERE pb.product_id = p.id AND pb.barcode LIKE ?
        ))`
      );
      const s = `%${query.search}%`;
      params.push(s, s, s, s, s);
    }

    if (filters.categoryIds && filters.categoryIds.length > 0) {
      clauses.push(`p.category_id IN (${filters.categoryIds.map(() => '?').join(',')})`);
      params.push(...filters.categoryIds);
    }

    if (filters.warehouseId) {
      clauses.push(
        `EXISTS (
          SELECT 1 FROM stock_movements sm
          WHERE sm.product_id = p.id AND sm.warehouse_id = ?
          GROUP BY sm.product_id
          HAVING ABS(SUM(sm.quantity)) > 0.0001
        )`
      );
      params.push(filters.warehouseId);
    }

    if (filters.status === 'active' || filters.activeOnly) {
      clauses.push('p.is_active = 1');
    } else if (filters.status === 'inactive') {
      clauses.push('p.is_active = 0');
    }

    if (filters.lowStockOnly) {
      if (filters.warehouseId) {
        clauses.push(
          'p.min_stock > 0 AND COALESCE((SELECT SUM(sm.quantity) FROM stock_movements sm WHERE sm.product_id = p.id AND sm.warehouse_id = ?), 0) <= p.min_stock'
        );
        params.push(filters.warehouseId);
      } else {
        clauses.push(
          'p.min_stock > 0 AND COALESCE((SELECT SUM(sm.quantity) FROM stock_movements sm WHERE sm.product_id = p.id), 0) <= p.min_stock'
        );
      }
    }

    if (filters.tracksSerial !== undefined) {
      clauses.push('p.tracks_serial = ?');
      params.push(filters.tracksSerial ? 1 : 0);
    }

    if (filters.withoutBarcode) {
      clauses.push('NOT EXISTS (SELECT 1 FROM product_barcodes pb WHERE pb.product_id = p.id)');
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const sortMap: Record<string, string> = {
      id: 'p.id',
      name: 'p.name',
      sku: 'p.sku',
      brand: 'p.brand',
      retailPriceRial: 'p.retail_price_rial',
      totalStock: filters.warehouseId ? 'warehouse_stock' : 'total_stock',
      warehouseStock: 'warehouse_stock',
      createdAt: 'p.created_at',
      updatedAt: 'p.updated_at',
    };
    const sortCol = sortMap[query.sortBy] || 'p.id';

    const total = (
      db.prepare(`SELECT COUNT(*) as c FROM products p ${where}`).get(...params) as { c: number }
    ).c;

    const selectSql = filters.warehouseId
      ? `SELECT
          p.*,
          c.name as category_name,
          COALESCE((SELECT SUM(sm.quantity) FROM stock_movements sm WHERE sm.product_id = p.id), 0) as total_stock,
          COALESCE((SELECT SUM(sm.quantity) FROM stock_movements sm WHERE sm.product_id = p.id AND sm.warehouse_id = ?), 0) as warehouse_stock,
          (SELECT pb.barcode FROM product_barcodes pb WHERE pb.product_id = p.id ORDER BY pb.is_primary DESC, pb.id ASC LIMIT 1) as primary_barcode,
          (SELECT pi.url FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.is_primary DESC, pi.sort_order ASC, pi.id ASC LIMIT 1) as primary_image_url
        FROM products p
        LEFT JOIN categories c ON c.id = p.category_id`
      : BASE_SELECT;

    const rows = (
      filters.warehouseId
        ? db
            .prepare(`${selectSql} ${where} ORDER BY ${sortCol} ${query.sortDir} LIMIT ? OFFSET ?`)
            .all(filters.warehouseId, ...params, query.pageSize, query.offset)
        : db
            .prepare(`${selectSql} ${where} ORDER BY ${sortCol} ${query.sortDir} LIMIT ? OFFSET ?`)
            .all(...params, query.pageSize, query.offset)
    ) as unknown as ProductRow[];

    const mapped = rows.map((r) => mapProduct(r, includeCost));

    if ((filters.includeWarehouseBreakdown || filters.warehouseId) && mapped.length > 0) {
      const productIds = mapped.map((p) => p.id);
      const placeholders = productIds.map(() => '?').join(',');
      const bdRows = db
        .prepare(
          `SELECT
             sm.product_id as productId,
             w.id as warehouseId,
             w.name as warehouseName,
             w.code as warehouseCode,
             w.type as warehouseType,
             SUM(sm.quantity) as quantity
           FROM stock_movements sm
           JOIN warehouses w ON w.id = sm.warehouse_id
           WHERE sm.product_id IN (${placeholders})
           GROUP BY sm.product_id, w.id
           HAVING ABS(SUM(sm.quantity)) > 0.0001
           ORDER BY w.id ASC`
        )
        .all(...productIds) as unknown as Array<WarehouseStockSummary & { productId: number }>;

      const byProduct = new Map<number, WarehouseStockSummary[]>();
      for (const br of bdRows) {
        const list = byProduct.get(br.productId) || [];
        list.push({
          warehouseId: br.warehouseId,
          warehouseName: br.warehouseName,
          warehouseCode: br.warehouseCode,
          warehouseType: br.warehouseType,
          quantity: Math.round(br.quantity * 1000) / 1000,
        });
        byProduct.set(br.productId, list);
      }
      for (const prod of mapped) {
        prod.stockByWarehouse = byProduct.get(prod.id) || [];
      }
    }

    return paginateResult(mapped, total, query.page, query.pageSize);
  },

  findAllForExport(includeCost: boolean, db: DatabaseSync = getDb()): Product[] {
    const rows = db.prepare(`${BASE_SELECT} ORDER BY p.id ASC`).all() as unknown as ProductRow[];
    return rows.map((r) => mapProduct(r, includeCost));
  },

  findById(id: number, includeCost = true, db: DatabaseSync = getDb()): Product | undefined {
    const row = db.prepare(`${BASE_SELECT} WHERE p.id = ?`).get(id) as ProductRow | undefined;
    if (!row) return undefined;
    const product = mapProduct(row, includeCost);
    product.barcodes = this.getBarcodes(id, db);
    product.specs = this.getSpecs(id, db);
    product.images = this.getImages(id, db);
    return product;
  },

  findBySku(sku: string, includeCost = true, db: DatabaseSync = getDb()): Product | undefined {
    const row = db.prepare(`${BASE_SELECT} WHERE p.sku = ?`).get(sku) as ProductRow | undefined;
    return row ? mapProduct(row, includeCost) : undefined;
  },

  findByBarcode(barcode: string, includeCost = true, db: DatabaseSync = getDb()): Product | undefined {
    const row = db
      .prepare(
        `${BASE_SELECT}
         WHERE EXISTS (SELECT 1 FROM product_barcodes pb WHERE pb.product_id = p.id AND pb.barcode = ?)
            OR p.sku = ?`
      )
      .get(barcode, barcode) as ProductRow | undefined;
    if (!row) return undefined;
    const product = mapProduct(row, includeCost);
    product.barcodes = this.getBarcodes(product.id, db);
    product.specs = this.getSpecs(product.id, db);
    product.images = this.getImages(product.id, db);
    return product;
  },

  getBarcodes(productId: number, db: DatabaseSync = getDb()): ProductBarcode[] {
    const rows = db
      .prepare('SELECT id, product_id, barcode, is_primary, label FROM product_barcodes WHERE product_id = ? ORDER BY is_primary DESC, id ASC')
      .all(productId) as Array<{
      id: number;
      product_id: number;
      barcode: string;
      is_primary: number;
      label: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      productId: r.product_id,
      barcode: r.barcode,
      isPrimary: Boolean(r.is_primary),
      label: r.label,
    }));
  },

  getSpecs(productId: number, db: DatabaseSync = getDb()): ProductSpec[] {
    const rows = db
      .prepare('SELECT id, spec_key, spec_value FROM product_specs WHERE product_id = ? ORDER BY sort_order ASC, id ASC')
      .all(productId) as Array<{ id: number; spec_key: string; spec_value: string }>;
    return rows.map((r) => ({ id: r.id, key: r.spec_key, value: r.spec_value }));
  },

  getImages(productId: number, db: DatabaseSync = getDb()): ProductImage[] {
    const rows = db
      .prepare('SELECT id, product_id, url, is_primary, sort_order FROM product_images WHERE product_id = ? ORDER BY is_primary DESC, sort_order ASC, id ASC')
      .all(productId) as Array<{
      id: number;
      product_id: number;
      url: string;
      is_primary: number;
      sort_order: number;
    }>;
    return rows.map((r) => ({
      id: r.id,
      productId: r.product_id,
      url: r.url,
      isPrimary: Boolean(r.is_primary),
      sortOrder: r.sort_order,
    }));
  },

  getStockByWarehouse(productId: number, db: DatabaseSync = getDb()): WarehouseStockSummary[] {
    return db
      .prepare(
        `SELECT
           w.id as warehouseId,
           w.name as warehouseName,
           w.code as warehouseCode,
           w.type as warehouseType,
           COALESCE(SUM(sm.quantity), 0) as quantity
         FROM warehouses w
         LEFT JOIN stock_movements sm ON sm.warehouse_id = w.id AND sm.product_id = ?
         WHERE w.is_active = 1
         GROUP BY w.id
         ORDER BY w.id ASC`
      )
      .all(productId) as unknown as WarehouseStockSummary[];
  },

  create(
    data: {
      sku: string;
      name: string;
      categoryId: number | null;
      brand: string;
      model: string;
      color: string;
      unit: string;
      secondaryUnit: string;
      secondaryUnitRatio: number;
      retailPriceRial: number;
      colleaguePriceRial: number;
      installerPriceRial: number;
      minStock: number;
      maxStock: number;
      warrantyMonths: number;
      tracksSerial: boolean;
      isActive: boolean;
      description: string;
      barcodes: Array<{ barcode: string; isPrimary: boolean; label: string }>;
      specs: Array<{ key: string; value: string }>;
    },
    db: DatabaseSync = getDb()
  ): Product {
    const now = new Date().toISOString();
    const res = db
      .prepare(
        `INSERT INTO products (
          sku, name, category_id, brand, model, color, unit, secondary_unit, secondary_unit_ratio,
          retail_price_rial, colleague_price_rial, installer_price_rial, last_cost_rial, avg_cost_rial,
          min_stock, max_stock, warranty_months, tracks_serial, is_active, description, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        data.sku,
        data.name,
        data.categoryId,
        data.brand,
        data.model,
        data.color,
        data.unit,
        data.secondaryUnit,
        data.secondaryUnitRatio,
        data.retailPriceRial,
        data.colleaguePriceRial,
        data.installerPriceRial,
        data.minStock,
        data.maxStock,
        data.warrantyMonths,
        data.tracksSerial ? 1 : 0,
        data.isActive ? 1 : 0,
        data.description,
        now,
        now
      );
    const id = Number(res.lastInsertRowid);
    this.replaceBarcodes(id, data.barcodes, db);
    this.replaceSpecs(id, data.specs, db);
    return this.findById(id, true, db)!;
  },

  update(
    id: number,
    data: {
      sku: string;
      name: string;
      categoryId: number | null;
      brand: string;
      model: string;
      color: string;
      unit: string;
      secondaryUnit: string;
      secondaryUnitRatio: number;
      retailPriceRial: number;
      colleaguePriceRial: number;
      installerPriceRial: number;
      minStock: number;
      maxStock: number;
      warrantyMonths: number;
      tracksSerial: boolean;
      isActive: boolean;
      description: string;
      barcodes: Array<{ barcode: string; isPrimary: boolean; label: string }>;
      specs: Array<{ key: string; value: string }>;
    },
    db: DatabaseSync = getDb()
  ): Product | undefined {
    const now = new Date().toISOString();
    const res = db
      .prepare(
        `UPDATE products SET
          sku = ?, name = ?, category_id = ?, brand = ?, model = ?, color = ?,
          unit = ?, secondary_unit = ?, secondary_unit_ratio = ?,
          retail_price_rial = ?, colleague_price_rial = ?, installer_price_rial = ?,
          min_stock = ?, max_stock = ?, warranty_months = ?, tracks_serial = ?,
          is_active = ?, description = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        data.sku,
        data.name,
        data.categoryId,
        data.brand,
        data.model,
        data.color,
        data.unit,
        data.secondaryUnit,
        data.secondaryUnitRatio,
        data.retailPriceRial,
        data.colleaguePriceRial,
        data.installerPriceRial,
        data.minStock,
        data.maxStock,
        data.warrantyMonths,
        data.tracksSerial ? 1 : 0,
        data.isActive ? 1 : 0,
        data.description,
        now,
        id
      );
    if (Number(res.changes) === 0) return undefined;
    this.replaceBarcodes(id, data.barcodes, db);
    this.replaceSpecs(id, data.specs, db);
    return this.findById(id, true, db);
  },

  replaceBarcodes(
    productId: number,
    barcodes: Array<{ barcode: string; isPrimary: boolean; label: string }>,
    db: DatabaseSync = getDb()
  ): void {
    db.prepare('DELETE FROM product_barcodes WHERE product_id = ?').run(productId);
    const now = new Date().toISOString();
    const ins = db.prepare(
      'INSERT INTO product_barcodes (product_id, barcode, is_primary, label, created_at) VALUES (?, ?, ?, ?, ?)'
    );
    let hasPrimary = false;
    barcodes.forEach((b, idx) => {
      const isPrimary = b.isPrimary && !hasPrimary ? 1 : !hasPrimary && idx === barcodes.length - 1 ? 1 : 0;
      if (isPrimary) hasPrimary = true;
      ins.run(productId, b.barcode, isPrimary, b.label || '', now);
    });
  },

  addBarcode(
    productId: number,
    barcode: string,
    label: string,
    isPrimary: boolean,
    db: DatabaseSync = getDb()
  ): ProductBarcode {
    if (isPrimary) {
      db.prepare('UPDATE product_barcodes SET is_primary = 0 WHERE product_id = ?').run(productId);
    }
    const existingCount = (
      db.prepare('SELECT COUNT(*) as c FROM product_barcodes WHERE product_id = ?').get(productId) as {
        c: number;
      }
    ).c;
    const makePrimary = isPrimary || existingCount === 0 ? 1 : 0;
    const res = db
      .prepare(
        'INSERT INTO product_barcodes (product_id, barcode, is_primary, label, created_at) VALUES (?, ?, ?, ?, ?)'
      )
      .run(productId, barcode, makePrimary, label, new Date().toISOString());
    return {
      id: Number(res.lastInsertRowid),
      productId,
      barcode,
      isPrimary: Boolean(makePrimary),
      label,
    };
  },

  replaceSpecs(
    productId: number,
    specs: Array<{ key: string; value: string }>,
    db: DatabaseSync = getDb()
  ): void {
    db.prepare('DELETE FROM product_specs WHERE product_id = ?').run(productId);
    const ins = db.prepare(
      'INSERT INTO product_specs (product_id, spec_key, spec_value, sort_order) VALUES (?, ?, ?, ?)'
    );
    specs.forEach((s, idx) => {
      ins.run(productId, s.key, s.value, idx);
    });
  },

  addImage(productId: number, url: string, isPrimary = false, db: DatabaseSync = getDb()): ProductImage {
    if (isPrimary) {
      db.prepare('UPDATE product_images SET is_primary = 0 WHERE product_id = ?').run(productId);
    }
    const existingCount = (
      db.prepare('SELECT COUNT(*) as c FROM product_images WHERE product_id = ?').get(productId) as {
        c: number;
      }
    ).c;
    const makePrimary = isPrimary || existingCount === 0 ? 1 : 0;
    const res = db
      .prepare(
        'INSERT INTO product_images (product_id, url, is_primary, sort_order, created_at) VALUES (?, ?, ?, ?, ?)'
      )
      .run(productId, url, makePrimary, existingCount, new Date().toISOString());
    return {
      id: Number(res.lastInsertRowid),
      productId,
      url,
      isPrimary: Boolean(makePrimary),
      sortOrder: existingCount,
    };
  },

  deleteImage(productId: number, imageId: number, db: DatabaseSync = getDb()): boolean {
    const res = db
      .prepare('DELETE FROM product_images WHERE id = ? AND product_id = ?')
      .run(imageId, productId);
    return Number(res.changes) > 0;
  },

  updateCosts(
    productId: number,
    lastCostRial: number,
    avgCostRial: number,
    db: DatabaseSync = getDb()
  ): void {
    db.prepare('UPDATE products SET last_cost_rial = ?, avg_cost_rial = ?, updated_at = ? WHERE id = ?').run(
      Math.max(0, Math.round(lastCostRial)),
      Math.max(0, Math.round(avgCostRial)),
      new Date().toISOString(),
      productId
    );
  },

  setActive(productId: number, isActive: boolean, db: DatabaseSync = getDb()): boolean {
    const res = db
      .prepare('UPDATE products SET is_active = ?, updated_at = ? WHERE id = ?')
      .run(isActive ? 1 : 0, new Date().toISOString(), productId);
    return Number(res.changes) > 0;
  },
};

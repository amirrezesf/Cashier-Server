import crypto from 'node:crypto';
import { withTransaction } from '../db/index.ts';
import { productsRepo } from '../repositories/products.repo.ts';
import { categoriesRepo } from '../repositories/categories.repo.ts';
import { AppError } from '../utils/errors.ts';
import { logAudit } from './audit.service.ts';
import { serverEventSyncService } from './eventSync.service.ts';
import type { ListQuery } from '../utils/query.ts';
import type { AuthUser, PaginatedResult, Product } from '../../shared/types.ts';

export const productsService = {
  list(
    query: ListQuery,
    filters: {
      categoryId?: number;
      warehouseId?: number;
      includeWarehouseBreakdown?: boolean;
      status?: 'all' | 'active' | 'inactive';
      lowStockOnly?: boolean;
      tracksSerial?: boolean;
      withoutBarcode?: boolean;
    },
    includeCost: boolean
  ): PaginatedResult<Product> {
    const categoryIds = filters.categoryId
      ? categoriesRepo.getDescendantIds(filters.categoryId)
      : undefined;
    return productsRepo.list(
      query,
      {
        categoryIds,
        warehouseId: filters.warehouseId,
        includeWarehouseBreakdown: filters.includeWarehouseBreakdown,
        status: filters.status,
        lowStockOnly: filters.lowStockOnly,
        tracksSerial: filters.tracksSerial,
        withoutBarcode: filters.withoutBarcode,
      },
      includeCost
    );
  },

  getDetail(id: number, includeCost: boolean) {
    const product = productsRepo.findById(id, includeCost);
    if (!product) throw new AppError('کالا یافت نشد.', 404);
    const stockByWarehouse = productsRepo.getStockByWarehouse(id);
    return { product, stockByWarehouse };
  },

  lookupByBarcode(barcode: string, includeCost: boolean): Product | null {
    return productsRepo.findByBarcode(barcode.trim(), includeCost) ?? null;
  },

  create(
    input: Parameters<typeof productsRepo.create>[0],
    actor: AuthUser,
    ipAddress: string,
    includeCost = true
  ): Product {
    const created = withTransaction((db) => {
      if (input.categoryId !== null && !categoriesRepo.findById(input.categoryId, db)) {
        throw new AppError('دسته‌بندی انتخاب‌شده یافت نشد.', 404);
      }
      const p = productsRepo.create(input, db);
      logAudit({ actor, action: 'create', entityType: 'product', entityId: p.id, after: p, ipAddress }, db);
      serverEventSyncService.emitProductFromActiveStore(db, p.id);
      return p;
    });
    return includeCost ? created : stripCost(created);
  },

  update(
    id: number,
    input: Parameters<typeof productsRepo.update>[1],
    actor: AuthUser,
    ipAddress: string,
    includeCost = true
  ): Product {
    const updated = withTransaction((db) => {
      const before = productsRepo.findById(id, true, db);
      if (!before) throw new AppError('کالا یافت نشد.', 404);
      if (input.categoryId !== null && !categoriesRepo.findById(input.categoryId, db)) {
        throw new AppError('دسته‌بندی انتخاب‌شده یافت نشد.', 404);
      }
      const p = productsRepo.update(id, input, db);
      if (!p) throw new AppError('کالا یافت نشد.', 404);
      logAudit(
        { actor, action: 'update', entityType: 'product', entityId: id, before, after: p, ipAddress },
        db
      );
      serverEventSyncService.emitProductFromActiveStore(db, p.id);
      return p;
    });
    return includeCost ? updated : stripCost(updated);
  },

  attachBarcode(
    productId: number,
    barcode: string,
    label: string,
    isPrimary: boolean,
    actor: AuthUser,
    ipAddress: string
  ) {
    return withTransaction((db) => {
      const product = productsRepo.findById(productId, true, db);
      if (!product) throw new AppError('کالا یافت نشد.', 404);
      const added = productsRepo.addBarcode(productId, barcode, label, isPrimary, db);
      logAudit(
        {
          actor,
          action: 'update',
          entityType: 'product_barcode',
          entityId: productId,
          after: { productId, barcode, label, isPrimary },
          ipAddress,
        },
        db
      );
      return added;
    });
  },

  generateBarcode(productId: number, actor: AuthUser, ipAddress: string) {
    return withTransaction((db) => {
      const product = productsRepo.findById(productId, true, db);
      if (!product) throw new AppError('کالا یافت نشد.', 404);
      // Generate clean numeric internal CODE128 barcode (prefix 200 + 9 digits)
      const numericId = String(productId).padStart(6, '0');
      const randomTail = String(crypto.randomInt(100, 999));
      const code = `200${numericId}${randomTail}`;
      const added = productsRepo.addBarcode(productId, code, 'بارکد داخلی', !product.primaryBarcode, db);
      logAudit(
        {
          actor,
          action: 'create',
          entityType: 'product_barcode',
          entityId: productId,
          after: added,
          ipAddress,
        },
        db
      );
      return added;
    });
  },

  setActive(productId: number, isActive: boolean, actor: AuthUser, ipAddress: string): void {
    withTransaction((db) => {
      const before = productsRepo.findById(productId, true, db);
      if (!before) throw new AppError('کالا یافت نشد.', 404);
      productsRepo.setActive(productId, isActive, db);
      logAudit(
        {
          actor,
          action: 'update',
          entityType: 'product',
          entityId: productId,
          before: { isActive: before.isActive },
          after: { isActive },
          ipAddress,
        },
        db
      );
      serverEventSyncService.emitProductFromActiveStore(db, productId);
    });
  },

  addImage(productId: number, url: string, isPrimary: boolean, actor: AuthUser, ipAddress: string) {
    const img = productsRepo.addImage(productId, url, isPrimary);
    logAudit({
      actor,
      action: 'update',
      entityType: 'product_image',
      entityId: productId,
      after: img,
      ipAddress,
    });
    return img;
  },

  deleteImage(productId: number, imageId: number, actor: AuthUser, ipAddress: string): void {
    const deleted = productsRepo.deleteImage(productId, imageId);
    if (!deleted) throw new AppError('تصویر یافت نشد.', 404);
    logAudit({
      actor,
      action: 'delete',
      entityType: 'product_image',
      entityId: `${productId}:${imageId}`,
      ipAddress,
    });
  },
};

function stripCost(product: Product): Product {
  const copy = { ...product };
  delete copy.lastCostRial;
  delete copy.avgCostRial;
  return copy;
}

import crypto from 'node:crypto';
import { withTransaction } from '../db/index.ts';
import { stockCountsRepo } from '../repositories/stockCounts.repo.ts';
import { warehousesRepo } from '../repositories/warehouses.repo.ts';
import { productsRepo } from '../repositories/products.repo.ts';
import { inventoryRepo } from '../repositories/inventory.repo.ts';
import { settingsRepo } from '../repositories/settings.repo.ts';
import { AppError } from '../utils/errors.ts';
import { logAudit } from './audit.service.ts';
import { accountingService } from './accounting.service.ts';
import { assertStockAllowed } from './stockMath.ts';
import type { ListQuery } from '../utils/query.ts';
import type { AuthUser, StockCountSession, StockCountStatus } from '../../shared/types.ts';

export const stockCountsService = {
  list(query: ListQuery, status?: StockCountStatus) {
    return stockCountsRepo.list(query, status);
  },

  getDetail(id: number) {
    const session = stockCountsRepo.findById(id);
    if (!session) throw new AppError('جلسه انبارگردانی یافت نشد.', 404);
    const items = stockCountsRepo.getItems(id);
    return { session, items };
  },

  createSession(
    input: { warehouseId: number; countDate: string; note: string; includeAllProducts: boolean },
    actor: AuthUser,
    ipAddress: string
  ): StockCountSession {
    return withTransaction((db) => {
      const wh = warehousesRepo.findById(input.warehouseId, false, db);
      if (!wh) throw new AppError('انبار انتخاب‌شده یافت نشد.', 404);
      const code = `SC-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${crypto
        .randomBytes(2)
        .toString('hex')
        .toUpperCase()}`;
      const session = stockCountsRepo.createSession(
        {
          code,
          warehouseId: input.warehouseId,
          countDate: input.countDate,
          note: input.note,
          createdBy: actor.id,
          includeAllProducts: input.includeAllProducts,
        },
        db
      );
      logAudit(
        {
          actor,
          action: 'create',
          entityType: 'stock_count',
          entityId: session.id,
          after: session,
          ipAddress,
        },
        db
      );
      return session;
    });
  },

  recordEntry(
    sessionId: number,
    input: { productId?: number; barcode?: string; mode: 'increment' | 'set'; quantity: number },
    actor: AuthUser,
    ipAddress: string
  ) {
    return withTransaction((db) => {
      const session = stockCountsRepo.findById(sessionId, db);
      if (!session) throw new AppError('جلسه انبارگردانی یافت نشد.', 404);
      if (session.status !== 'draft') {
        throw new AppError('این جلسه بسته شده و امکان تغییر شمارش وجود ندارد.', 400);
      }

      let product = input.productId ? productsRepo.findById(input.productId, false, db) : undefined;
      if (!product && input.barcode) {
        product = productsRepo.findByBarcode(input.barcode, false, db);
        if (!product) {
          throw new AppError(`کالایی با بارکد «${input.barcode}» یافت نشد.`, 404, 'BARCODE_NOT_FOUND');
        }
      }
      if (!product) {
        throw new AppError('کالا یا بارکد را مشخص کنید.', 400);
      }

      const expectedQty = inventoryRepo.getProductStockInWarehouse(product.id, session.warehouseId, db);
      const item = stockCountsRepo.upsertCountItem(
        sessionId,
        product.id,
        expectedQty,
        input.mode,
        input.quantity,
        db
      );

      logAudit(
        {
          actor,
          action: 'update',
          entityType: 'stock_count_item',
          entityId: `${sessionId}:${product.id}`,
          after: item,
          ipAddress,
        },
        db
      );
      return item;
    });
  },

  approveSession(sessionId: number, actor: AuthUser, ipAddress: string) {
    return withTransaction((db) => {
      const session = stockCountsRepo.findById(sessionId, db);
      if (!session) throw new AppError('جلسه انبارگردانی یافت نشد.', 404);
      if (session.status !== 'draft') {
        throw new AppError('این جلسه قبلاً تأیید یا لغو شده است.', 400);
      }

      const items = stockCountsRepo.getItems(sessionId, db);
      const settings = settingsRepo.getAll(db);
      const batchId = `ADJ-${session.code}`;
      let adjustedCount = 0;

      for (const item of items) {
        const currentStock = inventoryRepo.getProductStockInWarehouse(
          item.productId,
          session.warehouseId,
          db
        );
        const diff = Math.round((item.countedQty - currentStock) * 1000) / 1000;
        if (Math.abs(diff) <= 0.0001) continue;

        assertStockAllowed(currentStock, diff, settings.allowNegativeStock);

        const product = productsRepo.findById(item.productId, true, db);
        const mvId = inventoryRepo.insertMovement(
          {
            productId: item.productId,
            warehouseId: session.warehouseId,
            movementType: 'adjustment',
            quantity: diff,
            unitCostRial: product?.avgCostRial ?? 0,
            referenceType: 'stock_count',
            referenceId: sessionId,
            batchId,
            note: `تعدیل انبارگردانی ${session.code}`,
            movementDate: session.countDate,
            createdBy: actor.id,
          },
          db
        );
        accountingService.postStockMovementVoucher(mvId, actor.id, db);
        adjustedCount++;
      }

      const updated = stockCountsRepo.setStatus(sessionId, 'approved', actor.id, db);
      logAudit(
        {
          actor,
          action: 'approve',
          entityType: 'stock_count',
          entityId: sessionId,
          before: session,
          after: { ...updated, adjustedCount },
          ipAddress,
        },
        db
      );
      return { session: updated, adjustedCount };
    });
  },

  cancelSession(sessionId: number, actor: AuthUser, ipAddress: string) {
    const session = stockCountsRepo.findById(sessionId);
    if (!session) throw new AppError('جلسه انبارگردانی یافت نشد.', 404);
    if (session.status !== 'draft') {
      throw new AppError('فقط جلسات در حال شمارش قابل لغو هستند.', 400);
    }
    const updated = stockCountsRepo.setStatus(sessionId, 'cancelled', null);
    logAudit({
      actor,
      action: 'cancel',
      entityType: 'stock_count',
      entityId: sessionId,
      before: session,
      after: updated,
      ipAddress,
    });
    return updated;
  },
};

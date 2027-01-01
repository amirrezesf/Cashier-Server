import type { DatabaseSync } from 'node:sqlite';
import { getDb, withTransaction } from '../db/index.ts';
import { categoriesRepo } from '../repositories/categories.repo.ts';
import { bulkPriceRepo } from '../repositories/bulkPrice.repo.ts';
import { logAudit } from './audit.service.ts';
import { serverEventSyncService } from './eventSync.service.ts';
import { AppError } from '../utils/errors.ts';
import {
  computeBulkPriceValue,
  type BulkPriceApplyResult,
  type BulkPriceDirection,
  type BulkPriceLastResponse,
  type BulkPriceMode,
  type BulkPricePreviewItem,
  type BulkPricePreviewResult,
  type BulkPriceRounding,
  type BulkPriceSkippedItem,
  type BulkPriceTarget,
  type BulkPriceUndoResult,
} from '../../shared/bulkPrice.ts';
import type { AuthUser } from '../../shared/types.ts';

export interface BulkPriceInput {
  mode: BulkPriceMode;
  direction: BulkPriceDirection;
  value: number;
  rounding: BulkPriceRounding;
  targets: BulkPriceTarget[];
  categoryId?: number | null;
  brand?: string;
  productIds?: number[];
}

function buildPreviewWithDb(input: BulkPriceInput, db: DatabaseSync): BulkPricePreviewResult {
  const categoryIds = input.categoryId
    ? categoriesRepo.getDescendantIds(input.categoryId, db)
    : undefined;
  const rows = bulkPriceRepo.findTargetProducts(
    {
      categoryIds,
      brand: input.brand,
      productIds: input.productIds && input.productIds.length > 0 ? input.productIds : undefined,
    },
    db
  );

  const targetSet = new Set<BulkPriceTarget>(input.targets);
  const rule = {
    mode: input.mode,
    direction: input.direction,
    value: input.value,
    rounding: input.rounding,
  };

  let changedCount = 0;
  let warningCount = 0;

  const items: BulkPricePreviewItem[] = rows.map((row) => {
    const newRetail = targetSet.has('retail')
      ? computeBulkPriceValue(row.retail_price_rial, rule)
      : row.retail_price_rial;
    const newColleague = targetSet.has('colleague')
      ? computeBulkPriceValue(row.colleague_price_rial, rule)
      : row.colleague_price_rial;
    const newInstaller = targetSet.has('installer')
      ? computeBulkPriceValue(row.installer_price_rial, rule)
      : row.installer_price_rial;

    const changed =
      newRetail !== row.retail_price_rial ||
      newColleague !== row.colleague_price_rial ||
      newInstaller !== row.installer_price_rial;

    const avgCost = Math.max(0, row.avg_cost_rial || 0);
    const retailBelowCost = targetSet.has('retail') && avgCost > 0 && newRetail < avgCost;
    const colleagueBelowCost = targetSet.has('colleague') && avgCost > 0 && newColleague < avgCost;
    const installerBelowCost = targetSet.has('installer') && avgCost > 0 && newInstaller < avgCost;
    const hasWarning = retailBelowCost || colleagueBelowCost || installerBelowCost;

    if (changed) changedCount++;
    if (hasWarning) warningCount++;

    return {
      productId: row.id,
      sku: row.sku,
      name: row.name,
      brand: row.brand,
      categoryName: row.category_name,
      avgCostRial: avgCost,
      oldRetailPriceRial: row.retail_price_rial,
      newRetailPriceRial: newRetail,
      oldColleaguePriceRial: row.colleague_price_rial,
      newColleaguePriceRial: newColleague,
      oldInstallerPriceRial: row.installer_price_rial,
      newInstallerPriceRial: newInstaller,
      retailBelowCost,
      colleagueBelowCost,
      installerBelowCost,
      changed,
      hasWarning,
    };
  });

  return {
    items,
    totalCount: items.length,
    changedCount,
    warningCount,
    targets: input.targets,
  };
}

export const bulkPriceService = {
  listBrands(): string[] {
    return bulkPriceRepo.listBrands();
  },

  getLast(): BulkPriceLastResponse {
    return { lastActiveBatch: bulkPriceRepo.getLastActiveBatch() };
  },

  preview(input: BulkPriceInput): BulkPricePreviewResult {
    return buildPreviewWithDb(input, getDb());
  },

  apply(input: BulkPriceInput, actor: AuthUser, ipAddress: string): BulkPriceApplyResult {
    return withTransaction((db) => {
      const preview = buildPreviewWithDb(input, db);
      const changedItems = preview.items.filter((i) => i.changed);

      if (changedItems.length === 0) {
        throw new AppError('هیچ کالایی برای تغییر قیمت یافت نشد یا قیمت‌های جدید تغییری ندارند.', 400);
      }

      const nowIso = new Date().toISOString();
      const warningCount = changedItems.filter((i) => i.hasWarning).length;
      const filters = {
        categoryId: input.categoryId ?? null,
        brand: input.brand || '',
        productIds: input.productIds && input.productIds.length > 0 ? input.productIds : undefined,
      };

      const batch = bulkPriceRepo.createBatch(
        {
          mode: input.mode,
          direction: input.direction,
          value: input.value,
          rounding: input.rounding,
          targets: input.targets,
          filters,
          items: changedItems,
          warningCount,
          createdBy: actor.id,
          createdByName: actor.fullName,
          createdAt: nowIso,
        },
        db
      );

      logAudit(
        {
          actor,
          action: 'bulk_price_update',
          entityType: 'bulk_price_batch',
          entityId: batch.id,
          before: changedItems.map((i) => ({
            productId: i.productId,
            sku: i.sku,
            retailPriceRial: i.oldRetailPriceRial,
            colleaguePriceRial: i.oldColleaguePriceRial,
            installerPriceRial: i.oldInstallerPriceRial,
          })),
          after: {
            batchId: batch.id,
            mode: input.mode,
            direction: input.direction,
            value: input.value,
            rounding: input.rounding,
            targets: input.targets,
            filters,
            affectedCount: changedItems.length,
            warningCount,
            items: changedItems.map((i) => ({
              productId: i.productId,
              sku: i.sku,
              retailPriceRial: i.newRetailPriceRial,
              colleaguePriceRial: i.newColleaguePriceRial,
              installerPriceRial: i.newInstallerPriceRial,
              belowCost: i.hasWarning,
            })),
          },
          ipAddress,
        },
        db
      );

      for (const item of changedItems) {
        serverEventSyncService.emitProductFromActiveStore(db, item.productId);
      }

      return {
        batch,
        affectedCount: changedItems.length,
        warningCount,
      };
    });
  },

  undoLast(
    requestedBatchId: number | undefined,
    actor: AuthUser,
    ipAddress: string
  ): BulkPriceUndoResult {
    return withTransaction((db) => {
      const last = bulkPriceRepo.getLastActiveBatch(db);
      if (!last) {
        throw new AppError('هیچ تغییر گروهی قیمتی برای بازگردانی وجود ندارد.', 404);
      }
      if (requestedBatchId !== undefined && requestedBatchId !== last.id) {
        throw new AppError(
          'فقط آخرین تغییر گروهی قیمت قابل بازگردانی است. پنجره را تازه‌سازی کنید.',
          409,
          'STALE_BATCH'
        );
      }

      const items = bulkPriceRepo.getBatchItems(last.id, db);
      const nowIso = new Date().toISOString();
      const restored: Array<{ productId: number; sku: string; name: string }> = [];
      const skipped: BulkPriceSkippedItem[] = [];

      for (const item of items) {
        const current = bulkPriceRepo.getCurrentProductPrices(item.product_id, db);
        if (!current) {
          skipped.push({
            productId: item.product_id,
            sku: item.sku,
            name: item.product_name,
            reason: 'کالا دیگر در سیستم وجود ندارد',
            expectedRetailPriceRial: item.new_retail_price_rial,
            expectedColleaguePriceRial: item.new_colleague_price_rial,
            expectedInstallerPriceRial: item.new_installer_price_rial,
          });
          continue;
        }

        const matchesBatchOutput =
          current.retail_price_rial === item.new_retail_price_rial &&
          current.colleague_price_rial === item.new_colleague_price_rial &&
          current.installer_price_rial === item.new_installer_price_rial;

        if (!matchesBatchOutput) {
          skipped.push({
            productId: current.id,
            sku: current.sku,
            name: current.name,
            reason: 'قیمت این کالا پس از تغییر گروهی ویرایش شده است',
            expectedRetailPriceRial: item.new_retail_price_rial,
            expectedColleaguePriceRial: item.new_colleague_price_rial,
            expectedInstallerPriceRial: item.new_installer_price_rial,
            currentRetailPriceRial: current.retail_price_rial,
            currentColleaguePriceRial: current.colleague_price_rial,
            currentInstallerPriceRial: current.installer_price_rial,
          });
          continue;
        }

        bulkPriceRepo.restoreProductPrices(
          current.id,
          {
            retail: item.old_retail_price_rial,
            colleague: item.old_colleague_price_rial,
            installer: item.old_installer_price_rial,
          },
          nowIso,
          db
        );
        restored.push({ productId: current.id, sku: current.sku, name: current.name });
        serverEventSyncService.emitProductFromActiveStore(db, current.id);
      }

      const undoneBatch = bulkPriceRepo.markBatchUndone(
        {
          batchId: last.id,
          undoneAt: nowIso,
          undoneBy: actor.id,
          undoneByName: actor.fullName,
          restoredCount: restored.length,
          skipped,
        },
        db
      );

      logAudit(
        {
          actor,
          action: 'bulk_price_undo',
          entityType: 'bulk_price_batch',
          entityId: last.id,
          before: { batchId: last.id, affectedCount: last.affectedCount },
          after: {
            batchId: last.id,
            restoredCount: restored.length,
            skippedCount: skipped.length,
            restored,
            skipped,
          },
          ipAddress,
        },
        db
      );

      return {
        batch: undoneBatch,
        restoredCount: restored.length,
        skippedCount: skipped.length,
        restored,
        skipped,
      };
    });
  },
};

import crypto from 'node:crypto';
import { withTransaction } from '../db/index.ts';
import { inventoryRepo } from '../repositories/inventory.repo.ts';
import { productsRepo } from '../repositories/products.repo.ts';
import { warehousesRepo } from '../repositories/warehouses.repo.ts';
import { settingsRepo } from '../repositories/settings.repo.ts';
import { serialsRepo } from '../repositories/serials.repo.ts';
import { AppError } from '../utils/errors.ts';
import { logAudit } from './audit.service.ts';
import { accountingService } from './accounting.service.ts';
import {
  assertStockAllowed,
  calculateWeightedAverageCost,
  signedMovementQuantity,
} from './stockMath.ts';
import type { ListQuery } from '../utils/query.ts';
import type { AuthUser, MovementType, PaginatedResult, StockMovement } from '../../shared/types.ts';

export const inventoryService = {
  listMovements(
    query: ListQuery,
    filters: {
      productId?: number;
      warehouseId?: number;
      movementType?: MovementType;
      fromDate?: string;
      toDate?: string;
    },
    includeCost: boolean
  ): PaginatedResult<StockMovement> {
    return inventoryRepo.list(query, filters, includeCost);
  },

  recordMovement(
    input: {
      movementType:
        | 'opening'
        | 'receipt'
        | 'issue'
        | 'transfer'
        | 'adjustment'
        | 'waste'
        | 'consignment_out'
        | 'consignment_in';
      productId: number;
      warehouseId: number;
      targetWarehouseId?: number | null;
      quantity: number;
      unitCostRial?: number | null;
      movementDate: string;
      note: string;
      serialNumbers?: string[];
    },
    actor: AuthUser,
    ipAddress: string,
    includeCost: boolean
  ): StockMovement[] {
    return withTransaction((db) => {
      const product = productsRepo.findById(input.productId, true, db);
      if (!product) throw new AppError('کالا یافت نشد.', 404);
      const sourceWh = warehousesRepo.findById(input.warehouseId, false, db);
      if (!sourceWh) throw new AppError('انبار مبدأ یافت نشد.', 404);

      const settings = settingsRepo.getAll(db);
      const batchId = `MV-${crypto.randomUUID().slice(0, 8)}`;
      const createdIds: number[] = [];

      if (input.movementType === 'transfer') {
        if (!input.targetWarehouseId) {
          throw new AppError('انبار مقصد را برای انتقال انتخاب کنید.', 400);
        }
        if (input.targetWarehouseId === input.warehouseId) {
          throw new AppError('انبار مبدأ و مقصد نمی‌توانند یکسان باشند.', 400);
        }
        const targetWh = warehousesRepo.findById(input.targetWarehouseId, false, db);
        if (!targetWh) throw new AppError('انبار مقصد یافت نشد.', 404);

        const outQty = signedMovementQuantity('transfer_out', input.quantity);
        const currentWhStock = inventoryRepo.getProductStockInWarehouse(product.id, sourceWh.id, db);
        assertStockAllowed(currentWhStock, outQty, settings.allowNegativeStock);

        const outId = inventoryRepo.insertMovement(
          {
            productId: product.id,
            warehouseId: sourceWh.id,
            movementType: 'transfer_out',
            quantity: outQty,
            unitCostRial: product.avgCostRial ?? 0,
            referenceType: 'transfer',
            batchId,
            note: input.note || `انتقال به ${targetWh.name}`,
            movementDate: input.movementDate,
            createdBy: actor.id,
          },
          db
        );
        const inId = inventoryRepo.insertMovement(
          {
            productId: product.id,
            warehouseId: targetWh.id,
            movementType: 'transfer_in',
            quantity: Math.abs(outQty),
            unitCostRial: product.avgCostRial ?? 0,
            referenceType: 'transfer',
            batchId,
            note: input.note || `انتقال از ${sourceWh.name}`,
            movementDate: input.movementDate,
            createdBy: actor.id,
          },
          db
        );
        createdIds.push(outId, inId);

        if (input.serialNumbers && input.serialNumbers.length > 0) {
          for (const sn of input.serialNumbers) {
            const serial = serialsRepo.findBySerialNumber(sn, db);
            if (serial) {
              serialsRepo.update(serial.id, { warehouseId: targetWh.id, status: 'in_stock' }, db);
            }
          }
        }
      } else {
        const delta = signedMovementQuantity(input.movementType, input.quantity);
        const currentWhStock = inventoryRepo.getProductStockInWarehouse(product.id, sourceWh.id, db);
        assertStockAllowed(currentWhStock, delta, settings.allowNegativeStock);

        const unitCost =
          includeCost && typeof input.unitCostRial === 'number' && input.unitCostRial >= 0
            ? input.unitCostRial
            : null;

        // Update weighted-average cost and last cost BEFORE appending stock movement
        if ((input.movementType === 'opening' || input.movementType === 'receipt') && delta > 0 && unitCost !== null) {
          const totalStock = inventoryRepo.getProductTotalStock(product.id, db);
          const { nextAvgCostRial, nextLastCostRial } = calculateWeightedAverageCost({
            currentQty: totalStock,
            currentAvgCostRial: product.avgCostRial ?? 0,
            incomingQty: delta,
            incomingUnitCostRial: unitCost,
          });
          productsRepo.updateCosts(product.id, nextLastCostRial, nextAvgCostRial, db);
        }

        const id = inventoryRepo.insertMovement(
          {
            productId: product.id,
            warehouseId: sourceWh.id,
            movementType: input.movementType,
            quantity: delta,
            unitCostRial: unitCost,
            referenceType: 'manual',
            batchId,
            note: input.note,
            movementDate: input.movementDate,
            createdBy: actor.id,
          },
          db
        );
        createdIds.push(id);
        accountingService.postStockMovementVoucher(id, actor.id, db);

        if (input.serialNumbers && input.serialNumbers.length > 0) {
          for (const sn of input.serialNumbers) {
            const trimmed = sn.trim();
            if (!trimmed) continue;
            const existing = serialsRepo.findBySerialNumber(trimmed, db);
            if (existing && existing.productId !== product.id) {
              throw new AppError(`شماره سریال «${trimmed}» متعلق به کالای دیگری است.`, 400);
            }
            if (delta > 0) {
              if (existing) {
                serialsRepo.update(existing.id, { warehouseId: sourceWh.id, status: 'in_stock' }, db);
              } else {
                serialsRepo.create(
                  {
                    productId: product.id,
                    warehouseId: sourceWh.id,
                    serialNumber: trimmed,
                    status: 'in_stock',
                    warrantyMonths: product.warrantyMonths,
                    note: input.note || 'ثبت هم‌زمان با رسید انبار',
                  },
                  db
                );
              }
            } else if (existing && input.movementType === 'issue') {
              if (existing.warehouseId !== sourceWh.id) {
                throw new AppError(`شماره سریال «${trimmed}» در انبار انتخاب‌شده موجود نیست.`, 400);
              }
              if (existing.status !== 'in_stock') {
                throw new AppError(`شماره سریال «${trimmed}» در حال حاضر موجود نیست.`, 400);
              }
              serialsRepo.update(existing.id, { status: 'sold' }, db);
            }
          }
        }
      }

      const movements = createdIds
        .map((id) => inventoryRepo.findById(id, true, db)!)
        .filter(Boolean);

      logAudit(
        {
          actor,
          action: 'create',
          entityType: 'stock_movement',
          entityId: batchId,
          after: movements,
          ipAddress,
        },
        db
      );

      return includeCost
        ? movements
        : movements.map((m) => {
            const copy = { ...m };
            delete copy.unitCostRial;
            return copy;
          });
    });
  },
};

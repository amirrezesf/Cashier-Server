import { getDb } from '../db/index.ts';
import { warehousesRepo } from '../repositories/warehouses.repo.ts';
import { AppError } from '../utils/errors.ts';
import { logAudit } from './audit.service.ts';
import { serverEventSyncService } from './eventSync.service.ts';
import type { AuthUser, Warehouse, WarehouseType } from '../../shared/types.ts';

export const warehousesService = {
  list(includeCost: boolean, activeOnly = false): Warehouse[] {
    return warehousesRepo.list(includeCost, activeOnly);
  },

  getById(id: number, includeCost: boolean): Warehouse {
    const w = warehousesRepo.findById(id, includeCost);
    if (!w) throw new AppError('انبار مورد نظر یافت نشد.', 404);
    return w;
  },

  getStockBreakdown(id: number) {
    const w = warehousesRepo.findById(id, false);
    if (!w) throw new AppError('انبار مورد نظر یافت نشد.', 404);
    return { warehouse: w, items: warehousesRepo.getStockBreakdown(id) };
  },

  create(
    input: { name: string; code: string; type: WarehouseType; address: string; isActive: boolean },
    actor: AuthUser,
    ipAddress: string
  ): Warehouse {
    const created = warehousesRepo.create(input);
    logAudit({ actor, action: 'create', entityType: 'warehouse', entityId: created.id, after: created, ipAddress });
    serverEventSyncService.emitWarehouseFromActiveStore(getDb(), created.id);
    return created;
  },

  update(
    id: number,
    input: { name: string; code: string; type: WarehouseType; address: string; isActive: boolean },
    actor: AuthUser,
    ipAddress: string
  ): Warehouse {
    const before = warehousesRepo.findById(id, true);
    if (!before) throw new AppError('انبار مورد نظر یافت نشد.', 404);
    const updated = warehousesRepo.update(id, input);
    if (!updated) throw new AppError('انبار مورد نظر یافت نشد.', 404);
    logAudit({
      actor,
      action: 'update',
      entityType: 'warehouse',
      entityId: id,
      before,
      after: updated,
      ipAddress,
    });
    serverEventSyncService.emitWarehouseFromActiveStore(getDb(), updated.id);
    return updated;
  },
};

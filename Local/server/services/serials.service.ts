import { serialsRepo } from '../repositories/serials.repo.ts';
import { productsRepo } from '../repositories/products.repo.ts';
import { warehousesRepo } from '../repositories/warehouses.repo.ts';
import { AppError } from '../utils/errors.ts';
import { logAudit } from './audit.service.ts';
import { getDb, withTransaction } from '../db/index.ts';
import { getProductsMissingSerials } from './features.service.ts';
import type { ListQuery } from '../utils/query.ts';
import type { MissingSerialProduct } from '../../shared/features.ts';
import type { AuthUser, PaginatedResult, ProductSerial, SerialStatus } from '../../shared/types.ts';

function computeWarrantyExpiry(months: number): string | null {
  if (!months || months <= 0) return null;
  const d = new Date();
  d.setMonth(d.getMonth() + months);
  return d.toISOString().slice(0, 10);
}

export const serialsService = {
  list(
    query: ListQuery,
    filters: { productId?: number; warehouseId?: number; status?: SerialStatus }
  ): PaginatedResult<ProductSerial> {
    return serialsRepo.list(query, filters);
  },

  listMissing(includeUntracked = false): MissingSerialProduct[] {
    return getProductsMissingSerials(getDb(), includeUntracked);
  },

  createBulk(
    input: {
      productId: number;
      warehouseId?: number | null;
      serialNumbers: string[];
      enableTracking?: boolean;
    },
    actor: AuthUser,
    ipAddress: string
  ): ProductSerial[] {
    const unique = Array.from(new Set(input.serialNumbers.map((s) => s.trim()).filter(Boolean)));
    if (unique.length === 0) {
      throw new AppError('حداقل یک شماره سریال معتبر وارد کنید.', 400);
    }

    return withTransaction((db) => {
      const product = productsRepo.findById(input.productId, false, db);
      if (!product) throw new AppError('کالا یافت نشد.', 404);
      if (input.warehouseId && !warehousesRepo.findById(input.warehouseId, false, db)) {
        throw new AppError('انبار یافت نشد.', 404);
      }

      if (input.enableTracking && !product.tracksSerial) {
        db.prepare('UPDATE products SET tracks_serial = 1, updated_at = ? WHERE id = ?').run(
          new Date().toISOString(),
          input.productId
        );
      }

      const created: ProductSerial[] = [];
      for (const sn of unique) {
        const existing = serialsRepo.findBySerialNumber(sn, db);
        if (existing) {
          throw new AppError(`شماره سریال «${sn}» قبلاً ثبت شده است.`, 409, 'DUPLICATE_SERIAL');
        }
        created.push(
          serialsRepo.create(
            {
              productId: input.productId,
              warehouseId: input.warehouseId ?? null,
              serialNumber: sn,
              status: 'in_stock',
              warrantyMonths: product.warrantyMonths,
              warrantyExpiresAt: null,
              note: 'ثبت شماره سریال موجودی انبار',
            },
            db
          )
        );
      }

      logAudit(
        {
          actor,
          action: 'create',
          entityType: 'serial_bulk',
          entityId: input.productId,
          after: { productId: input.productId, count: created.length, serialNumbers: unique },
          ipAddress,
        },
        db
      );
      return created;
    });
  },

  create(
    input: {
      productId: number;
      warehouseId?: number | null;
      serialNumber: string;
      status: SerialStatus;
      warrantyMonths?: number;
      note: string;
    },
    actor: AuthUser,
    ipAddress: string
  ): ProductSerial {
    const product = productsRepo.findById(input.productId, false);
    if (!product) throw new AppError('کالا یافت نشد.', 404);
    if (input.warehouseId && !warehousesRepo.findById(input.warehouseId, false)) {
      throw new AppError('انبار یافت نشد.', 404);
    }
    const warrantyMonths = input.warrantyMonths ?? product.warrantyMonths;
    const warrantyExpiresAt = input.status === 'sold' ? computeWarrantyExpiry(warrantyMonths) : null;
    const created = serialsRepo.create({
      productId: input.productId,
      warehouseId: input.warehouseId ?? null,
      serialNumber: input.serialNumber,
      status: input.status,
      warrantyMonths,
      warrantyExpiresAt,
      note: input.note,
    });
    logAudit({ actor, action: 'create', entityType: 'serial', entityId: created.id, after: created, ipAddress });
    return created;
  },

  update(
    id: number,
    input: { warehouseId?: number | null; status?: SerialStatus; note?: string },
    actor: AuthUser,
    ipAddress: string
  ): ProductSerial {
    const before = serialsRepo.findById(id);
    if (!before) throw new AppError('شماره سریال یافت نشد.', 404);
    if (input.warehouseId && !warehousesRepo.findById(input.warehouseId, false)) {
      throw new AppError('انبار یافت نشد.', 404);
    }
    const warrantyExpiresAt =
      input.status === 'sold' && !before.warrantyExpiresAt
        ? computeWarrantyExpiry(before.warrantyMonths)
        : undefined;

    const updated = serialsRepo.update(id, {
      warehouseId: input.warehouseId,
      status: input.status,
      warrantyExpiresAt,
      note: input.note,
    });
    if (!updated) throw new AppError('شماره سریال یافت نشد.', 404);
    logAudit({
      actor,
      action: 'update',
      entityType: 'serial',
      entityId: id,
      before,
      after: updated,
      ipAddress,
    });
    return updated;
  },
};

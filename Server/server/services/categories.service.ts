import { getDb } from '../db/index.ts';
import { categoriesRepo } from '../repositories/categories.repo.ts';
import { AppError } from '../utils/errors.ts';
import { logAudit } from './audit.service.ts';
import { serverEventSyncService } from './eventSync.service.ts';
import type { AuthUser, Category } from '../../shared/types.ts';

export const categoriesService = {
  list(): Category[] {
    return categoriesRepo.list();
  },

  create(
    input: { name: string; parentId?: number | null; sortOrder: number },
    actor: AuthUser,
    ipAddress: string
  ): Category {
    const parentId = input.parentId ?? null;
    if (parentId !== null && !categoriesRepo.findById(parentId)) {
      throw new AppError('دسته‌بندی والد یافت نشد.', 404);
    }
    const created = categoriesRepo.create({ name: input.name, parentId, sortOrder: input.sortOrder });
    logAudit({ actor, action: 'create', entityType: 'category', entityId: created.id, after: created, ipAddress });
    serverEventSyncService.emitCategoryFromActiveStore(getDb(), created.id);
    return created;
  },

  update(
    id: number,
    input: { name: string; parentId?: number | null; sortOrder: number },
    actor: AuthUser,
    ipAddress: string
  ): Category {
    const before = categoriesRepo.findById(id);
    if (!before) throw new AppError('دسته‌بندی یافت نشد.', 404);
    const parentId = input.parentId ?? null;
    if (parentId === id) {
      throw new AppError('یک دسته‌بندی نمی‌تواند والد خودش باشد.', 400);
    }
    if (parentId !== null) {
      const descendants = categoriesRepo.getDescendantIds(id);
      if (descendants.includes(parentId)) {
        throw new AppError('انتخاب زیرمجموعه به عنوان والد مجاز نیست.', 400);
      }
      if (!categoriesRepo.findById(parentId)) {
        throw new AppError('دسته‌بندی والد یافت نشد.', 404);
      }
    }
    const updated = categoriesRepo.update(id, { name: input.name, parentId, sortOrder: input.sortOrder });
    if (!updated) throw new AppError('دسته‌بندی یافت نشد.', 404);
    logAudit({
      actor,
      action: 'update',
      entityType: 'category',
      entityId: id,
      before,
      after: updated,
      ipAddress,
    });
    serverEventSyncService.emitCategoryFromActiveStore(getDb(), updated.id);
    return updated;
  },

  delete(id: number, actor: AuthUser, ipAddress: string): void {
    const before = categoriesRepo.findById(id);
    if (!before) throw new AppError('دسته‌بندی یافت نشد.', 404);
    if (categoriesRepo.countChildren(id) > 0) {
      throw new AppError('ابتدا زیرمجموعه‌های این دسته‌بندی را حذف یا جابجا کنید.', 400);
    }
    if (categoriesRepo.countProducts(id) > 0) {
      throw new AppError('کالاهایی در این دسته‌بندی ثبت شده‌اند. ابتدا دسته کالاها را تغییر دهید.', 400);
    }
    categoriesRepo.delete(id);
    logAudit({ actor, action: 'delete', entityType: 'category', entityId: id, before, ipAddress });
  },
};

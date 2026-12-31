import { deliveriesRepo } from '../repositories/deliveries.repo.ts';
import { partiesRepo } from '../repositories/parties.repo.ts';
import { AppError } from '../utils/errors.ts';
import { logAudit } from './audit.service.ts';
import { todayIsoDate } from '../../shared/jalali.ts';
import type { ListQuery } from '../utils/query.ts';
import type { AuthUser, Delivery, DeliveryStatus, PaginatedResult } from '../../shared/types.ts';

export const deliveriesService = {
  list(
    query: ListQuery,
    filters: { status?: DeliveryStatus; needsInstallation?: boolean }
  ): PaginatedResult<Delivery> {
    return deliveriesRepo.list(query, filters);
  },

  update(
    id: number,
    patch: {
      technicianId?: number | null;
      technicianName?: string;
      address?: string;
      phone?: string;
      scheduledDate?: string | null;
      completedDate?: string | null;
      status?: DeliveryStatus;
      needsInstallation?: boolean;
      note?: string;
    },
    actor: AuthUser,
    ipAddress: string
  ): Delivery {
    const before = deliveriesRepo.findById(id);
    if (!before) throw new AppError('رکورد ارسال/نصب یافت نشد.', 404);

    let technicianName = patch.technicianName;
    if (patch.technicianId && !technicianName) {
      const tech = partiesRepo.findById(patch.technicianId);
      if (tech) technicianName = tech.fullName;
    }

    let completedDate = patch.completedDate;
    if ((patch.status === 'delivered' || patch.status === 'installed') && !completedDate && !before.completedDate) {
      completedDate = todayIsoDate();
    }

    const updated = deliveriesRepo.update(id, {
      ...patch,
      ...(technicianName !== undefined ? { technicianName } : {}),
      ...(completedDate !== undefined ? { completedDate } : {}),
    });

    logAudit({
      actor,
      action: 'update',
      entityType: 'delivery',
      entityId: String(id),
      before,
      after: updated,
      ipAddress,
    });
    return updated;
  },
};

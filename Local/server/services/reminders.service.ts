import { checksRepo } from '../repositories/checks.repo.ts';
import { installmentsRepo } from '../repositories/installments.repo.ts';
import { getEnabledFeatures } from './features.service.ts';
import { addDaysIso } from './treasuryMath.ts';
import { todayIsoDate } from '../../shared/jalali.ts';
import type { DueReminderSummary } from '../../shared/types.ts';

export const remindersService = {
  getSummary(daysWindow = 7): DueReminderSummary {
    const safeDays = Math.max(0, Math.min(90, Math.round(daysWindow)));
    const today = todayIsoDate();
    const maxDate = addDaysIso(today, safeDays);
    const features = getEnabledFeatures();

    const openChecks = features.checks ? checksRepo.listOpenByDueWindow(maxDate) : [];
    const overdueChecks = openChecks.filter((c) => c.dueDate < today || c.status === 'bounced');
    const dueSoonChecks = openChecks.filter((c) => c.dueDate >= today && c.status !== 'bounced');

    const openInst = features.installments ? installmentsRepo.listOpenByDueWindow(maxDate, today) : [];
    const overdueInstallments = openInst.filter((i) => i.dueDate < today);
    const dueSoonInstallments = openInst.filter((i) => i.dueDate >= today);

    const overdueCount = overdueChecks.length + overdueInstallments.length;
    const dueSoonCount = dueSoonChecks.length + dueSoonInstallments.length;

    return {
      today,
      daysWindow: safeDays,
      overdueChecks,
      dueSoonChecks,
      overdueInstallments,
      dueSoonInstallments,
      overdueCount,
      dueSoonCount,
      totalBadgeCount: overdueCount + dueSoonCount,
    };
  },
};

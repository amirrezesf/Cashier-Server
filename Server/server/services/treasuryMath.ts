import { AppError } from '../utils/errors.ts';
import type { CheckDirection, CheckStatus, SurchargeType } from '../../shared/types.ts';

export const RECEIVABLE_CHECK_TRANSITIONS: Record<string, CheckStatus[]> = {
  received: ['deposited', 'cashed', 'bounced', 'endorsed', 'returned'],
  deposited: ['cashed', 'bounced', 'returned'],
  bounced: ['deposited', 'cashed', 'returned'],
  cashed: [],
  endorsed: [],
  returned: [],
};

export const PAYABLE_CHECK_TRANSITIONS: Record<string, CheckStatus[]> = {
  issued: ['cleared', 'bounced', 'cancelled'],
  bounced: ['cleared', 'cancelled'],
  cleared: [],
  cancelled: [],
};

export function assertValidCheckTransition(
  direction: CheckDirection,
  fromStatus: CheckStatus,
  toStatus: CheckStatus
): void {
  if (fromStatus === toStatus) {
    throw new AppError('وضعیت جدید با وضعیت فعلی چک یکسان است.', 400);
  }
  const map = direction === 'receivable' ? RECEIVABLE_CHECK_TRANSITIONS : PAYABLE_CHECK_TRANSITIONS;
  const allowed = map[fromStatus] || [];
  if (!allowed.includes(toStatus)) {
    throw new AppError('تغییر وضعیت درخواستی برای این چک مجاز نیست.', 400, 'INVALID_CHECK_TRANSITION');
  }
}

export function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) {
    throw new AppError('تاریخ مبنا نامعتبر است.', 400);
  }
  d.setUTCDate(d.getUTCDate() + Math.round(days));
  return d.toISOString().slice(0, 10);
}

export interface GeneratedInstallmentRow {
  sequenceNo: number;
  dueDate: string;
  principalPartRial: number;
  surchargePartRial: number;
  amountRial: number;
}

export interface InstallmentScheduleResult {
  principalRial: number;
  downPaymentRial: number;
  baseFinancedRial: number;
  surchargeType: SurchargeType;
  surchargeValue: number;
  surchargeRial: number;
  financedTotalRial: number;
  schedule: GeneratedInstallmentRow[];
}

/**
 * Generates an exact installment schedule where:
 * - sum(principalPartRial) === baseFinancedRial
 * - sum(surchargePartRial) === surchargeRial
 * - sum(amountRial) === financedTotalRial
 */
export function generateInstallmentSchedule(params: {
  principalRial: number;
  downPaymentRial: number;
  installmentCount: number;
  intervalDays: number;
  surchargeType: SurchargeType;
  surchargeValue: number;
  startDate: string;
}): InstallmentScheduleResult {
  const principalRial = Math.max(0, Math.round(params.principalRial));
  const downPaymentRial = Math.max(0, Math.round(params.downPaymentRial));
  const count = Math.round(params.installmentCount);
  const intervalDays = Math.max(1, Math.round(params.intervalDays));

  if (principalRial <= 0) {
    throw new AppError('مبلغ اصل تسهیلات باید بزرگ‌تر از صفر باشد.', 400);
  }
  if (downPaymentRial >= principalRial) {
    throw new AppError('پیش‌پرداخت باید کمتر از مبلغ کل باشد.', 400);
  }
  if (!Number.isInteger(count) || count < 1 || count > 120) {
    throw new AppError('تعداد اقساط باید بین ۱ تا ۱۲۰ باشد.', 400);
  }

  const baseFinancedRial = principalRial - downPaymentRial;
  const sVal = Number.isFinite(params.surchargeValue) ? Math.max(0, params.surchargeValue) : 0;
  let surchargeRial = 0;

  if (params.surchargeType === 'percent') {
    surchargeRial = Math.round((baseFinancedRial * sVal) / 100);
  } else if (params.surchargeType === 'monthly_percent') {
    const months = (count * intervalDays) / 30;
    surchargeRial = Math.round((baseFinancedRial * sVal * months) / 100);
  } else if (params.surchargeType === 'amount') {
    surchargeRial = Math.round(sVal);
  }

  const financedTotalRial = baseFinancedRial + surchargeRial;

  const basePrincipal = Math.floor(baseFinancedRial / count);
  const principalRem = baseFinancedRial - basePrincipal * count;

  const baseSurcharge = Math.floor(surchargeRial / count);
  const surchargeRem = surchargeRial - baseSurcharge * count;

  const schedule: GeneratedInstallmentRow[] = [];
  for (let i = 0; i < count; i++) {
    const pPart = basePrincipal + (i === count - 1 ? principalRem : 0);
    const sPart = baseSurcharge + (i === count - 1 ? surchargeRem : 0);
    schedule.push({
      sequenceNo: i + 1,
      dueDate: addDaysIso(params.startDate, intervalDays * i),
      principalPartRial: pPart,
      surchargePartRial: sPart,
      amountRial: pPart + sPart,
    });
  }

  return {
    principalRial,
    downPaymentRial,
    baseFinancedRial,
    surchargeType: params.surchargeType,
    surchargeValue: sVal,
    surchargeRial,
    financedTotalRial,
    schedule,
  };
}

export interface InstallmentPayTarget {
  id: number;
  amountRial: number;
  paidRial: number;
}

export interface InstallmentAllocation {
  installmentId: number;
  appliedRial: number;
  newPaidRial: number;
  newStatus: 'pending' | 'partial' | 'paid';
}

/**
 * Allocates a payment amount across unpaid installments (starting with target installment if provided,
 * cascading excess to subsequent open installments for early/bulk payoff).
 */
export function allocateInstallmentPayment(
  installments: InstallmentPayTarget[],
  amountRial: number,
  targetInstallmentId?: number | null
): { allocations: InstallmentAllocation[]; leftoverRial: number } {
  const safeAmt = Math.round(amountRial);
  if (!Number.isFinite(safeAmt) || safeAmt <= 0) {
    throw new AppError('مبلغ پرداختی باید بزرگ‌تر از صفر باشد.', 400);
  }

  const ordered = targetInstallmentId
    ? [
        ...installments.filter((i) => i.id === targetInstallmentId),
        ...installments.filter((i) => i.id !== targetInstallmentId),
      ]
    : [...installments];

  let remaining = safeAmt;
  const allocations: InstallmentAllocation[] = [];

  for (const inst of ordered) {
    if (remaining <= 0) break;
    const dueLeft = Math.max(0, inst.amountRial - inst.paidRial);
    if (dueLeft === 0) continue;

    const apply = Math.min(remaining, dueLeft);
    const newPaid = inst.paidRial + apply;
    const newStatus: 'pending' | 'partial' | 'paid' =
      newPaid >= inst.amountRial ? 'paid' : newPaid > 0 ? 'partial' : 'pending';

    allocations.push({
      installmentId: inst.id,
      appliedRial: apply,
      newPaidRial: newPaid,
      newStatus,
    });
    remaining -= apply;
  }

  if (allocations.length === 0) {
    throw new AppError('تمامی اقساط انتخاب‌شده قبلاً تسویه شده‌اند.', 400);
  }

  return { allocations, leftoverRial: remaining };
}

export function calculateCashClosing(params: {
  openingRial: number;
  totalInRial: number;
  totalOutRial: number;
  countedRial: number;
}): { expectedRial: number; differenceRial: number } {
  const expectedRial =
    Math.round(params.openingRial) + Math.round(params.totalInRial) - Math.round(params.totalOutRial);
  const differenceRial = Math.round(params.countedRial) - expectedRial;
  return { expectedRial, differenceRial };
}

export function renderSmsTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
    return vars[key] !== undefined ? vars[key] : match;
  });
}

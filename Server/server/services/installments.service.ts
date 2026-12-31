import { withTransaction } from '../db/index.ts';
import { installmentsRepo } from '../repositories/installments.repo.ts';
import { partiesRepo } from '../repositories/parties.repo.ts';
import { treasuryRepo } from '../repositories/treasury.repo.ts';
import { allocateInstallmentPayment, generateInstallmentSchedule } from './treasuryMath.ts';
import { accountingService } from './accounting.service.ts';
import { logAudit } from './audit.service.ts';
import { AppError } from '../utils/errors.ts';
import { todayIsoDate } from '../../shared/jalali.ts';
import type { ListQuery } from '../utils/query.ts';
import type {
  AuthUser,
  InstallmentItem,
  InstallmentPlan,
  InstallmentPlanStatus,
  PaginatedResult,
  SurchargeType,
} from '../../shared/types.ts';

export const installmentsService = {
  listPlans(
    query: ListQuery,
    filters: { status?: InstallmentPlanStatus; partyId?: number; onlyOverdue?: boolean }
  ): PaginatedResult<InstallmentPlan> {
    return installmentsRepo.listPlans(query, filters, todayIsoDate());
  },

  getPlanById(id: number): InstallmentPlan {
    const plan = installmentsRepo.findPlanById(id, todayIsoDate());
    if (!plan) throw new AppError('قرارداد اقساط یافت نشد.', 404);
    return plan;
  },

  listLate(): InstallmentItem[] {
    return installmentsRepo.listLateInstallments(todayIsoDate());
  },

  createPlan(
    input: {
      partyId: number;
      invoiceId?: number | null;
      principalRial: number;
      downPaymentRial: number;
      downPaymentCashBankId?: number | null;
      installmentCount: number;
      intervalDays: number;
      surchargeType: SurchargeType;
      surchargeValue: number;
      startDate: string;
      note: string;
    },
    actor: AuthUser,
    ipAddress: string
  ): InstallmentPlan {
    return withTransaction((db) => {
      const party = partiesRepo.findById(input.partyId, db);
      if (!party) throw new AppError('مشتری انتخاب‌شده یافت نشد.', 404);

      const calc = generateInstallmentSchedule({
        principalRial: input.principalRial,
        downPaymentRial: input.downPaymentRial,
        installmentCount: input.installmentCount,
        intervalDays: input.intervalDays,
        surchargeType: input.surchargeType,
        surchargeValue: input.surchargeValue,
        startDate: input.startDate,
      });

      const now = new Date().toISOString();
      const seqRow = db
        .prepare('SELECT COALESCE(MAX(id), 0) as max_id FROM installment_plans')
        .get() as unknown as { max_id: number };
      const planNumber = `INS-${String(seqRow.max_id + 1).padStart(4, '0')}`;

      const res = db
        .prepare(
          `INSERT INTO installment_plans (
            plan_number, invoice_id, party_id, principal_rial, down_payment_rial,
            installment_count, interval_days, surcharge_type, surcharge_value, surcharge_rial,
            financed_total_rial, monthly_fee_rate, start_date, status, note, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
        )
        .run(
          planNumber,
          input.invoiceId ?? null,
          input.partyId,
          calc.principalRial,
          calc.downPaymentRial,
          input.installmentCount,
          input.intervalDays,
          calc.surchargeType,
          calc.surchargeValue,
          calc.surchargeRial,
          calc.financedTotalRial,
          calc.surchargeType === 'monthly_percent' ? calc.surchargeValue : 0,
          input.startDate,
          input.note,
          actor.id,
          now
        );

      const planId = Number(res.lastInsertRowid);
      const insertInst = db.prepare(
        `INSERT INTO installments (
          plan_id, sequence_no, due_date, principal_part_rial, surcharge_part_rial,
          amount_rial, paid_rial, status, note
        ) VALUES (?, ?, ?, ?, ?, ?, 0, 'pending', '')`
      );
      for (const row of calc.schedule) {
        insertInst.run(
          planId,
          row.sequenceNo,
          row.dueDate,
          row.principalPartRial,
          row.surchargePartRial,
          row.amountRial
        );
      }

      if (calc.downPaymentRial > 0 && input.downPaymentCashBankId) {
        const cb = treasuryRepo.findAccountById(input.downPaymentCashBankId, db);
        if (!cb) throw new AppError('حساب دریافت پیش‌پرداخت یافت نشد.', 404);
        const downPmId = treasuryRepo.insertTransaction(
          {
            partyId: input.partyId,
            invoiceId: input.invoiceId ?? null,
            cashBankId: input.downPaymentCashBankId,
            installmentPlanId: planId,
            direction: 'in',
            method: 'installment',
            amountRial: calc.downPaymentRial,
            paymentDate: input.startDate,
            referenceNo: planNumber,
            note: `پیش‌پرداخت قرارداد اقساط ${planNumber}`,
            createdBy: actor.id,
          },
          db
        );
        accountingService.postPaymentVoucher(downPmId, actor.id, db);
      }

      const created = installmentsRepo.findPlanById(planId, todayIsoDate(), db)!;
      logAudit(
        { actor, action: 'create', entityType: 'installment_plan', entityId: String(planId), after: created, ipAddress },
        db
      );
      return created;
    });
  },

  recordPayment(
    planId: number,
    input: {
      installmentId?: number | null;
      cashBankId: number;
      method: 'cash' | 'card' | 'transfer';
      amountRial: number;
      paymentDate: string;
      referenceNo: string;
      note: string;
    },
    actor: AuthUser,
    ipAddress: string
  ): { plan: InstallmentPlan; appliedRial: number; leftoverRial: number } {
    return withTransaction((db) => {
      const today = todayIsoDate();
      const plan = installmentsRepo.findPlanById(planId, today, db);
      if (!plan) throw new AppError('قرارداد اقساط یافت نشد.', 404);
      if (plan.status === 'cancelled') {
        throw new AppError('این قرارداد لغو شده و امکان ثبت پرداخت ندارد.', 400);
      }

      const cb = treasuryRepo.findAccountById(input.cashBankId, db);
      if (!cb) throw new AppError('صندوق یا حساب بانکی انتخاب‌شده یافت نشد.', 404);

      const items = plan.installments || [];
      const { allocations, leftoverRial } = allocateInstallmentPayment(
        items.map((i) => ({ id: i.id, amountRial: i.amountRial, paidRial: i.paidRial })),
        input.amountRial,
        input.installmentId
      );

      const updateInst = db.prepare(
        `UPDATE installments SET paid_rial = ?, status = ?, paid_at = ? WHERE id = ?`
      );
      let appliedRial = 0;
      for (const alloc of allocations) {
        appliedRial += alloc.appliedRial;
        updateInst.run(
          alloc.newPaidRial,
          alloc.newStatus,
          alloc.newStatus === 'paid' ? input.paymentDate : null,
          alloc.installmentId
        );
        const pmId = treasuryRepo.insertTransaction(
          {
            partyId: plan.partyId,
            invoiceId: plan.invoiceId,
            cashBankId: input.cashBankId,
            installmentPlanId: plan.id,
            installmentId: alloc.installmentId,
            direction: 'in',
            method: input.method,
            amountRial: alloc.appliedRial,
            paymentDate: input.paymentDate,
            referenceNo: input.referenceNo || plan.planNumber,
            note: input.note || `پرداخت قسط قرارداد ${plan.planNumber}`,
            createdBy: actor.id,
          },
          db
        );
        accountingService.postPaymentVoucher(pmId, actor.id, db);
      }

      // Auto-mark plan settled when every installment is paid
      const remainingRow = db
        .prepare('SELECT COUNT(*) as c FROM installments WHERE plan_id = ? AND paid_rial < amount_rial')
        .get(plan.id) as unknown as { c: number };
      if (remainingRow.c === 0) {
        db.prepare("UPDATE installment_plans SET status = 'settled' WHERE id = ?").run(plan.id);
      }

      const updated = installmentsRepo.findPlanById(plan.id, today, db)!;
      logAudit(
        {
          actor,
          action: 'payment',
          entityType: 'installment_plan',
          entityId: String(plan.id),
          after: { appliedRial, leftoverRial, allocations, method: input.method },
          ipAddress,
        },
        db
      );
      return { plan: updated, appliedRial, leftoverRial };
    });
  },

  cancelPlan(planId: number, actor: AuthUser, ipAddress: string): InstallmentPlan {
    return withTransaction((db) => {
      const today = todayIsoDate();
      const plan = installmentsRepo.findPlanById(planId, today, db);
      if (!plan) throw new AppError('قرارداد اقساط یافت نشد.', 404);
      if (plan.paidTotalRial > 0) {
        throw new AppError('قرارداد دارای پرداخت ثبت‌شده قابل لغو نیست.', 400);
      }
      db.prepare("UPDATE installment_plans SET status = 'cancelled' WHERE id = ?").run(planId);
      const updated = installmentsRepo.findPlanById(planId, today, db)!;
      logAudit(
        { actor, action: 'cancel', entityType: 'installment_plan', entityId: String(planId), after: updated, ipAddress },
        db
      );
      return updated;
    });
  },
};

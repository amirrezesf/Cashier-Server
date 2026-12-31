import { withTransaction } from '../db/index.ts';
import { treasuryRepo } from '../repositories/treasury.repo.ts';
import { partiesRepo } from '../repositories/parties.repo.ts';
import { logAudit } from './audit.service.ts';
import { accountingService } from './accounting.service.ts';
import { calculateCashClosing } from './treasuryMath.ts';
import { AppError } from '../utils/errors.ts';
import type { ListQuery } from '../utils/query.ts';
import type {
  AuthUser,
  CashBankAccount,
  CashBankType,
  DailyCashClosing,
  DailyClosingPreview,
  ExpenseCategory,
  PaginatedResult,
  PaymentDirection,
  PaymentMethod,
  TreasuryTransaction,
} from '../../shared/types.ts';

export const treasuryService = {
  listAccounts(activeOnly = false): CashBankAccount[] {
    return treasuryRepo.listAccounts(activeOnly);
  },

  createAccount(
    input: {
      name: string;
      type: CashBankType;
      bankName: string;
      accountNumber: string;
      cardNumber: string;
      iban: string;
      openingBalanceRial: number;
      isActive: boolean;
      note: string;
    },
    actor: AuthUser,
    ipAddress: string
  ): CashBankAccount {
    return withTransaction((db) => {
      const acc = treasuryRepo.createAccount(input, db);
      logAudit(
        { actor, action: 'create', entityType: 'cash_bank', entityId: String(acc.id), after: acc, ipAddress },
        db
      );
      return acc;
    });
  },

  updateAccount(
    id: number,
    input: {
      name: string;
      type: CashBankType;
      bankName: string;
      accountNumber: string;
      cardNumber: string;
      iban: string;
      openingBalanceRial: number;
      isActive: boolean;
      note: string;
    },
    actor: AuthUser,
    ipAddress: string
  ): CashBankAccount {
    return withTransaction((db) => {
      const before = treasuryRepo.findAccountById(id, db);
      if (!before) throw new AppError('حساب یا صندوق یافت نشد.', 404);
      const after = treasuryRepo.updateAccount(id, input, db);
      logAudit(
        { actor, action: 'update', entityType: 'cash_bank', entityId: String(id), before, after, ipAddress },
        db
      );
      return after;
    });
  },

  listExpenseCategories(activeOnly = false): ExpenseCategory[] {
    return treasuryRepo.listExpenseCategories(activeOnly);
  },

  createExpenseCategory(
    input: { name: string; note: string; isActive: boolean },
    actor: AuthUser,
    ipAddress: string
  ): ExpenseCategory {
    return withTransaction((db) => {
      const cat = treasuryRepo.createExpenseCategory(input, db);
      logAudit(
        { actor, action: 'create', entityType: 'expense_category', entityId: String(cat.id), after: cat, ipAddress },
        db
      );
      return cat;
    });
  },

  updateExpenseCategory(
    id: number,
    input: { name: string; note: string; isActive: boolean },
    actor: AuthUser,
    ipAddress: string
  ): ExpenseCategory {
    return withTransaction((db) => {
      const before = treasuryRepo.findExpenseCategoryById(id, db);
      if (!before) throw new AppError('سرفصل هزینه یافت نشد.', 404);
      const after = treasuryRepo.updateExpenseCategory(id, input, db);
      logAudit(
        { actor, action: 'update', entityType: 'expense_category', entityId: String(id), before, after, ipAddress },
        db
      );
      return after;
    });
  },

  listTransactions(
    query: ListQuery,
    filters: {
      cashBankId?: number;
      direction?: PaymentDirection;
      method?: PaymentMethod;
      fromDate?: string;
      toDate?: string;
    }
  ): PaginatedResult<TreasuryTransaction> {
    return treasuryRepo.listTransactions(query, { ...filters, excludeCheckMemo: true });
  },

  recordPayment(
    input: {
      direction: 'in' | 'out';
      method: 'cash' | 'card' | 'transfer' | 'expense';
      cashBankId: number;
      partyId?: number | null;
      expenseCategoryId?: number | null;
      amountRial: number;
      paymentDate: string;
      referenceNo: string;
      note: string;
    },
    actor: AuthUser,
    ipAddress: string
  ): { id: number } {
    return withTransaction((db) => {
      const cb = treasuryRepo.findAccountById(input.cashBankId, db);
      if (!cb) throw new AppError('صندوق یا حساب بانکی انتخاب‌شده یافت نشد.', 404);
      if (input.partyId) {
        const party = partiesRepo.findById(input.partyId, db);
        if (!party) throw new AppError('طرف حساب انتخاب‌شده یافت نشد.', 404);
      }
      if (input.method === 'expense' && input.direction !== 'out') {
        throw new AppError('هزینه فقط می‌تواند به صورت پرداخت (خروجی) ثبت شود.', 400);
      }
      if (input.expenseCategoryId) {
        const ec = treasuryRepo.findExpenseCategoryById(input.expenseCategoryId, db);
        if (!ec) throw new AppError('سرفصل هزینه یافت نشد.', 404);
      }
      const id = treasuryRepo.insertTransaction(
        {
          direction: input.direction,
          method: input.method,
          cashBankId: input.cashBankId,
          partyId: input.partyId ?? null,
          expenseCategoryId: input.expenseCategoryId ?? null,
          amountRial: input.amountRial,
          paymentDate: input.paymentDate,
          referenceNo: input.referenceNo,
          note: input.note,
          createdBy: actor.id,
        },
        db
      );
      accountingService.postPaymentVoucher(id, actor.id, db);
      logAudit(
        { actor, action: 'create', entityType: 'treasury_payment', entityId: String(id), after: input, ipAddress },
        db
      );
      return { id };
    });
  },

  recordTransfer(
    input: {
      fromCashBankId: number;
      toCashBankId: number;
      amountRial: number;
      paymentDate: string;
      referenceNo: string;
      note: string;
    },
    actor: AuthUser,
    ipAddress: string
  ): { id: number } {
    if (input.fromCashBankId === input.toCashBankId) {
      throw new AppError('حساب مبدأ و مقصد نمی‌توانند یکسان باشند.', 400);
    }
    return withTransaction((db) => {
      const from = treasuryRepo.findAccountById(input.fromCashBankId, db);
      const to = treasuryRepo.findAccountById(input.toCashBankId, db);
      if (!from || !to) throw new AppError('حساب مبدأ یا مقصد یافت نشد.', 404);
      const id = treasuryRepo.insertTransaction(
        {
          direction: 'transfer',
          method: 'account_transfer',
          cashBankId: input.fromCashBankId,
          targetCashBankId: input.toCashBankId,
          amountRial: input.amountRial,
          paymentDate: input.paymentDate,
          referenceNo: input.referenceNo,
          note: input.note || `انتقال از ${from.name} به ${to.name}`,
          createdBy: actor.id,
        },
        db
      );
      accountingService.postPaymentVoucher(id, actor.id, db);
      logAudit(
        { actor, action: 'transfer', entityType: 'treasury_payment', entityId: String(id), after: input, ipAddress },
        db
      );
      return { id };
    });
  },

  previewClosing(cashBankId: number, closingDate: string): DailyClosingPreview {
    const acc = treasuryRepo.findAccountById(cashBankId);
    if (!acc) throw new AppError('صندوق یا حساب یافت نشد.', 404);
    const totals = treasuryRepo.computeDailyTotals(cashBankId, closingDate);
    const expectedRial = totals.openingRial + totals.totalInRial - totals.totalOutRial;
    const alreadyClosed = treasuryRepo.findClosingByAccountAndDate(cashBankId, closingDate);
    return {
      cashBankId,
      closingDate,
      openingRial: totals.openingRial,
      totalInRial: totals.totalInRial,
      totalOutRial: totals.totalOutRial,
      expectedRial,
      alreadyClosed,
    };
  },

  submitClosing(
    input: { cashBankId: number; closingDate: string; countedRial: number; note: string },
    actor: AuthUser,
    ipAddress: string
  ): DailyCashClosing {
    return withTransaction((db) => {
      const acc = treasuryRepo.findAccountById(input.cashBankId, db);
      if (!acc) throw new AppError('صندوق یا حساب یافت نشد.', 404);
      const existing = treasuryRepo.findClosingByAccountAndDate(input.cashBankId, input.closingDate, db);
      if (existing) {
        throw new AppError('بستن صندوق برای این حساب و تاریخ قبلاً ثبت شده است.', 400);
      }
      const totals = treasuryRepo.computeDailyTotals(input.cashBankId, input.closingDate, db);
      const { expectedRial, differenceRial } = calculateCashClosing({
        openingRial: totals.openingRial,
        totalInRial: totals.totalInRial,
        totalOutRial: totals.totalOutRial,
        countedRial: input.countedRial,
      });
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO daily_cash_closings (
          cash_bank_id, closing_date, opening_rial, total_in_rial, total_out_rial,
          expected_rial, counted_rial, difference_rial, note, closed_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        input.cashBankId,
        input.closingDate,
        totals.openingRial,
        totals.totalInRial,
        totals.totalOutRial,
        expectedRial,
        Math.round(input.countedRial),
        differenceRial,
        input.note,
        actor.id,
        now
      );
      const created = treasuryRepo.findClosingByAccountAndDate(input.cashBankId, input.closingDate, db)!;
      logAudit(
        { actor, action: 'close_cash', entityType: 'daily_cash_closing', entityId: String(created.id), after: created, ipAddress },
        db
      );
      return created;
    });
  },

  listClosings(limit = 50): DailyCashClosing[] {
    return treasuryRepo.listClosings(limit);
  },
};

import { describe, expect, it } from 'vitest';
import {
  allocateInstallmentPayment,
  assertValidCheckTransition,
  calculateCashClosing,
  generateInstallmentSchedule,
  renderSmsTemplate,
} from '../server/services/treasuryMath.ts';
import { createInMemoryTestDb } from '../server/db/index.ts';

describe('Check Status Transition Rules', () => {
  it('allows valid received check transitions and blocks invalid ones', () => {
    expect(() => assertValidCheckTransition('receivable', 'received', 'deposited')).not.toThrow();
    expect(() => assertValidCheckTransition('receivable', 'received', 'cashed')).not.toThrow();
    expect(() => assertValidCheckTransition('receivable', 'received', 'endorsed')).not.toThrow();
    expect(() => assertValidCheckTransition('receivable', 'received', 'bounced')).not.toThrow();
    expect(() => assertValidCheckTransition('receivable', 'received', 'returned')).not.toThrow();
    expect(() => assertValidCheckTransition('receivable', 'deposited', 'cashed')).not.toThrow();
    expect(() => assertValidCheckTransition('receivable', 'bounced', 'cashed')).not.toThrow();

    // Terminal states cannot transition
    expect(() => assertValidCheckTransition('receivable', 'cashed', 'bounced')).toThrow();
    expect(() => assertValidCheckTransition('receivable', 'endorsed', 'cashed')).toThrow();
    // Issued statuses not allowed on receivable check
    expect(() => assertValidCheckTransition('receivable', 'received', 'cleared')).toThrow();
  });

  it('allows valid issued check transitions and blocks invalid ones', () => {
    expect(() => assertValidCheckTransition('payable', 'issued', 'cleared')).not.toThrow();
    expect(() => assertValidCheckTransition('payable', 'issued', 'bounced')).not.toThrow();
    expect(() => assertValidCheckTransition('payable', 'issued', 'cancelled')).not.toThrow();
    expect(() => assertValidCheckTransition('payable', 'bounced', 'cleared')).not.toThrow();

    expect(() => assertValidCheckTransition('payable', 'cleared', 'cancelled')).toThrow();
    expect(() => assertValidCheckTransition('payable', 'issued', 'endorsed')).toThrow();
  });
});

describe('Installment Schedule & Allocation Math', () => {
  it('generates exact schedule sums with remainder on final installment', () => {
    const res = generateInstallmentSchedule({
      principalRial: 10_000_000,
      downPaymentRial: 2_000_000, // base = 8,000,000
      installmentCount: 3,
      intervalDays: 30,
      surchargeType: 'none',
      surchargeValue: 0,
      startDate: '2026-12-01',
    });

    expect(res.baseFinancedRial).toBe(8_000_000);
    expect(res.surchargeRial).toBe(0);
    expect(res.financedTotalRial).toBe(8_000_000);
    expect(res.schedule.length).toBe(3);
    expect(res.schedule.reduce((s, r) => s + r.amountRial, 0)).toBe(8_000_000);
    expect(res.schedule[0].dueDate).toBe('2026-12-01');
    expect(res.schedule[1].dueDate).toBe('2026-12-31');
  });

  it('computes fixed percent, monthly percent, and fixed amount surcharges', () => {
    const fixedPct = generateInstallmentSchedule({
      principalRial: 10_000_000,
      downPaymentRial: 0,
      installmentCount: 4,
      intervalDays: 30,
      surchargeType: 'percent',
      surchargeValue: 10,
      startDate: '2026-12-01',
    });
    expect(fixedPct.surchargeRial).toBe(1_000_000);
    expect(fixedPct.financedTotalRial).toBe(11_000_000);
    expect(fixedPct.schedule.reduce((s, r) => s + r.surchargePartRial, 0)).toBe(1_000_000);

    const monthlyPct = generateInstallmentSchedule({
      principalRial: 10_000_000,
      downPaymentRial: 0,
      installmentCount: 4,
      intervalDays: 30,
      surchargeType: 'monthly_percent',
      surchargeValue: 2, // 4 months * 2% = 8%
      startDate: '2026-12-01',
    });
    expect(monthlyPct.surchargeRial).toBe(800_000);
    expect(monthlyPct.financedTotalRial).toBe(10_800_000);

    const fixedAmt = generateInstallmentSchedule({
      principalRial: 10_000_000,
      downPaymentRial: 2_000_000,
      installmentCount: 2,
      intervalDays: 45,
      surchargeType: 'amount',
      surchargeValue: 500_000,
      startDate: '2026-12-01',
    });
    expect(fixedAmt.surchargeRial).toBe(500_000);
    expect(fixedAmt.financedTotalRial).toBe(8_500_000);
  });

  it('allocates partial and early cascading payments accurately', () => {
    const items = [
      { id: 1, amountRial: 1_000_000, paidRial: 0 },
      { id: 2, amountRial: 1_000_000, paidRial: 0 },
      { id: 3, amountRial: 1_000_000, paidRial: 0 },
    ];

    const partial = allocateInstallmentPayment(items, 400_000, 1);
    expect(partial.allocations).toEqual([
      { installmentId: 1, appliedRial: 400_000, newPaidRial: 400_000, newStatus: 'partial' },
    ]);
    expect(partial.leftoverRial).toBe(0);

    const early = allocateInstallmentPayment(
      [
        { id: 1, amountRial: 1_000_000, paidRial: 400_000 },
        { id: 2, amountRial: 1_000_000, paidRial: 0 },
        { id: 3, amountRial: 1_000_000, paidRial: 0 },
      ],
      1_800_000,
      null
    );
    expect(early.allocations).toEqual([
      { installmentId: 1, appliedRial: 600_000, newPaidRial: 1_000_000, newStatus: 'paid' },
      { installmentId: 2, appliedRial: 1_000_000, newPaidRial: 1_000_000, newStatus: 'paid' },
      { installmentId: 3, appliedRial: 200_000, newPaidRial: 200_000, newStatus: 'partial' },
    ]);
    expect(early.leftoverRial).toBe(0);
  });
});

describe('Daily Cash Closing & SMS Templates', () => {
  it('computes expected balance and over/short difference', () => {
    const balanced = calculateCashClosing({
      openingRial: 1_000_000,
      totalInRial: 5_000_000,
      totalOutRial: 1_500_000,
      countedRial: 4_500_000,
    });
    expect(balanced.expectedRial).toBe(4_500_000);
    expect(balanced.differenceRial).toBe(0);

    const shortage = calculateCashClosing({
      openingRial: 1_000_000,
      totalInRial: 2_000_000,
      totalOutRial: 500_000,
      countedRial: 2_400_000,
    });
    expect(shortage.expectedRial).toBe(2_500_000);
    expect(shortage.differenceRial).toBe(-100_000);
  });

  it('renders Persian SMS template variables safely', () => {
    const text = renderSmsTemplate(
      '{name} گرامی، چک {checkNumber} به مبلغ {amount} در {dueDate} سررسید می‌شود. {shopName}',
      {
        name: 'رضایی',
        checkNumber: '123456',
        amount: '۵٬۰۰۰٬۰۰۰ تومان',
        dueDate: '۱۴۰۵/۱۰/۱۵',
        shopName: 'فروشگاه مرکزی',
      }
    );
    expect(text).toBe('رضایی گرامی، چک 123456 به مبلغ ۵٬۰۰۰٬۰۰۰ تومان در ۱۴۰۵/۱۰/۱۵ سررسید می‌شود. فروشگاه مرکزی');
  });
});

describe('Phase 3 Database Migration Integrity', () => {
  it('applies migration 003 cleanly with foreign keys ON and creates all Phase 3 tables', () => {
    const db = createInMemoryTestDb();
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as unknown as Array<{ name: string }>;
    const names = new Set(tables.map((t) => t.name));

    expect(names.has('expense_categories')).toBe(true);
    expect(names.has('daily_cash_closings')).toBe(true);
    expect(names.has('check_events')).toBe(true);
    expect(names.has('sms_templates')).toBe(true);
    expect(names.has('sms_logs')).toBe(true);
    expect(names.has('checks')).toBe(true);
    expect(names.has('payments')).toBe(true);

    const fk = db.prepare('PRAGMA foreign_keys').get() as unknown as { foreign_keys: number };
    expect(fk.foreign_keys).toBe(1);
    db.close();
  });
});

import { describe, expect, it } from 'vitest';
import { createInMemoryTestDb } from '../server/db/index.ts';
import {
  assertBalancedVoucher,
  buildAccountTransferVoucherLines,
  buildCheckCreateVoucherLines,
  buildCheckTransitionVoucherLines,
  buildFiscalClosingLines,
  buildInvoiceVoucherLines,
  buildOpeningEntryLines,
  buildStockAdjustmentVoucherLines,
  buildTreasuryPaymentVoucherLines,
  SYSTEM_ACCOUNT_CODES,
} from '../server/services/accountingMath.ts';
import { calculateInvoiceTotals } from '../server/services/invoiceMath.ts';

function sumSides(lines: Array<{ debitRial: number; creditRial: number }>) {
  return lines.reduce(
    (acc, l) => ({ debit: acc.debit + l.debitRial, credit: acc.credit + l.creditRial }),
    { debit: 0, credit: 0 }
  );
}

describe('Phase 4 double-entry accounting math', () => {
  it('accepts balanced vouchers and rejects invalid/unbalanced vouchers', () => {
    const ok = assertBalancedVoucher([
      { debitRial: 1000, creditRial: 0 },
      { debitRial: 0, creditRial: 400 },
      { debitRial: 0, creditRial: 600 },
    ]);
    expect(ok.totalDebitRial).toBe(1000);
    expect(ok.totalCreditRial).toBe(1000);

    // Unbalanced
    expect(() =>
      assertBalancedVoucher([
        { debitRial: 1000, creditRial: 0 },
        { debitRial: 0, creditRial: 999 },
      ])
    ).toThrow(/تراز نیست/);

    // Too short
    expect(() => assertBalancedVoucher([{ debitRial: 100, creditRial: 0 }])).toThrow();

    // Both sides > 0
    expect(() =>
      assertBalancedVoucher([
        { debitRial: 500, creditRial: 500 },
        { debitRial: 0, creditRial: 500 },
      ])
    ).toThrow();

    // Negative
    expect(() =>
      assertBalancedVoucher([
        { debitRial: -100, creditRial: 0 },
        { debitRial: 0, creditRial: -100 },
      ])
    ).toThrow();

    // Zero line
    expect(() =>
      assertBalancedVoucher([
        { debitRial: 0, creditRial: 0 },
        { debitRial: 100, creditRial: 0 },
      ])
    ).toThrow();
  });

  it('produces balanced entries for sale invoice with discount, VAT, fees, mixed settlements, COGS & commission', () => {
    const totals = calculateInvoiceTotals({
      type: 'sale',
      items: [
        { productId: 1, quantity: 2, unitPriceRial: 50_000_000, discountType: 'percent', discountValue: 5 },
        { productId: 2, quantity: 1, unitPriceRial: 20_000_000 },
      ],
      totalDiscountType: 'amount',
      totalDiscountValue: 1_000_000,
      taxRate: 10,
      deliveryFeeRial: 1_500_000,
      installationFeeRial: 2_000_000,
    });

    const cash = 30_000_000;
    const card = 40_000_000;
    const check = 20_000_000;
    const onAccount = totals.totalRial - cash - card - check;

    const voucher = buildInvoiceVoucherLines({
      invoiceNumber: 'SL-0001',
      type: 'sale',
      partyId: 1,
      installerId: 2,
      installerCommissionRial: 800_000,
      subtotalRial: totals.subtotalRial,
      discountRial: totals.discountRial,
      taxRial: totals.taxRial,
      deliveryFeeRial: totals.deliveryFeeRial,
      installationFeeRial: totals.installationFeeRial,
      freightCostRial: 0,
      otherCostRial: 0,
      totalRial: totals.totalRial,
      totalCostRial: 85_000_000,
      settlements: [
        { method: 'cash', amountRial: cash },
        { method: 'card', amountRial: card },
        { method: 'check', amountRial: check },
        { method: 'on_account', amountRial: onAccount },
      ],
    });
    expect(voucher).not.toBeNull();
    const s = sumSides(voucher!.lines);
    expect(s.debit).toBe(s.credit);
    expect(s.debit).toBeGreaterThan(totals.totalRial);

    // Reversal mirrors cleanly and remains balanced
    const rev = buildInvoiceVoucherLines({
      invoiceNumber: 'SL-0001-R',
      type: 'sale',
      partyId: 1,
      installerId: 2,
      installerCommissionRial: 800_000,
      subtotalRial: totals.subtotalRial,
      discountRial: totals.discountRial,
      taxRial: totals.taxRial,
      deliveryFeeRial: totals.deliveryFeeRial,
      installationFeeRial: totals.installationFeeRial,
      freightCostRial: 0,
      otherCostRial: 0,
      totalRial: totals.totalRial,
      totalCostRial: 85_000_000,
      settlements: [
        { method: 'cash', amountRial: cash },
        { method: 'card', amountRial: card },
        { method: 'check', amountRial: check },
        { method: 'on_account', amountRial: onAccount },
      ],
      isReversal: true,
    });
    expect(rev).not.toBeNull();
    const sr = sumSides(rev!.lines);
    expect(sr.debit).toBe(sr.credit);
    expect(sr.debit).toBe(s.credit);
  });

  it('produces balanced entries for purchase (with freight & other cost), sale_return, purchase_return, and skips proforma/consignment', () => {
    const purTotals = calculateInvoiceTotals({
      type: 'purchase',
      items: [{ productId: 1, quantity: 3, unitPriceRial: 10_000_000 }],
      taxRate: 10,
      freightCostRial: 1_200_000,
      otherCostRial: 300_000,
    });
    const pur = buildInvoiceVoucherLines({
      invoiceNumber: 'PR-0001',
      type: 'purchase',
      partyId: 5,
      subtotalRial: purTotals.subtotalRial,
      discountRial: purTotals.discountRial,
      taxRial: purTotals.taxRial,
      deliveryFeeRial: 0,
      installationFeeRial: 0,
      freightCostRial: purTotals.freightCostRial,
      otherCostRial: purTotals.otherCostRial,
      totalRial: purTotals.totalRial,
      totalCostRial: 0,
      settlements: [
        { method: 'transfer', amountRial: 10_000_000 },
        { method: 'check', amountRial: 10_000_000 },
        { method: 'on_account', amountRial: purTotals.totalRial - 20_000_000 },
      ],
    });
    expect(pur).not.toBeNull();
    expect(sumSides(pur!.lines).debit).toBe(sumSides(pur!.lines).credit);

    const sr = buildInvoiceVoucherLines({
      invoiceNumber: 'SR-0001',
      type: 'sale_return',
      partyId: 1,
      subtotalRial: 10_000_000,
      discountRial: 500_000,
      taxRial: 950_000,
      deliveryFeeRial: 0,
      installationFeeRial: 0,
      freightCostRial: 0,
      otherCostRial: 0,
      totalRial: 10_450_000,
      totalCostRial: 7_000_000,
      settlements: [{ method: 'cash', amountRial: 10_450_000 }],
    });
    expect(sr).not.toBeNull();
    expect(sumSides(sr!.lines).debit).toBe(sumSides(sr!.lines).credit);

    const pr = buildInvoiceVoucherLines({
      invoiceNumber: 'PRR-0001',
      type: 'purchase_return',
      partyId: 5,
      subtotalRial: 10_000_000,
      discountRial: 0,
      taxRial: 1_000_000,
      deliveryFeeRial: 0,
      installationFeeRial: 0,
      freightCostRial: 0,
      otherCostRial: 0,
      totalRial: 11_000_000,
      totalCostRial: 0,
      settlements: [{ method: 'on_account', amountRial: 11_000_000 }],
    });
    expect(pr).not.toBeNull();
    expect(sumSides(pr!.lines).debit).toBe(sumSides(pr!.lines).credit);

    expect(
      buildInvoiceVoucherLines({
        invoiceNumber: 'PF-01',
        type: 'proforma',
        subtotalRial: 1000,
        discountRial: 0,
        taxRial: 0,
        deliveryFeeRial: 0,
        installationFeeRial: 0,
        freightCostRial: 0,
        otherCostRial: 0,
        totalRial: 1000,
        totalCostRial: 0,
        settlements: [],
      })
    ).toBeNull();
  });

  it('produces balanced entries for treasury payments, expenses, and account transfers', () => {
    const receipt = buildTreasuryPaymentVoucherLines({
      direction: 'in',
      method: 'cash',
      cashBankType: 'cash',
      partyId: 1,
      amountRial: 5_000_000,
    });
    expect(sumSides(receipt!.lines)).toEqual({ debit: 5_000_000, credit: 5_000_000 });

    const pay = buildTreasuryPaymentVoucherLines({
      direction: 'out',
      method: 'transfer',
      cashBankType: 'bank',
      partyId: 2,
      amountRial: 12_000_000,
    });
    expect(sumSides(pay!.lines)).toEqual({ debit: 12_000_000, credit: 12_000_000 });

    const exp = buildTreasuryPaymentVoucherLines({
      direction: 'out',
      method: 'expense',
      cashBankType: 'pos',
      amountRial: 2_500_000,
      note: 'قبض برق',
    });
    expect(sumSides(exp!.lines)).toEqual({ debit: 2_500_000, credit: 2_500_000 });

    const trf = buildAccountTransferVoucherLines({
      fromCashBankType: 'cash',
      toCashBankType: 'bank',
      amountRial: 8_000_000,
    });
    expect(sumSides(trf!.lines)).toEqual({ debit: 8_000_000, credit: 8_000_000 });
  });

  it('produces balanced entries for check creation and all status transitions', () => {
    for (const direction of ['receivable', 'payable'] as const) {
      const created = buildCheckCreateVoucherLines({
        direction,
        checkNumber: '123456',
        partyId: 1,
        amountRial: 15_000_000,
      });
      expect(sumSides(created!.lines)).toEqual({ debit: 15_000_000, credit: 15_000_000 });
    }

    const recStatuses = ['cashed', 'bounced', 'returned', 'endorsed'] as const;
    for (const st of recStatuses) {
      const v = buildCheckTransitionVoucherLines({
        direction: 'receivable',
        toStatus: st,
        checkNumber: '111',
        partyId: 1,
        endorsedToPartyId: 2,
        cashBankType: 'bank',
        amountRial: 9_000_000,
      });
      expect(v).not.toBeNull();
      expect(sumSides(v!.lines)).toEqual({ debit: 9_000_000, credit: 9_000_000 });
    }

    const payStatuses = ['cleared', 'bounced', 'cancelled'] as const;
    for (const st of payStatuses) {
      const v = buildCheckTransitionVoucherLines({
        direction: 'payable',
        toStatus: st,
        checkNumber: '222',
        partyId: 2,
        cashBankType: 'bank',
        amountRial: 11_000_000,
      });
      expect(v).not.toBeNull();
      expect(sumSides(v!.lines)).toEqual({ debit: 11_000_000, credit: 11_000_000 });
    }
  });

  it('produces balanced entries for stock opening, waste, and adjustments', () => {
    const opening = buildStockAdjustmentVoucherLines({
      movementType: 'opening',
      quantity: 10,
      unitCostRial: 1_500_000,
      productName: 'اجاق گاز',
    });
    expect(sumSides(opening!.lines)).toEqual({ debit: 15_000_000, credit: 15_000_000 });

    const waste = buildStockAdjustmentVoucherLines({
      movementType: 'waste',
      quantity: -2,
      unitCostRial: 1_500_000,
      productName: 'اجاق گاز',
    });
    expect(sumSides(waste!.lines)).toEqual({ debit: 3_000_000, credit: 3_000_000 });

    const overage = buildStockAdjustmentVoucherLines({
      movementType: 'adjustment',
      quantity: 1,
      unitCostRial: 1_500_000,
      productName: 'اجاق گاز',
    });
    expect(sumSides(overage!.lines)).toEqual({ debit: 1_500_000, credit: 1_500_000 });
  });

  it('produces balanced fiscal closing and next-year opening entries', () => {
    const closing = buildFiscalClosingLines(
      [
        { accountId: 1, code: '4101', name: 'فروش', type: 'revenue', debitTotalRial: 0, creditTotalRial: 100_000_000 },
        { accountId: 2, code: '5101', name: 'بهای تمام‌شده', type: 'expense', debitTotalRial: 60_000_000, creditTotalRial: 0 },
        { accountId: 3, code: '5102', name: 'هزینه‌ها', type: 'expense', debitTotalRial: 15_000_000, creditTotalRial: 0 },
      ],
      'سال مالی ۱۴۰۵'
    );
    expect(closing).not.toBeNull();
    expect(closing!.netProfitRial).toBe(25_000_000);
    expect(sumSides(closing!.lines)).toEqual({ debit: 100_000_000, credit: 100_000_000 });

    const opening = buildOpeningEntryLines(
      [
        { accountId: 10, code: '1101', name: 'صندوق', type: 'asset', debitTotalRial: 45_000_000, creditTotalRial: 0 },
        { accountId: 11, code: '1106', name: 'موجودی', type: 'asset', debitTotalRial: 80_000_000, creditTotalRial: 0 },
        { accountId: 20, code: '2101', name: 'بدهی تجاری', type: 'liability', debitTotalRial: 0, creditTotalRial: 25_000_000 },
        { accountId: 30, code: '3101', name: 'سرمایه', type: 'equity', debitTotalRial: 0, creditTotalRial: 75_000_000 },
        { accountId: 31, code: '3102', name: 'سود انباشته', type: 'equity', debitTotalRial: 0, creditTotalRial: 25_000_000 },
      ],
      'سال مالی ۱۴۰۶'
    );
    expect(opening).not.toBeNull();
    expect(sumSides(opening!)).toEqual({ debit: 125_000_000, credit: 125_000_000 });
  });

  it('runs migration 004 and seeds Iranian 4-level Chart of Accounts + open fiscal year', () => {
    const db = createInMemoryTestDb();
    const mig = db.prepare('SELECT version FROM schema_migrations WHERE version = 4').get() as
      | { version: number }
      | undefined;
    expect(mig?.version).toBe(4);

    const levels = db
      .prepare('SELECT DISTINCT level FROM accounts')
      .all() as unknown as Array<{ level: string }>;
    const levelSet = new Set(levels.map((l) => l.level));
    expect(levelSet.has('group')).toBe(true);
    expect(levelSet.has('general')).toBe(true);
    expect(levelSet.has('subsidiary')).toBe(true);
    expect(levelSet.has('detail')).toBe(true);

    for (const code of Object.values(SYSTEM_ACCOUNT_CODES)) {
      const row = db.prepare('SELECT id FROM accounts WHERE code = ?').get(code);
      expect(row).toBeDefined();
    }

    const fy = db.prepare("SELECT id, status FROM fiscal_years WHERE status = 'open'").get() as
      | { id: number; status: string }
      | undefined;
    expect(fy?.status).toBe('open');
  });
});

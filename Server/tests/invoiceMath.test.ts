import { describe, expect, it } from 'vitest';
import {
  allocateProportionally,
  calculateDiscountAmount,
  calculateInvoiceTotals,
  getInvoiceMovementType,
  getPartyBalanceDeltaForInvoice,
  validateBalancedSettlements,
} from '../server/services/invoiceMath.ts';
import { calculateWeightedAverageCost } from '../server/services/stockMath.ts';
import { createInMemoryTestDb } from '../server/db/index.ts';

describe('Discount & Allocation Helpers', () => {
  it('computes amount and percent discounts and clamps to base', () => {
    expect(calculateDiscountAmount(1_000_000, 'percent', 15)).toBe(150_000);
    expect(calculateDiscountAmount(1_000_000, 'percent', 150)).toBe(1_000_000);
    expect(calculateDiscountAmount(1_000_000, 'amount', 250_000)).toBe(250_000);
    expect(calculateDiscountAmount(1_000_000, 'amount', 5_000_000)).toBe(1_000_000);
    expect(calculateDiscountAmount(1_000_000, 'amount', -500)).toBe(0);
    expect(calculateDiscountAmount(0, 'percent', 10)).toBe(0);
  });

  it('allocates totals proportionally with exact largest-remainder sum', () => {
    const alloc = allocateProportionally(100, [1, 1, 1]);
    expect(alloc).toEqual([34, 33, 33]);
    expect(alloc.reduce((a, b) => a + b, 0)).toBe(100);

    const freight = allocateProportionally(1_000_001, [200_000, 300_000, 500_000]);
    expect(freight.reduce((a, b) => a + b, 0)).toBe(1_000_001);

    const zeroWeights = allocateProportionally(10, [0, 0, 0]);
    expect(zeroWeights.reduce((a, b) => a + b, 0)).toBe(10);
  });
});

describe('Invoice Totals, Discounts, VAT & Fees', () => {
  it('calculates sale totals with line discounts, total percent discount, VAT, delivery and installation', () => {
    const res = calculateInvoiceTotals({
      type: 'sale',
      items: [
        // 2 * 10,000,000 = 20,000,000, line discount 10% = 2,000,000 => net 18,000,000
        { productId: 1, quantity: 2, unitPriceRial: 10_000_000, discountType: 'percent', discountValue: 10 },
        // 1 * 5,000,000 = 5,000,000, line discount 500,000 => net 4,500,000
        { productId: 2, quantity: 1, unitPriceRial: 5_000_000, discountType: 'amount', discountValue: 500_000 },
      ],
      // after line discount = 22,500,000; total discount 10% = 2,250,000 => taxable = 20,250,000
      totalDiscountType: 'percent',
      totalDiscountValue: 10,
      // VAT 10% = 2,025,000
      taxRate: 10,
      deliveryFeeRial: 500_000,
      installationFeeRial: 1_500_000,
      // Freight/other must be ignored on sale invoices
      freightCostRial: 999_999,
      otherCostRial: 888_888,
    });

    expect(res.subtotalRial).toBe(25_000_000);
    expect(res.lineDiscountRial).toBe(2_500_000);
    expect(res.totalDiscountRial).toBe(2_250_000);
    expect(res.discountRial).toBe(4_750_000);
    expect(res.taxableBaseRial).toBe(20_250_000);
    expect(res.taxRial).toBe(2_025_000);
    expect(res.deliveryFeeRial).toBe(500_000);
    expect(res.installationFeeRial).toBe(1_500_000);
    expect(res.freightCostRial).toBe(0);
    expect(res.otherCostRial).toBe(0);
    expect(res.totalRial).toBe(20_250_000 + 2_025_000 + 500_000 + 1_500_000);

    // Allocated total discount + tax sums must match invoice headers exactly
    expect(res.lines.reduce((s, l) => s + l.allocatedTotalDiscountRial, 0)).toBe(res.totalDiscountRial);
    expect(res.lines.reduce((s, l) => s + l.taxRial, 0)).toBe(res.taxRial);
  });

  it('allocates purchase freight & other costs and computes landed unit cost for weighted-average cost', () => {
    const res = calculateInvoiceTotals({
      type: 'purchase',
      items: [
        // 4 * 5,000,000 = 20,000,000 (2/3 weight)
        { productId: 1, quantity: 4, unitPriceRial: 5_000_000 },
        // 2 * 5,000,000 = 10,000,000 (1/3 weight)
        { productId: 2, quantity: 2, unitPriceRial: 5_000_000 },
      ],
      taxRate: 10,
      freightCostRial: 2_400_000,
      otherCostRial: 600_000, // total extra = 3,000,000
      deliveryFeeRial: 777_777, // ignored on purchase
    });

    expect(res.deliveryFeeRial).toBe(0);
    expect(res.freightCostRial).toBe(2_400_000);
    expect(res.otherCostRial).toBe(600_000);
    expect(res.lines[0].allocatedExtraCostRial).toBe(2_000_000);
    expect(res.lines[1].allocatedExtraCostRial).toBe(1_000_000);
    // Landed unit cost for item 1: (20,000,000 + 2,000,000) / 4 = 5,500,000
    expect(res.lines[0].landedUnitCostRial).toBe(5_500_000);
    // Landed unit cost for item 2: (10,000,000 + 1,000,000) / 2 = 5,500,000
    expect(res.lines[1].landedUnitCostRial).toBe(5_500_000);
    expect(res.totalRial).toBe(30_000_000 + 3_000_000 + 3_000_000);

    // Feed landed unit cost into weighted-average cost update
    // Existing 6 units @ 4,500,000 + incoming 4 units @ 5,500,000 = (27M + 22M) / 10 = 4,900,000
    const avg = calculateWeightedAverageCost({
      currentQty: 6,
      currentAvgCostRial: 4_500_000,
      incomingQty: 4,
      incomingUnitCostRial: res.lines[0].landedUnitCostRial,
    });
    expect(avg.nextAvgCostRial).toBe(4_900_000);
    expect(avg.nextLastCostRial).toBe(5_500_000);
  });

  it('rejects non-positive item quantities', () => {
    expect(() =>
      calculateInvoiceTotals({
        type: 'sale',
        items: [{ productId: 1, quantity: 0, unitPriceRial: 1_000_000 }],
      })
    ).toThrow();
  });
});

describe('Settlement Balancing Validation', () => {
  it('accepts balanced split settlements across cash, card, check, installment and on_account', () => {
    const res = validateBalancedSettlements(10_000_000, [
      { method: 'cash', amountRial: 2_000_000 },
      { method: 'card', amountRial: 3_000_000 },
      { method: 'check', amountRial: 2_500_000 },
      { method: 'installment', amountRial: 1_500_000 },
      { method: 'on_account', amountRial: 1_000_000 },
    ]);
    expect(res.paidRial).toBe(9_000_000);
    expect(res.onAccountRial).toBe(1_000_000);
    expect(res.sumRial).toBe(10_000_000);
  });

  it('rejects short, excess, or zero settlement lines', () => {
    expect(() =>
      validateBalancedSettlements(5_000_000, [{ method: 'cash', amountRial: 4_500_000 }])
    ).toThrow();
    expect(() =>
      validateBalancedSettlements(5_000_000, [{ method: 'card', amountRial: 5_500_000 }])
    ).toThrow();
    expect(() =>
      validateBalancedSettlements(5_000_000, [
        { method: 'cash', amountRial: 5_000_000 },
        { method: 'card', amountRial: 0 },
      ])
    ).toThrow();
  });
});

describe('Returns, Consignment & Reversal Deltas', () => {
  it('maps invoice types and reversals to opposite stock movement types', () => {
    expect(getInvoiceMovementType('proforma', false)).toBeNull();
    expect(getInvoiceMovementType('proforma', true)).toBeNull();

    expect(getInvoiceMovementType('sale', false)).toBe('issue');
    expect(getInvoiceMovementType('sale', true)).toBe('receipt');

    expect(getInvoiceMovementType('sale_return', false)).toBe('receipt');
    expect(getInvoiceMovementType('sale_return', true)).toBe('issue');

    expect(getInvoiceMovementType('purchase', false)).toBe('receipt');
    expect(getInvoiceMovementType('purchase', true)).toBe('issue');

    expect(getInvoiceMovementType('purchase_return', false)).toBe('issue');
    expect(getInvoiceMovementType('purchase_return', true)).toBe('receipt');

    expect(getInvoiceMovementType('consignment', false)).toBe('consignment_out');
    expect(getInvoiceMovementType('consignment', true)).toBe('consignment_in');
  });

  it('nets party balance deltas to zero upon reversal', () => {
    const types = [
      'sale',
      'sale_return',
      'purchase',
      'purchase_return',
      'proforma',
      'consignment',
    ] as const;

    for (const type of types) {
      const original = getPartyBalanceDeltaForInvoice(type, 3_500_000, false);
      const reversal = getPartyBalanceDeltaForInvoice(type, 3_500_000, true);
      expect(original + reversal).toBe(0);
    }

    expect(getPartyBalanceDeltaForInvoice('sale', 1_000_000, false)).toBe(1_000_000);
    expect(getPartyBalanceDeltaForInvoice('sale_return', 1_000_000, false)).toBe(-1_000_000);
    expect(getPartyBalanceDeltaForInvoice('purchase', 1_000_000, false)).toBe(-1_000_000);
    expect(getPartyBalanceDeltaForInvoice('purchase_return', 1_000_000, false)).toBe(1_000_000);
    expect(getPartyBalanceDeltaForInvoice('proforma', 1_000_000, false)).toBe(0);
    expect(getPartyBalanceDeltaForInvoice('consignment', 1_000_000, false)).toBe(0);
  });
});

describe('Phase 2 Database Migration Integrity', () => {
  it('runs migration 002 cleanly with foreign keys ON and creates all Phase 2 tables', () => {
    const db = createInMemoryTestDb();
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as unknown as Array<{ name: string }>;
    const names = new Set(tables.map((t) => t.name));

    expect(names.has('parties')).toBe(true);
    expect(names.has('invoices')).toBe(true);
    expect(names.has('invoice_items')).toBe(true);
    expect(names.has('invoice_settlements')).toBe(true);
    expect(names.has('deliveries')).toBe(true);
    expect(names.has('held_carts')).toBe(true);

    const fk = db.prepare('PRAGMA foreign_keys').get() as unknown as { foreign_keys: number };
    expect(fk.foreign_keys).toBe(1);

    const partyCols = db
      .prepare('PRAGMA table_info(parties)')
      .all() as unknown as Array<{ name: string }>;
    expect(partyCols.some((c) => c.name === 'opening_balance_rial')).toBe(true);

    db.close();
  });
});

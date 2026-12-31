import { describe, expect, it } from 'vitest';
import {
  assertStockAllowed,
  calculateStockFromMovements,
  calculateWeightedAverageCost,
  replayLedgerCostAndStock,
  signedMovementQuantity,
} from '../server/services/stockMath.ts';
import { createInMemoryTestDb } from '../server/db/index.ts';
import {
  normalizeDigits,
  normalizeText,
  parseMoneyToRial,
  parseNumberInput,
} from '../shared/normalize.ts';

describe('Stock Calculation & Signed Movement Math', () => {
  it('assigns correct signs per movement type', () => {
    expect(signedMovementQuantity('opening', 5)).toBe(5);
    expect(signedMovementQuantity('receipt', 10)).toBe(10);
    expect(signedMovementQuantity('transfer_in', 3)).toBe(3);
    expect(signedMovementQuantity('consignment_in', 2)).toBe(2);

    expect(signedMovementQuantity('issue', 4)).toBe(-4);
    expect(signedMovementQuantity('transfer_out', 3)).toBe(-3);
    expect(signedMovementQuantity('waste', 1)).toBe(-1);
    expect(signedMovementQuantity('consignment_out', 2)).toBe(-2);

    expect(signedMovementQuantity('adjustment', -2)).toBe(-2);
    expect(signedMovementQuantity('adjustment', 7)).toBe(7);
  });

  it('rejects zero-quantity stock movements', () => {
    expect(() => signedMovementQuantity('receipt', 0)).toThrow();
  });

  it('derives stock balance purely by summing ledger movements', () => {
    const qty = calculateStockFromMovements([
      { quantity: 10 },
      { quantity: 5 },
      { quantity: -3 },
      { quantity: -1 },
      { quantity: 2.5 },
    ]);
    expect(qty).toBe(13.5);
  });

  it('blocks negative stock when disabled and allows it when enabled', () => {
    expect(() => assertStockAllowed(4, -5, false)).toThrow();
    expect(assertStockAllowed(4, -4, false)).toBe(0);
    expect(assertStockAllowed(4, -5, true)).toBe(-1);
  });
});

describe('Weighted-Average Cost Calculation', () => {
  it('computes weighted-average cost accurately across multiple receipts', () => {
    // 10 units at 1,000,000 Rial
    const step1 = calculateWeightedAverageCost({
      currentQty: 0,
      currentAvgCostRial: 0,
      incomingQty: 10,
      incomingUnitCostRial: 1_000_000,
    });
    expect(step1.nextAvgCostRial).toBe(1_000_000);
    expect(step1.nextLastCostRial).toBe(1_000_000);

    // +5 units at 1,600,000 Rial => (10*1M + 5*1.6M) / 15 = 18M / 15 = 1,200,000
    const step2 = calculateWeightedAverageCost({
      currentQty: 10,
      currentAvgCostRial: step1.nextAvgCostRial,
      incomingQty: 5,
      incomingUnitCostRial: 1_600_000,
    });
    expect(step2.nextAvgCostRial).toBe(1_200_000);
    expect(step2.nextLastCostRial).toBe(1_600_000);
  });

  it('resets weighted average to incoming cost when current stock is zero or negative', () => {
    const res = calculateWeightedAverageCost({
      currentQty: -2,
      currentAvgCostRial: 900_000,
      incomingQty: 5,
      incomingUnitCostRial: 1_500_000,
    });
    expect(res.nextAvgCostRial).toBe(1_500_000);
    expect(res.nextLastCostRial).toBe(1_500_000);
  });

  it('replays a full ledger history without letting issues distort weighted average', () => {
    const result = replayLedgerCostAndStock([
      { movementType: 'opening', quantity: 4, unitCostRial: 10_000_000 },
      { movementType: 'issue', quantity: -2 },
      // Remaining: 2 units at 10M. Now receive 2 units at 14M => avg = 12M
      { movementType: 'receipt', quantity: 2, unitCostRial: 14_000_000 },
      { movementType: 'waste', quantity: -1 },
    ]);
    expect(result.stock).toBe(3);
    expect(result.avgCostRial).toBe(12_000_000);
    expect(result.lastCostRial).toBe(14_000_000);
  });
});

describe('Immutable SQLite Ledger Trigger', () => {
  it('blocks UPDATE and DELETE on stock_movements', () => {
    const db = createInMemoryTestDb();
    const now = new Date().toISOString();
    const pRes = db
      .prepare('INSERT INTO products (sku, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run('T-1', 'تست', now, now);
    const wRes = db
      .prepare('INSERT INTO warehouses (name, code, type, created_at) VALUES (?, ?, ?, ?)')
      .run('انبار تست', 'W-1', 'storage', now);

    db.prepare(
      `INSERT INTO stock_movements (product_id, warehouse_id, movement_type, quantity, movement_date, created_at)
       VALUES (?, ?, 'opening', 5, '2026-12-28', ?)`
    ).run(Number(pRes.lastInsertRowid), Number(wRes.lastInsertRowid), now);

    expect(() => db.prepare('UPDATE stock_movements SET quantity = 99').run()).toThrow();
    expect(() => db.prepare('DELETE FROM stock_movements').run()).toThrow();
    db.close();
  });
});

describe('Persian & Arabic Input Normalization', () => {
  it('normalizes Persian and Arabic digits to English', () => {
    expect(normalizeDigits('۱۲۳۴۵۶۷۸۹۰')).toBe('1234567890');
    expect(normalizeDigits('١٢٣٤٥٦٧٨٩٠')).toBe('1234567890');
  });

  it('normalizes Arabic yeh and kaf to Persian', () => {
    expect(normalizeText('سينك استيل كابينتی')).toBe('سینک استیل کابینتی');
  });

  it('parses money with Persian digits and separators to integer Rial', () => {
    expect(parseNumberInput('۱٬۲۵۰٬۰۰۰')).toBe(1250000);
    expect(parseMoneyToRial('۲۵۰٬۰۰۰', 'toman')).toBe(2500000);
    expect(parseMoneyToRial('۲۵۰٬۰۰۰', 'rial')).toBe(250000);
  });
});

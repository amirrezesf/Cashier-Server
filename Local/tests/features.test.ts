import { describe, expect, it } from 'vitest';
import { createInMemoryTestDb } from '../server/db/index.ts';
import {
  ALL_FEATURES_ENABLED,
  ALWAYS_ON_FEATURES,
  DEFAULT_FEATURES,
  FEATURE_KEYS,
  OPTIONAL_FEATURES,
  isReportFeatureEnabled,
  normalizeFeaturePatch,
  parseFeatureFlags,
} from '../shared/features.ts';
import {
  ModuleDisabledError,
  ModuleHasOpenItemsError,
  applyFeaturesUpdate,
  assertFeatureEnabled,
  getEnabledFeatures,
  getProductsMissingSerials,
} from '../server/services/features.service.ts';

const NOW = '2026-01-01T10:00:00.000Z';

function seedBaseFixtures(db: ReturnType<typeof createInMemoryTestDb>) {
  db.prepare(
    `INSERT INTO parties (code, type, full_name, created_at, updated_at)
     VALUES ('P-1', 'customer', 'مشتری آزمایشی', ?, ?)`
  ).run(NOW, NOW);
  const partyId = Number(
    (db.prepare(`SELECT id FROM parties WHERE code = 'P-1'`).get() as { id: number }).id
  );

  db.prepare(
    `INSERT INTO warehouses (name, code, type, created_at) VALUES ('انبار اصلی', 'WH-1', 'shop', ?)`
  ).run(NOW);
  db.prepare(
    `INSERT INTO warehouses (name, code, type, created_at) VALUES ('انبار دوم', 'WH-2', 'storage', ?)`
  ).run(NOW);
  const wh1 = Number(
    (db.prepare(`SELECT id FROM warehouses WHERE code = 'WH-1'`).get() as { id: number }).id
  );
  const wh2 = Number(
    (db.prepare(`SELECT id FROM warehouses WHERE code = 'WH-2'`).get() as { id: number }).id
  );

  db.prepare(
    `INSERT INTO products (sku, name, tracks_serial, created_at, updated_at)
     VALUES ('SKU-1', 'اجاق گاز صفحه‌ای', 0, ?, ?)`
  ).run(NOW, NOW);
  const productId = Number(
    (db.prepare(`SELECT id FROM products WHERE sku = 'SKU-1'`).get() as { id: number }).id
  );

  db.prepare(
    `INSERT INTO invoices (invoice_number, type, status, party_id, warehouse_id, invoice_date, created_at, updated_at)
     VALUES ('INV-1', 'sale', 'finalized', ?, ?, '2026-01-01', ?, ?)`
  ).run(partyId, wh1, NOW, NOW);
  const invoiceId = Number(
    (db.prepare(`SELECT id FROM invoices WHERE invoice_number = 'INV-1'`).get() as { id: number }).id
  );

  return { partyId, wh1, wh2, productId, invoiceId };
}

describe('Central feature registry', () => {
  it('defines all always-on and optional modules without overlap', () => {
    const alwaysKeys = new Set(ALWAYS_ON_FEATURES.map((f) => f.key));
    expect(alwaysKeys.has('products')).toBe(true);
    expect(alwaysKeys.has('stock')).toBe(true);
    expect(alwaysKeys.has('invoices')).toBe(true);
    expect(alwaysKeys.has('parties')).toBe(true);
    expect(alwaysKeys.has('treasury')).toBe(true);
    expect(alwaysKeys.has('users')).toBe(true);
    expect(alwaysKeys.has('backup')).toBe(true);

    expect(FEATURE_KEYS.length).toBe(OPTIONAL_FEATURES.length);
    for (const key of FEATURE_KEYS) {
      expect(alwaysKeys.has(key)).toBe(false);
    }
  });

  it('keeps sensible defaults and treats missing/empty/corrupt settings as all enabled (existing installs)', () => {
    expect(DEFAULT_FEATURES.checks).toBe(true);
    expect(DEFAULT_FEATURES.installments).toBe(true);
    expect(DEFAULT_FEATURES.proforma).toBe(true);
    expect(DEFAULT_FEATURES.serials).toBe(true);
    expect(DEFAULT_FEATURES.stockCounts).toBe(true);
    expect(DEFAULT_FEATURES.delivery).toBe(true);
    expect(DEFAULT_FEATURES.consignment).toBe(false);
    expect(DEFAULT_FEATURES.warehouses).toBe(false);
    expect(DEFAULT_FEATURES.barcodeLabels).toBe(false);
    expect(DEFAULT_FEATURES.smsReminders).toBe(false);
    expect(DEFAULT_FEATURES.accounting).toBe(false);

    expect(parseFeatureFlags(undefined)).toEqual({ ...ALL_FEATURES_ENABLED, consignment: false });
    expect(parseFeatureFlags(null)).toEqual({ ...ALL_FEATURES_ENABLED, consignment: false });
    expect(parseFeatureFlags('')).toEqual({ ...ALL_FEATURES_ENABLED, consignment: false });
    expect(parseFeatureFlags('not-json')).toEqual({ ...ALL_FEATURES_ENABLED, consignment: false });
    expect(parseFeatureFlags('[]')).toEqual({ ...ALL_FEATURES_ENABLED, consignment: false });
    expect(parseFeatureFlags(JSON.stringify({ accounting: false, consignment: true }))).toEqual({
      ...ALL_FEATURES_ENABLED,
      accounting: false,
      consignment: false,
    });
  });

  it('blocks enabling consignment via applyFeaturesUpdate', () => {
    const db = createInMemoryTestDb();
    expect(() => applyFeaturesUpdate(db, { consignment: true })).toThrow(/امانی/);
    expect(getEnabledFeatures(db).consignment).toBe(false);
    expect(() => assertFeatureEnabled('consignment', db)).toThrow(ModuleDisabledError);
  });

  it('ignores unknown keys in normalizeFeaturePatch', () => {
    const next = normalizeFeaturePatch(DEFAULT_FEATURES, {
      checks: false,
      ...({ products: false, bogus: true } as unknown as Record<string, boolean>),
    });
    expect(next.checks).toBe(false);
    expect('products' in next).toBe(false);
    expect('bogus' in next).toBe(false);
  });

  it('gates only module-owned reports', () => {
    const onlyCore = Object.fromEntries(FEATURE_KEYS.map((k) => [k, false])) as typeof ALL_FEATURES_ENABLED;
    expect(isReportFeatureEnabled('sales-by-product', onlyCore)).toBe(true);
    expect(isReportFeatureEnabled('inventory-value', onlyCore)).toBe(true);
    expect(isReportFeatureEnabled('journal', onlyCore)).toBe(false);
    expect(isReportFeatureEnabled('trial-balance', onlyCore)).toBe(false);
    expect(isReportFeatureEnabled('profit-loss', onlyCore)).toBe(false);
    expect(isReportFeatureEnabled('balance-sheet', onlyCore)).toBe(false);
    expect(isReportFeatureEnabled('checks-report', onlyCore)).toBe(false);
    expect(isReportFeatureEnabled('installments-report', onlyCore)).toBe(false);

    expect(isReportFeatureEnabled('journal', { ...onlyCore, accounting: true })).toBe(true);
    expect(isReportFeatureEnabled('checks-report', { ...onlyCore, checks: true })).toBe(true);
    expect(isReportFeatureEnabled('installments-report', { ...onlyCore, installments: true })).toBe(true);
  });
});

describe('Feature module rules against SQLite DB', () => {
  it('blocks disabling checks while an uncashed check exists and allows it after cashing without deleting data', () => {
    const db = createInMemoryTestDb();
    const { partyId } = seedBaseFixtures(db);

    db.prepare(
      `INSERT INTO checks (direction, check_number, bank_name, party_id, amount_rial, issue_date, due_date, status, created_at, updated_at)
       VALUES ('receivable', '1001', 'ملی', ?, 5000000, '2026-01-01', '2026-02-01', 'received', ?, ?)`
    ).run(partyId, NOW, NOW);

    let thrown: unknown = null;
    try {
      applyFeaturesUpdate(db, { checks: false });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(ModuleHasOpenItemsError);
    expect((thrown as ModuleHasOpenItemsError).status).toBe(409);
    expect((thrown as ModuleHasOpenItemsError).blockers[0]?.key).toBe('checks');
    expect((thrown as ModuleHasOpenItemsError).blockers[0]?.reason).toContain('چک');
    expect(getEnabledFeatures(db).checks).toBe(true);

    // Cash the check, then disabling succeeds and preserves the historical record
    db.prepare(`UPDATE checks SET status = 'cashed' WHERE check_number = '1001'`).run();
    const updated = applyFeaturesUpdate(db, { checks: false });
    expect(updated.features.checks).toBe(false);

    const remaining = db.prepare(`SELECT COUNT(*) as c FROM checks`).get() as { c: number };
    expect(remaining.c).toBe(1);

    // Calling assertFeatureEnabled now rejects with 403 MODULE_DISABLED
    expect(() => assertFeatureEnabled('checks', db)).toThrow(ModuleDisabledError);
    try {
      assertFeatureEnabled('checks', db);
    } catch (err) {
      expect((err as ModuleDisabledError).status).toBe(403);
      expect((err as ModuleDisabledError).code).toBe('MODULE_DISABLED');
    }
  });

  it('blocks disabling installments while an active plan exists and allows it after settling', () => {
    const db = createInMemoryTestDb();
    const { partyId, invoiceId } = seedBaseFixtures(db);

    db.prepare(
      `INSERT INTO installment_plans (invoice_id, party_id, principal_rial, installment_count, start_date, status, created_at)
       VALUES (?, ?, 12000000, 4, '2026-01-01', 'active', ?)`
    ).run(invoiceId, partyId, NOW);

    expect(() => applyFeaturesUpdate(db, { installments: false })).toThrow(ModuleHasOpenItemsError);

    db.prepare(`UPDATE installment_plans SET status = 'settled'`).run();
    const res = applyFeaturesUpdate(db, { installments: false });
    expect(res.features.installments).toBe(false);

    const count = db.prepare(`SELECT COUNT(*) as c FROM installment_plans`).get() as { c: number };
    expect(count.c).toBe(1);
  });

  it('blocks disabling delivery while undelivered orders exist and allows it after delivery', () => {
    const db = createInMemoryTestDb();
    const { partyId, invoiceId } = seedBaseFixtures(db);

    db.prepare(
      `INSERT INTO deliveries (invoice_id, party_id, status, created_at, updated_at)
       VALUES (?, ?, 'scheduled', ?, ?)`
    ).run(invoiceId, partyId, NOW, NOW);

    expect(() => applyFeaturesUpdate(db, { delivery: false })).toThrow(ModuleHasOpenItemsError);

    db.prepare(`UPDATE deliveries SET status = 'delivered'`).run();
    const res = applyFeaturesUpdate(db, { delivery: false });
    expect(res.features.delivery).toBe(false);

    const count = db.prepare(`SELECT COUNT(*) as c FROM deliveries`).get() as { c: number };
    expect(count.c).toBe(1);
  });

  it('blocks disabling warehouses when stock exists in more than one warehouse and allows it after consolidation', () => {
    const db = createInMemoryTestDb();
    const { wh1, wh2, productId } = seedBaseFixtures(db);

    db.prepare(
      `INSERT INTO stock_movements (product_id, warehouse_id, movement_type, quantity, movement_date, created_at)
       VALUES (?, ?, 'opening', 5, '2026-01-01', ?)`
    ).run(productId, wh1, NOW);
    db.prepare(
      `INSERT INTO stock_movements (product_id, warehouse_id, movement_type, quantity, movement_date, created_at)
       VALUES (?, ?, 'receipt', 3, '2026-01-01', ?)`
    ).run(productId, wh2, NOW);

    expect(() => applyFeaturesUpdate(db, { warehouses: false })).toThrow(ModuleHasOpenItemsError);

    // Transfer all stock from wh2 to wh1 so only 1 warehouse holds balance
    db.prepare(
      `INSERT INTO stock_movements (product_id, warehouse_id, movement_type, quantity, movement_date, created_at)
       VALUES (?, ?, 'transfer_out', -3, '2026-01-01', ?)`
    ).run(productId, wh2, NOW);
    db.prepare(
      `INSERT INTO stock_movements (product_id, warehouse_id, movement_type, quantity, movement_date, created_at)
       VALUES (?, ?, 'transfer_in', 3, '2026-01-01', ?)`
    ).run(productId, wh1, NOW);

    const res = applyFeaturesUpdate(db, { warehouses: false });
    expect(res.features.warehouses).toBe(false);

    const totalMovements = db.prepare(`SELECT COUNT(*) as c FROM stock_movements`).get() as { c: number };
    expect(totalMovements.c).toBe(4);
  });

  it('reports missing serials for in-stock units when serial tracking is enabled later', () => {
    const db = createInMemoryTestDb();
    const { wh1, productId } = seedBaseFixtures(db);

    // Start with serials disabled
    applyFeaturesUpdate(db, { serials: false });

    // Receive 4 units while serial tracking is off
    db.prepare(
      `INSERT INTO stock_movements (product_id, warehouse_id, movement_type, quantity, movement_date, created_at)
       VALUES (?, ?, 'opening', 4, '2026-01-01', ?)`
    ).run(productId, wh1, NOW);

    // Re-enable serials -> should prompt for the 4 in-stock units
    const res = applyFeaturesUpdate(db, { serials: true });
    expect(res.serialsNewlyEnabled).toBe(true);
    expect(res.missingSerials.length).toBe(1);
    expect(res.missingSerials[0]).toMatchObject({
      productId,
      warehouseId: wh1,
      stockQty: 4,
      serialCount: 0,
      missingQty: 4,
    });

    // Helper with includeUntracked=false excludes products not yet flagged tracks_serial=1
    expect(getProductsMissingSerials(db, false)).toHaveLength(0);
    expect(getProductsMissingSerials(db, true)).toHaveLength(1);
  });
});

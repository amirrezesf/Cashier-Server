import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  computeBulkPriceValue,
  type BulkPriceApplyResult,
  type BulkPriceLastResponse,
  type BulkPricePreviewResult,
  type BulkPriceUndoResult,
} from '../shared/bulkPrice.ts';
import type { Invoice, Product, Warehouse } from '../shared/types.ts';

describe('computeBulkPriceValue unit tests', () => {
  it('calculates percent increase/decrease and Toman rounding correctly', () => {
    // 100,000 Toman (1,000,000 Rial) + 12.3% = 1,123,000 Rial
    expect(
      computeBulkPriceValue(1_000_000, {
        mode: 'percent',
        direction: 'increase',
        value: 12.3,
        rounding: 'none',
      })
    ).toBe(1_123_000);

    // Nearest 1,000 Toman (10,000 Rial): 1,123,000 -> 1,120,000; 1,126,000 -> 1,130,000
    expect(
      computeBulkPriceValue(1_000_000, {
        mode: 'percent',
        direction: 'increase',
        value: 12.3,
        rounding: 'toman_1000',
      })
    ).toBe(1_120_000);
    expect(
      computeBulkPriceValue(1_000_000, {
        mode: 'percent',
        direction: 'increase',
        value: 12.6,
        rounding: 'toman_1000',
      })
    ).toBe(1_130_000);

    // Nearest 10,000 Toman (100,000 Rial): 1,149,000 -> 1,100,000; 1,150,000 -> 1,200,000
    expect(
      computeBulkPriceValue(1_000_000, {
        mode: 'percent',
        direction: 'increase',
        value: 14.9,
        rounding: 'toman_10000',
      })
    ).toBe(1_100_000);
    expect(
      computeBulkPriceValue(1_000_000, {
        mode: 'percent',
        direction: 'increase',
        value: 15,
        rounding: 'toman_10000',
      })
    ).toBe(1_200_000);
  });

  it('calculates fixed amount decrease and clamps negative prices to 0', () => {
    expect(
      computeBulkPriceValue(500_000, {
        mode: 'amount',
        direction: 'decrease',
        value: 125_000,
        rounding: 'toman_1000',
      })
    ).toBe(380_000);

    expect(
      computeBulkPriceValue(100_000, {
        mode: 'amount',
        direction: 'decrease',
        value: 250_000,
        rounding: 'none',
      })
    ).toBe(0);
  });
});

describe('Bulk price change API integration tests', () => {
  let tmpDir = '';
  let server: Server | null = null;
  let baseUrl = '';
  let adminCookie = '';
  let cashierCookie = '';
  let warehouseCookie = '';
  let accountantCookie = '';
  let closeDbFn: (() => void) | null = null;
  let dbRef: ReturnType<typeof import('../server/db/index.ts')['getDb']> | null = null;

  let parentCatId = 0;
  let childCatId = 0;
  let otherCatId = 0;
  let p1Id = 0;
  let p2Id = 0;
  let p3Id = 0;
  let wh1Id = 0;
  let cashBankId = 0;
  let custId = 0;
  let finalizedInvoiceId = 0;
  let finalizedInvoiceTotal = 0;
  let finalizedUnitPrice = 0;

  async function api<T>(
    urlPath: string,
    opts: { method?: string; body?: unknown; cookie?: string } = {}
  ): Promise<{ status: number; json: T; headers: Headers }> {
    const headers: Record<string, string> = { 'X-Requested-With': 'XMLHttpRequest' };
    if (opts.cookie) headers.Cookie = opts.cookie;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    const json = (text ? JSON.parse(text) : undefined) as T;
    return { status: res.status, json, headers: res.headers };
  }

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-bulk-price-'));
    process.env.DB_PATH = path.join(tmpDir, 'test.db');
    process.env.BACKUP_DIR = path.join(tmpDir, 'backups');
    process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');

    const express = (await import('express')).default;
    const cookieParser = (await import('cookie-parser')).default;
    const { ensureDirectories } = await import('../server/config.ts');
    const { getDb, closeDb } = await import('../server/db/index.ts');
    const { attachOptionalUser, verifyCsrf } = await import('../server/middleware/auth.ts');
    const { errorHandler } = await import('../server/middleware/errorHandler.ts');
    const { authRouter } = await import('../server/routes/auth.routes.ts');
    const { usersRouter } = await import('../server/routes/users.routes.ts');
    const { categoriesRouter } = await import('../server/routes/categories.routes.ts');
    const { warehousesRouter } = await import('../server/routes/warehouses.routes.ts');
    const { productsRouter } = await import('../server/routes/products.routes.ts');
    const { partiesRouter } = await import('../server/routes/parties.routes.ts');
    const { invoicesRouter } = await import('../server/routes/invoices.routes.ts');
    const { auditRouter } = await import('../server/routes/audit.routes.ts');
    const { DEFAULT_FEATURES } = await import('../shared/features.ts');

    closeDbFn = closeDb;
    ensureDirectories();
    dbRef = getDb();

    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use(cookieParser());
    app.use('/api', attachOptionalUser);
    app.use('/api', verifyCsrf);
    app.use('/api/auth', authRouter);
    app.use('/api/users', usersRouter);
    app.use('/api/categories', categoriesRouter);
    app.use('/api/warehouses', warehousesRouter);
    app.use('/api/products', productsRouter);
    app.use('/api/parties', partiesRouter);
    app.use('/api/invoices', invoicesRouter);
    app.use('/api/audit', auditRouter);
    app.use(errorHandler);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server!.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    // Setup admin
    const setup = await api('/api/auth/setup', {
      method: 'POST',
      body: {
        shopName: 'فروشگاه تست قیمت گروهی',
        username: 'admin',
        fullName: 'مدیر',
        password: 'AdminPassword123!',
        seedSampleData: false,
        features: { ...DEFAULT_FEATURES },
      },
    });
    expect(setup.status).toBe(201);
    adminCookie = (setup.headers.get('set-cookie') || '').split(';')[0];

    // Create non-admin users for RBAC checks
    for (const role of ['cashier', 'warehouse', 'accountant'] as const) {
      const u = await api('/api/users', {
        method: 'POST',
        cookie: adminCookie,
        body: {
          username: role,
          fullName: `کاربر ${role}`,
          password: 'UserPassword123!',
          role,
          isActive: true,
        },
      });
      expect(u.status).toBe(201);
      const login = await api('/api/auth/login', {
        method: 'POST',
        body: { username: role, password: 'UserPassword123!' },
      });
      expect(login.status).toBe(200);
      const c = (login.headers.get('set-cookie') || '').split(';')[0];
      if (role === 'cashier') cashierCookie = c;
      if (role === 'warehouse') warehouseCookie = c;
      if (role === 'accountant') accountantCookie = c;
    }

    // Categories: parent -> child, plus other
    const catParent = await api<{ id: number }>('/api/categories', {
      method: 'POST',
      cookie: adminCookie,
      body: { name: 'لوازم برقی' },
    });
    parentCatId = catParent.json.id;

    const catChild = await api<{ id: number }>('/api/categories', {
      method: 'POST',
      cookie: adminCookie,
      body: { name: 'جاروبرقی', parentId: parentCatId },
    });
    childCatId = catChild.json.id;

    const catOther = await api<{ id: number }>('/api/categories', {
      method: 'POST',
      cookie: adminCookie,
      body: { name: 'لوازم جانبی' },
    });
    otherCatId = catOther.json.id;

    // Create 3 products
    const p1 = await api<Product>('/api/products', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        sku: 'BP-1',
        name: 'جاروبرقی بوش ۱',
        categoryId: childCatId,
        brand: 'Bosch',
        retailPriceRial: 10_000_000,
        colleaguePriceRial: 9_000_000,
        installerPriceRial: 9_500_000,
      },
    });
    p1Id = p1.json.id;

    const p2 = await api<Product>('/api/products', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        sku: 'BP-2',
        name: 'جاروبرقی بوش ۲',
        categoryId: parentCatId,
        brand: 'Bosch',
        retailPriceRial: 12_340_000,
        colleaguePriceRial: 11_000_000,
        installerPriceRial: 11_500_000,
      },
    });
    p2Id = p2.json.id;

    const p3 = await api<Product>('/api/products', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        sku: 'BP-3',
        name: 'فیلتر سامسونگ',
        categoryId: otherCatId,
        brand: 'Samsung',
        retailPriceRial: 2_000_000,
        colleaguePriceRial: 1_800_000,
        installerPriceRial: 1_900_000,
      },
    });
    p3Id = p3.json.id;

    // Set avg_cost_rial on p1 to 8,500,000 and p2 to 9,000,000 (p3 stays 0)
    dbRef!.prepare('UPDATE products SET avg_cost_rial = ? WHERE id = ?').run(8_500_000, p1Id);
    dbRef!.prepare('UPDATE products SET avg_cost_rial = ? WHERE id = ?').run(9_000_000, p2Id);

    // Prepare stock & create a finalized sale invoice for p1 BEFORE bulk price changes
    const whRes = await api<{ items: Warehouse[] }>('/api/warehouses', { cookie: adminCookie });
    wh1Id = whRes.json.items[0].id;
    const cbRes = await api<Array<{ id: number }>>('/api/parties/cash-banks', { cookie: adminCookie });
    cashBankId = cbRes.json[0].id;
    const custRes = await api<{ id: number }>('/api/parties', {
      method: 'POST',
      cookie: adminCookie,
      body: { code: 'BP-CUST', type: 'customer', fullName: 'مشتری فاکتور قبلی', mobile: '09120001111', priceLevel: 'retail' },
    });
    custId = custRes.json.id;

    // Allow stock by inserting an opening movement for p1
    dbRef!.prepare(
      `INSERT INTO stock_movements (product_id, warehouse_id, movement_type, quantity, unit_cost_rial, movement_date, note, created_by, created_at)
       VALUES (?, ?, 'opening', 5, 8500000, '2026-12-29', 'موجودی اول دوره', 1, ?)`
    ).run(p1Id, wh1Id, new Date().toISOString());

    const inv = await api<Invoice>('/api/invoices', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        type: 'sale',
        partyId: custId,
        warehouseId: wh1Id,
        invoiceDate: '2026-12-29',
        taxRate: 0,
        items: [
          {
            productId: p1Id,
            quantity: 1,
            unitPriceRial: 10_000_000,
            discountType: 'amount',
            discountValue: 0,
          },
        ],
        settlements: [{ method: 'cash', amountRial: 10_000_000, cashBankId }],
        finalizeNow: true,
      },
    });
    expect(inv.status).toBe(201);
    expect(inv.json.status).toBe('finalized');
    finalizedInvoiceId = inv.json.id;
    finalizedInvoiceTotal = inv.json.totalRial;
    finalizedUnitPrice = inv.json.items![0].unitPriceRial;
  });

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    if (closeDbFn) closeDbFn();
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('enforces admin-only access on all bulk price endpoints', async () => {
    const sampleBody = {
      mode: 'percent',
      direction: 'increase',
      value: 10,
      rounding: 'none',
      targets: ['retail'],
    };

    // Unauthenticated -> 401
    expect((await api('/api/products/bulk-price/last')).status).toBe(401);

    // Non-admin roles -> 403
    for (const cookie of [cashierCookie, warehouseCookie, accountantCookie]) {
      expect((await api('/api/products/brands', { cookie })).status).toBe(403);
      expect((await api('/api/products/bulk-price/last', { cookie })).status).toBe(403);
      expect(
        (await api('/api/products/bulk-price/preview', { method: 'POST', cookie, body: sampleBody })).status
      ).toBe(403);
      expect(
        (await api('/api/products/bulk-price/apply', { method: 'POST', cookie, body: sampleBody })).status
      ).toBe(403);
      expect(
        (await api('/api/products/bulk-price/undo', { method: 'POST', cookie, body: {} })).status
      ).toBe(403);
    }
  });

  it('lists distinct brands and validates bad inputs', async () => {
    const brands = await api<{ items: string[] }>('/api/products/brands', { cookie: adminCookie });
    expect(brands.status).toBe(200);
    expect(brands.json.items).toEqual(['Bosch', 'Samsung']);

    const badDecrease = await api('/api/products/bulk-price/preview', {
      method: 'POST',
      cookie: adminCookie,
      body: { mode: 'percent', direction: 'decrease', value: 120, rounding: 'none', targets: ['retail'] },
    });
    expect(badDecrease.status).toBe(400);

    const noTargets = await api('/api/products/bulk-price/preview', {
      method: 'POST',
      cookie: adminCookie,
      body: { mode: 'percent', direction: 'increase', value: 10, rounding: 'none', targets: [] },
    });
    expect(noTargets.status).toBe(400);
  });

  it('previews category+brand filter (including subcategories) and flags below-cost warnings', async () => {
    const prev = await api<BulkPricePreviewResult>('/api/products/bulk-price/preview', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        mode: 'percent',
        direction: 'decrease',
        value: 20,
        rounding: 'toman_1000',
        targets: ['retail', 'colleague'],
        categoryId: parentCatId,
        brand: 'Bosch',
      },
    });
    expect(prev.status).toBe(200);
    expect(prev.json.totalCount).toBe(2); // p1 (child cat) and p2 (parent cat); p3 excluded
    expect(prev.json.changedCount).toBe(2);

    const row1 = prev.json.items.find((i) => i.productId === p1Id)!;
    // p1 retail: 10,000,000 * 0.8 = 8,000,000 (< avgCost 8,500,000) -> warning!
    expect(row1.newRetailPriceRial).toBe(8_000_000);
    expect(row1.retailBelowCost).toBe(true);
    // p1 colleague: 9,000,000 * 0.8 = 7,200,000 (< avgCost 8,500,000) -> warning!
    expect(row1.newColleaguePriceRial).toBe(7_200_000);
    expect(row1.colleagueBelowCost).toBe(true);
    // installer NOT targeted -> unchanged and NOT flagged
    expect(row1.newInstallerPriceRial).toBe(9_500_000);
    expect(row1.installerBelowCost).toBe(false);
    expect(row1.hasWarning).toBe(true);

    const row2 = prev.json.items.find((i) => i.productId === p2Id)!;
    // p2 retail: 12,340,000 * 0.8 = 9,872,000 -> rounded nearest 1,000 Toman = 9,870,000 (> avgCost 9,000,000)
    expect(row2.newRetailPriceRial).toBe(9_870_000);
    expect(row2.retailBelowCost).toBe(false);
    // p2 colleague: 11,000,000 * 0.8 = 8,800,000 (< avgCost 9,000,000) -> warning!
    expect(row2.newColleaguePriceRial).toBe(8_800_000);
    expect(row2.colleagueBelowCost).toBe(true);
    expect(prev.json.warningCount).toBe(2);
  });

  it('applies selected-product batch atomically, logs audit, leaves finalized invoice untouched, and undoes skipping modified products', async () => {
    const apply = await api<BulkPriceApplyResult>('/api/products/bulk-price/apply', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        mode: 'amount',
        direction: 'increase',
        value: 550_000, // 55,000 Toman
        rounding: 'toman_10000', // nearest 10,000 Toman = 100,000 Rial
        targets: ['retail', 'installer'],
        productIds: [p1Id, p3Id],
      },
    });
    expect(apply.status).toBe(201);
    expect(apply.json.affectedCount).toBe(2);
    const batchId = apply.json.batch.id;

    // Verify new prices:
    // p1 retail: 10,000,000 + 550,000 = 10,550,000 -> nearest 100,000 = 10,600,000
    // p1 colleague untouched: 9,000,000
    // p1 installer: 9,500,000 + 550,000 = 10,050,000 -> nearest 100,000 = 10,100,000
    const afterP1 = (await api<{ product: Product }>(`/api/products/${p1Id}`, { cookie: adminCookie })).json.product;
    expect(afterP1.retailPriceRial).toBe(10_600_000);
    expect(afterP1.colleaguePriceRial).toBe(9_000_000);
    expect(afterP1.installerPriceRial).toBe(10_100_000);

    // p3 retail: 2,000,000 + 550,000 = 2,550,000 -> 2,600,000
    const afterP3 = (await api<{ product: Product }>(`/api/products/${p3Id}`, { cookie: adminCookie })).json.product;
    expect(afterP3.retailPriceRial).toBe(2_600_000);
    expect(afterP3.colleaguePriceRial).toBe(1_800_000);
    expect(afterP3.installerPriceRial).toBe(2_500_000);

    // p2 untouched
    const afterP2 = (await api<{ product: Product }>(`/api/products/${p2Id}`, { cookie: adminCookie })).json.product;
    expect(afterP2.retailPriceRial).toBe(12_340_000);

    // Finalized invoice MUST NOT change
    const invAfter = await api<Invoice>(`/api/invoices/${finalizedInvoiceId}`, { cookie: adminCookie });
    expect(invAfter.json.totalRial).toBe(finalizedInvoiceTotal);
    expect(invAfter.json.items![0].unitPriceRial).toBe(finalizedUnitPrice);

    // Verify GET /api/products/bulk-price/last returns active batch
    const lastRes = await api<BulkPriceLastResponse>('/api/products/bulk-price/last', { cookie: adminCookie });
    expect(lastRes.json.lastActiveBatch?.id).toBe(batchId);

    // Verify audit log entry exists for bulk_price_update
    const auditApply = await api<{ items: Array<{ action: string; entityType: string; entityId: string }> }>(
      '/api/audit?entityType=bulk_price_batch&pageSize=10',
      { cookie: adminCookie }
    );
    expect(auditApply.json.items.some((e) => e.action === 'bulk_price_update' && e.entityId === String(batchId))).toBe(true);

    // Manually modify p3's price AFTER the batch so undo must SKIP p3
    const updP3 = await api(`/api/products/${p3Id}`, {
      method: 'PUT',
      cookie: adminCookie,
      body: {
        sku: 'BP-3',
        name: 'فیلتر سامسونگ',
        categoryId: otherCatId,
        brand: 'Samsung',
        retailPriceRial: 3_000_000,
        colleaguePriceRial: 1_800_000,
        installerPriceRial: 2_500_000,
      },
    });
    expect(updP3.status).toBe(200);

    // Stale batchId rejected with 409
    const staleUndo = await api('/api/products/bulk-price/undo', {
      method: 'POST',
      cookie: adminCookie,
      body: { batchId: batchId + 999 },
    });
    expect(staleUndo.status).toBe(409);

    // Undo last batch: p1 restored, p3 skipped and listed
    const undo = await api<BulkPriceUndoResult>('/api/products/bulk-price/undo', {
      method: 'POST',
      cookie: adminCookie,
      body: { batchId },
    });
    expect(undo.status).toBe(200);
    expect(undo.json.restoredCount).toBe(1);
    expect(undo.json.skippedCount).toBe(1);
    expect(undo.json.restored[0].productId).toBe(p1Id);
    expect(undo.json.skipped[0].productId).toBe(p3Id);
    expect(undo.json.skipped[0].currentRetailPriceRial).toBe(3_000_000);
    expect(undo.json.skipped[0].expectedRetailPriceRial).toBe(2_600_000);

    // Confirm DB state after undo
    const finalP1 = (await api<{ product: Product }>(`/api/products/${p1Id}`, { cookie: adminCookie })).json.product;
    expect(finalP1.retailPriceRial).toBe(10_000_000);
    expect(finalP1.installerPriceRial).toBe(9_500_000);
    const finalP3 = (await api<{ product: Product }>(`/api/products/${p3Id}`, { cookie: adminCookie })).json.product;
    expect(finalP3.retailPriceRial).toBe(3_000_000);

    // Undo audit log recorded
    const auditUndo = await api<{ items: Array<{ action: string; entityId: string }> }>(
      '/api/audit?entityType=bulk_price_batch&pageSize=10',
      { cookie: adminCookie }
    );
    expect(auditUndo.json.items.some((e) => e.action === 'bulk_price_undo' && e.entityId === String(batchId))).toBe(true);

    // Second undo attempt -> 404 (no active batch left)
    const undoAgain = await api('/api/products/bulk-price/undo', {
      method: 'POST',
      cookie: adminCookie,
      body: {},
    });
    expect(undoAgain.status).toBe(404);

    // Finalized invoice still untouched after undo
    const invFinal = await api<Invoice>(`/api/invoices/${finalizedInvoiceId}`, { cookie: adminCookie });
    expect(invFinal.json.totalRial).toBe(finalizedInvoiceTotal);
    expect(invFinal.json.items![0].unitPriceRial).toBe(finalizedUnitPrice);
  });
});

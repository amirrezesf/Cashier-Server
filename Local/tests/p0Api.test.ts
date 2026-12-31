import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { apiGet as ApiGetFn, apiRequest as ApiRequestFn } from '../client/src/lib/api.ts';
import type { Invoice, Party, Product, ReportResponse, Warehouse } from '../shared/types.ts';

// Compile-time guard check: assigning GET /api/warehouses result to Warehouse[] MUST fail tsc
// eslint-disable-next-line @typescript-eslint/no-unused-vars
async function _assertCompileTimeApiContract(req: typeof ApiRequestFn, get: typeof ApiGetFn) {
  // @ts-expect-error GET /api/warehouses returns { items: Warehouse[] }, not Warehouse[]
  const bad1: Warehouse[] = await req('/api/warehouses');
  // @ts-expect-error GET /api/warehouses?activeOnly=true returns { items: Warehouse[] }, not Warehouse[]
  const bad2: Warehouse[] = await req('/api/warehouses?activeOnly=true');
  // @ts-expect-error apiGet /api/warehouses returns { items: Warehouse[] }, not Warehouse[]
  const bad3: Warehouse[] = await get('/api/warehouses');
  // @ts-expect-error apiGet /api/warehouses?activeOnly=true returns { items: Warehouse[] }, not Warehouse[]
  const bad4: Warehouse[] = await get('/api/warehouses?activeOnly=true');
  const ok1: { items: Warehouse[] } = await req('/api/warehouses');
  const ok2: { items: Warehouse[] } = await get('/api/warehouses');
  const ok3: { items: Warehouse[] } = await get('/api/warehouses?activeOnly=true');
  void [bad1, bad2, bad3, bad4, ok1, ok2, ok3];
}

describe('P0 API integration tests (150+ products & parties, warehouses off/on, consignment blocked)', () => {
  let tmpDir = '';
  let server: Server | null = null;
  let baseUrl = '';
  let cookie = '';
  let closeDbFn: (() => void) | null = null;

  let wh1Id = 0;
  let wh2Id = 0;
  let cashBankId = 0;
  let prod155Id = 0;
  let prod156Id = 0;
  let cust151Id = 0;
  let supp152Id = 0;
  let inst153Id = 0;
  let bothInst154Id = 0;
  let initialProductCount = 0;
  let initialPartyCount = 0;

  async function api<T>(
    urlPath: string,
    opts: { method?: string; body?: unknown } = {}
  ): Promise<{ status: number; json: T }> {
    const headers: Record<string, string> = {
      'X-Requested-With': 'XMLHttpRequest',
    };
    if (cookie) headers.Cookie = cookie;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    const json = (text ? JSON.parse(text) : undefined) as T;
    return { status: res.status, json };
  }

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-p0-api-'));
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
    const { featuresRouter } = await import('../server/routes/features.routes.ts');
    const { warehousesRouter } = await import('../server/routes/warehouses.routes.ts');
    const { productsRouter } = await import('../server/routes/products.routes.ts');
    const { partiesRouter } = await import('../server/routes/parties.routes.ts');
    const { invoicesRouter } = await import('../server/routes/invoices.routes.ts');
    const { inventoryRouter } = await import('../server/routes/inventory.routes.ts');
    const { reportsRouter } = await import('../server/routes/reports.routes.ts');
    const { settingsRepo } = await import('../server/repositories/settings.repo.ts');
    const { DEFAULT_FEATURES } = await import('../shared/features.ts');

    closeDbFn = closeDb;
    ensureDirectories();
    const db = getDb();
    // Start with default features (warehouses: false, consignment: false)
    settingsRepo.setMany({ features: JSON.stringify({ ...DEFAULT_FEATURES }) }, db);

    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use(cookieParser());
    app.use('/api', attachOptionalUser);
    app.use('/api', verifyCsrf);
    app.use('/api/auth', authRouter);
    app.use('/api/features', featuresRouter);
    app.use('/api/warehouses', warehousesRouter);
    app.use('/api/products', productsRouter);
    app.use('/api/parties', partiesRouter);
    app.use('/api/invoices', invoicesRouter);
    app.use('/api/movements', inventoryRouter);
    app.use('/api/reports', reportsRouter);
    app.use(errorHandler);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server!.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    // Complete initial setup as admin
    const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        shopName: 'فروشگاه تست P0',
        displayCurrency: 'toman',
        username: 'admin',
        fullName: 'مدیر تست',
        password: 'TestPassword123!',
        features: { ...DEFAULT_FEATURES },
      }),
    });
    expect(setupRes.status).toBe(201);
    const rawCookie = setupRes.headers.get('set-cookie') || '';
    cookie = rawCookie.split(';')[0];

    // Grab default warehouse & cash bank
    const whRes = await api<{ items: Warehouse[] }>('/api/warehouses');
    expect(whRes.status).toBe(200);
    expect(Array.isArray(whRes.json)).toBe(false);
    expect(Array.isArray(whRes.json.items)).toBe(true);
    wh1Id = whRes.json.items[0].id;

    const cbRes = await api<Array<{ id: number; name: string }>>('/api/parties/cash-banks');
    expect(cbRes.status).toBe(200);
    expect(Array.isArray(cbRes.json)).toBe(true);
    cashBankId = cbRes.json[0].id;

    initialProductCount = (db.prepare('SELECT COUNT(*) as c FROM products').get() as { c: number }).c;
    initialPartyCount = (db.prepare('SELECT COUNT(*) as c FROM parties').get() as { c: number }).c;

    // Seed 160 products & 160 parties directly in SQLite for fast deterministic setup
    const now = new Date().toISOString();
    const insProduct = db.prepare(
      `INSERT INTO products (sku, name, retail_price_rial, colleague_price_rial, installer_price_rial, avg_cost_rial, last_cost_rial, tracks_serial, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)`
    );
    const insParty = db.prepare(
      `INSERT INTO parties (code, type, full_name, mobile, price_level, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
    );

    for (let i = 1; i <= 160; i++) {
      const sku = `P0-SKU-${String(i).padStart(3, '0')}`;
      const pName = `یخچال تست مدل ${i}`;
      insProduct.run(sku, pName, 100_000_000, 95_000_000, 97_000_000, 0, 0, now, now);

      const code = `P0-PTY-${String(i).padStart(3, '0')}`;
      const type =
        i === 152 ? 'supplier' : i === 153 ? 'installer' : i === 154 ? 'both' : 'customer';
      const label =
        i === 151
          ? `مشتری انتهایی ${i}`
          : i === 152
            ? `تأمین‌کننده انتهایی ${i}`
            : i === 153
              ? `نصاب انتهایی ${i}`
              : i === 154
                ? `نصاب و مشتری ${i}`
                : `مشتری معمولی ${i}`;
      const priceLevel = i === 151 ? 'colleague' : 'retail';
      insParty.run(code, type, label, `0912000${String(i).padStart(4, '0')}`, priceLevel, now, now);
    }

    prod155Id = (db.prepare(`SELECT id FROM products WHERE sku = 'P0-SKU-155'`).get() as { id: number }).id;
    prod156Id = (db.prepare(`SELECT id FROM products WHERE sku = 'P0-SKU-156'`).get() as { id: number }).id;
    cust151Id = (db.prepare(`SELECT id FROM parties WHERE code = 'P0-PTY-151'`).get() as { id: number }).id;
    supp152Id = (db.prepare(`SELECT id FROM parties WHERE code = 'P0-PTY-152'`).get() as { id: number }).id;
    inst153Id = (db.prepare(`SELECT id FROM parties WHERE code = 'P0-PTY-153'`).get() as { id: number }).id;
    bothInst154Id = (db.prepare(`SELECT id FROM parties WHERE code = 'P0-PTY-154'`).get() as { id: number }).id;
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (closeDbFn) closeDbFn();
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns { items } from /api/warehouses and finds records past 100 via server-side search', async () => {
    const wh = await api<{ items: Warehouse[] }>('/api/warehouses');
    expect(wh.status).toBe(200);
    expect(wh.json.items.length).toBeGreaterThan(0);

    // pageSize=200 must clamp to 100
    const clampedProds = await api<{ items: Product[]; total: number; pageSize: number }>(
      '/api/products?page=1&pageSize=200'
    );
    expect(clampedProds.json.total).toBe(initialProductCount + 160);
    expect(clampedProds.json.total).toBeGreaterThanOrEqual(160);
    expect(clampedProds.json.items.length).toBe(100);
    expect(clampedProds.json.pageSize).toBe(100);

    const clampedParties = await api<{ items: Party[]; total: number; pageSize: number }>(
      '/api/parties?page=1&pageSize=200'
    );
    expect(clampedParties.json.total).toBe(initialPartyCount + 160);
    expect(clampedParties.json.total).toBeGreaterThanOrEqual(160);
    expect(clampedParties.json.items.length).toBe(100);
    expect(clampedParties.json.pageSize).toBe(100);

    // Server-side search finds items past index 100
    const foundProd = await api<{ items: Product[] }>('/api/products?search=P0-SKU-155&pageSize=25');
    expect(foundProd.json.items.some((p) => p.id === prod155Id)).toBe(true);

    const foundCust = await api<{ items: Party[] }>(
      `/api/parties?search=${encodeURIComponent('مشتری انتهایی 151')}&pageSize=25`
    );
    expect(foundCust.json.items.some((p) => p.id === cust151Id)).toBe(true);

    const foundSupp = await api<{ items: Party[] }>(
      `/api/parties?type=supplier&search=${encodeURIComponent('152')}&pageSize=25`
    );
    expect(foundSupp.json.items.some((p) => p.id === supp152Id)).toBe(true);

    const foundInst = await api<{ items: Party[] }>(
      `/api/parties?type=installer&search=${encodeURIComponent('153')}&pageSize=25`
    );
    expect(foundInst.json.items.some((p) => p.id === inst153Id)).toBe(true);

    const foundBothInst = await api<{ items: Party[] }>(
      `/api/parties?type=installer&search=${encodeURIComponent('154')}&pageSize=25`
    );
    expect(foundBothInst.json.items.some((p) => p.id === bothInst154Id)).toBe(true);
  });

  it('keeps consignment disabled, blocks enabling it, and rejects consignment invoices & movements', async () => {
    const featRes = await api<{ features: Record<string, boolean> }>('/api/features');
    expect(featRes.status).toBe(200);
    expect(featRes.json.features.consignment).toBe(false);

    const enableAttempt = await api<{ error: string; code: string }>('/api/features', {
      method: 'PUT',
      body: { consignment: true },
    });
    expect(enableAttempt.status).toBe(400);
    expect(enableAttempt.json.code).toBe('FEATURE_UNAVAILABLE');

    const invAttempt = await api<{ code: string }>('/api/invoices', {
      method: 'POST',
      body: {
        type: 'consignment',
        partyId: cust151Id,
        warehouseId: wh1Id,
        invoiceDate: '2026-12-29',
        items: [{ productId: prod155Id, quantity: 1, unitPriceRial: 100_000_000 }],
        settlements: [],
        finalizeNow: false,
      },
    });
    expect(invAttempt.status).toBe(403);
    expect(invAttempt.json.code).toBe('MODULE_DISABLED');

    const mvAttempt = await api<{ code: string }>('/api/movements', {
      method: 'POST',
      body: {
        productId: prod155Id,
        warehouseId: wh1Id,
        movementType: 'consignment_out',
        quantity: 1,
        movementDate: '2026-12-29',
      },
    });
    expect(mvAttempt.status).toBe(403);
    expect(mvAttempt.json.code).toBe('MODULE_DISABLED');
  });

  it('completes purchase invoice, POS sale and warehouse-filtered report with multi-warehouse OFF', async () => {
    const featOff = await api<{ features: Record<string, boolean> }>('/api/features');
    expect(featOff.json.features.warehouses).toBe(false);

    // Purchase 5 units of product #155 from supplier #152
    const purchase = await api<Invoice>('/api/invoices', {
      method: 'POST',
      body: {
        type: 'purchase',
        partyId: supp152Id,
        warehouseId: wh1Id,
        invoiceDate: '2026-12-29',
        taxRate: 0,
        items: [
          {
            productId: prod155Id,
            quantity: 5,
            unitPriceRial: 80_000_000,
            discountType: 'amount',
            discountValue: 0,
          },
        ],
        settlements: [
          {
            method: 'cash',
            amountRial: 400_000_000,
            cashBankId,
          },
        ],
        finalizeNow: true,
      },
    });
    expect(purchase.status).toBe(201);
    expect(purchase.json.status).toBe('finalized');

    // POS Sale: 2 units of product #155 to customer #151 (colleague price)
    const sale = await api<Invoice>('/api/invoices', {
      method: 'POST',
      body: {
        type: 'sale',
        partyId: cust151Id,
        warehouseId: wh1Id,
        priceLevel: 'colleague',
        invoiceDate: '2026-12-29',
        taxRate: 0,
        items: [
          {
            productId: prod155Id,
            quantity: 2,
            unitPriceRial: 95_000_000,
            discountType: 'amount',
            discountValue: 0,
          },
        ],
        settlements: [
          {
            method: 'card',
            amountRial: 190_000_000,
            cashBankId,
          },
        ],
        finalizeNow: true,
      },
    });
    expect(sale.status).toBe(201);
    expect(sale.json.status).toBe('finalized');

    // Warehouse-filtered inventory-value & stock-card reports
    const invReport = await api<ReportResponse>(
      `/api/reports/inventory-value?warehouseId=${wh1Id}`
    );
    expect(invReport.status).toBe(200);
    const p155Row = invReport.json.rows.find((r) => r.sku === 'P0-SKU-155');
    expect(p155Row).toBeDefined();
    expect(Number(p155Row!.qty ?? p155Row!.stockQty ?? p155Row!.stock)).toBe(3);

    const card = await api<ReportResponse>(
      `/api/reports/stock-card?warehouseId=${wh1Id}&productId=${prod155Id}`
    );
    expect(card.status).toBe(200);
    expect(card.json.rows.length).toBeGreaterThanOrEqual(2);
  });

  it('completes purchase invoice, POS sale and warehouse-filtered report with multi-warehouse ON', async () => {
    const enableWh = await api<{ features: Record<string, boolean> }>('/api/features', {
      method: 'PUT',
      body: { warehouses: true },
    });
    expect(enableWh.status).toBe(200);
    expect(enableWh.json.features.warehouses).toBe(true);

    const createdWh = await api<Warehouse>('/api/warehouses', {
      method: 'POST',
      body: {
        name: 'انبار دوم تست',
        code: 'WH-TEST-2',
        type: 'storage',
        address: 'خیابان تست',
        isActive: true,
      },
    });
    expect(createdWh.status).toBe(201);
    wh2Id = createdWh.json.id;

    // Purchase 4 units of product #156 into wh2 from supplier #152
    const purchase2 = await api<Invoice>('/api/invoices', {
      method: 'POST',
      body: {
        type: 'purchase',
        partyId: supp152Id,
        warehouseId: wh2Id,
        invoiceDate: '2026-12-29',
        taxRate: 0,
        items: [
          {
            productId: prod156Id,
            quantity: 4,
            unitPriceRial: 70_000_000,
            discountType: 'amount',
            discountValue: 0,
          },
        ],
        settlements: [
          {
            method: 'cash',
            amountRial: 280_000_000,
            cashBankId,
          },
        ],
        finalizeNow: true,
      },
    });
    expect(purchase2.status).toBe(201);

    // POS Sale: 1 unit of product #156 from wh2 to customer #151
    const sale2 = await api<Invoice>('/api/invoices', {
      method: 'POST',
      body: {
        type: 'sale',
        partyId: cust151Id,
        warehouseId: wh2Id,
        priceLevel: 'retail',
        invoiceDate: '2026-12-29',
        taxRate: 0,
        items: [
          {
            productId: prod156Id,
            quantity: 1,
            unitPriceRial: 100_000_000,
            discountType: 'amount',
            discountValue: 0,
          },
        ],
        settlements: [
          {
            method: 'cash',
            amountRial: 100_000_000,
            cashBankId,
          },
        ],
        finalizeNow: true,
      },
    });
    expect(sale2.status).toBe(201);

    // Confirm wh2 has 3 units of P0-SKU-156 and wh1 does NOT have P0-SKU-156
    const repWh2 = await api<ReportResponse>(
      `/api/reports/inventory-value?warehouseId=${wh2Id}`
    );
    expect(repWh2.status).toBe(200);
    const p156Wh2 = repWh2.json.rows.find((r) => r.sku === 'P0-SKU-156');
    expect(p156Wh2).toBeDefined();
    expect(Number(p156Wh2!.qty ?? p156Wh2!.stockQty ?? p156Wh2!.stock)).toBe(3);

    const repWh1 = await api<ReportResponse>(
      `/api/reports/inventory-value?warehouseId=${wh1Id}`
    );
    expect(repWh1.status).toBe(200);
    const p156Wh1 = repWh1.json.rows.find((r) => r.sku === 'P0-SKU-156');
    expect(p156Wh1).toBeUndefined();
    const p155Wh1 = repWh1.json.rows.find((r) => r.sku === 'P0-SKU-155');
    expect(p155Wh1).toBeDefined();
    expect(Number(p155Wh1!.qty ?? p155Wh1!.stockQty ?? p155Wh1!.stock)).toBe(3);
  });
});

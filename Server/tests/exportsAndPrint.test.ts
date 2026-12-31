import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formatJalali } from '../shared/jalali.ts';
import type { CheckRecord, ReportResponse } from '../shared/types.ts';

const PROD_DB_PATH = path.resolve(process.cwd(), 'data', 'shop.db');

function snapshotProdDb(): { exists: boolean; size: number; mtimeMs: number } {
  if (!fs.existsSync(PROD_DB_PATH)) {
    return { exists: false, size: 0, mtimeMs: 0 };
  }
  const st = fs.statSync(PROD_DB_PATH);
  return { exists: true, size: st.size, mtimeMs: st.mtimeMs };
}

describe('Party statement & checks Excel export and print-data tests', () => {
  const prodDbBefore = snapshotProdDb();

  let tmpDir = '';
  let server: Server | null = null;
  let baseUrl = '';
  let adminCookie = '';
  let accountantCookie = '';
  let cashierCookie = '';
  let warehouseCookie = '';
  let closeDbFn: (() => void) | null = null;
  let dbRef: ReturnType<typeof import('../server/db/index.ts')['getDb']> | null = null;

  const SHOP_NAME = 'فروشگاه لوازم خانگی تست چاپ';
  let displayCurrency: 'rial' | 'toman' = 'toman';
  let div = 10;

  let partyId = 0;
  let otherPartyId = 0;
  let warehouseId = 0;
  let cashBankId = 0;
  let adminId = 0;

  const FROM_DATE = '2025-02-01';
  const TO_DATE = '2025-03-15';
  const OPENING_BASE_RIAL = 5_000_000;
  const PRIOR_INV_RIAL = 3_000_000;
  const PRIOR_PAY_RIAL = 1_000_000;
  const EXPECTED_OPENING_RIAL = OPENING_BASE_RIAL + PRIOR_INV_RIAL - PRIOR_PAY_RIAL; // 7,000,000

  let expectedPeriodDebit = 0;
  let expectedPeriodCredit = 0;
  let expectedClosing = EXPECTED_OPENING_RIAL;
  const IN_RANGE_TX_COUNT = 125; // 75 invoices + 50 standalone payments (> 100)

  let receivableTotal = 0;
  let receivableSumRial = 0;
  let bouncedFebCount = 0;
  let bouncedFebSumRial = 0;
  let payableTotal = 0;

  async function apiJson<T>(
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

  async function apiBuffer(
    urlPath: string,
    cookie?: string
  ): Promise<{ status: number; buffer: Buffer; headers: Headers }> {
    const headers: Record<string, string> = { 'X-Requested-With': 'XMLHttpRequest' };
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(`${baseUrl}${urlPath}`, { method: 'GET', headers });
    const ab = await res.arrayBuffer();
    return { status: res.status, buffer: Buffer.from(ab), headers: res.headers };
  }

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-exports-print-'));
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
    const { reportsRouter } = await import('../server/routes/reports.routes.ts');
    const { checksRouter } = await import('../server/routes/checks.routes.ts');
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
    app.use('/api/reports', reportsRouter);
    app.use('/api/checks', checksRouter);
    app.use(errorHandler);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server!.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    // Setup admin against temp DB
    const setup = await apiJson<{ user: { id: number }; settings: { displayCurrency: 'rial' | 'toman' } }>(
      '/api/auth/setup',
      {
        method: 'POST',
        body: {
          shopName: SHOP_NAME,
          username: 'admin',
          fullName: 'مدیر تست',
          password: 'AdminPassword123!',
          seedSampleData: false,
          features: { ...DEFAULT_FEATURES },
        },
      }
    );
    expect(setup.status).toBe(201);
    adminCookie = (setup.headers.get('set-cookie') || '').split(';')[0];
    adminId = setup.json.user.id;
    displayCurrency = setup.json.settings.displayCurrency;
    div = displayCurrency === 'toman' ? 10 : 1;

    // Create role users
    for (const role of ['accountant', 'cashier', 'warehouse'] as const) {
      const u = await apiJson('/api/users', {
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
      const login = await apiJson('/api/auth/login', {
        method: 'POST',
        body: { username: role, password: 'UserPassword123!' },
      });
      expect(login.status).toBe(200);
      const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
      if (role === 'accountant') accountantCookie = cookie;
      if (role === 'cashier') cashierCookie = cookie;
      if (role === 'warehouse') warehouseCookie = cookie;
    }

    // Seed temp DB directly for high-volume deterministic assertions
    const db = dbRef!;
    const now = new Date().toISOString();

    const whRow = db.prepare('SELECT id FROM warehouses ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined;
    if (whRow) {
      warehouseId = whRow.id;
    } else {
      warehouseId = Number(
        db
          .prepare("INSERT INTO warehouses (code, name, is_default, is_active, created_at) VALUES ('WH-T', 'انبار تست', 1, 1, ?)")
          .run(now).lastInsertRowid
      );
    }

    const cbRow = db.prepare('SELECT id FROM cash_banks ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined;
    if (cbRow) {
      cashBankId = cbRow.id;
    } else {
      cashBankId = Number(
        db
          .prepare("INSERT INTO cash_banks (name, type, opening_balance_rial, is_active, created_at) VALUES ('صندوق تست', 'cash', 0, 1, ?)")
          .run(now).lastInsertRowid
      );
    }

    partyId = Number(
      db
        .prepare(
          `INSERT INTO parties (code, type, full_name, mobile, opening_balance_rial, is_active, created_at, updated_at)
           VALUES ('P-100', 'customer', 'مشتری پرگردش تست', '09120001111', ?, 1, ?, ?)`
        )
        .run(OPENING_BASE_RIAL, now, now).lastInsertRowid
    );

    otherPartyId = Number(
      db
        .prepare(
          `INSERT INTO parties (code, type, full_name, mobile, opening_balance_rial, is_active, created_at, updated_at)
           VALUES ('P-200', 'supplier', 'تأمین‌کننده تست', '09120002222', 0, 1, ?, ?)`
        )
        .run(now, now).lastInsertRowid
    );

    const insertInv = db.prepare(
      `INSERT INTO invoices (
        invoice_number, type, status, party_id, warehouse_id, invoice_date,
        total_rial, paid_rial, on_account_rial, is_reversal, note, created_by, created_at, updated_at
      ) VALUES (?, ?, 'finalized', ?, ?, ?, ?, 0, ?, 0, ?, ?, ?, ?)`
    );

    const insertPay = db.prepare(
      `INSERT INTO payments (
        party_id, invoice_id, cash_bank_id, direction, method, amount_rial,
        payment_date, reference_no, note, created_by, created_at
      ) VALUES (?, NULL, ?, ?, 'cash', ?, ?, ?, ?, ?, ?)`
    );

    // Pre-range invoice & payment (before FROM_DATE = 2025-02-01)
    insertInv.run('INV-PRE-1', 'sale', partyId, warehouseId, '2025-01-10', PRIOR_INV_RIAL, PRIOR_INV_RIAL, 'فاکتور قبل از دوره', adminId, now, now);
    insertPay.run(partyId, cashBankId, 'in', PRIOR_PAY_RIAL, '2025-01-20', 'PAY-PRE-1', 'دریافت قبل از دوره', adminId, now);

    // 75 in-range sale invoices
    for (let i = 1; i <= 75; i++) {
      const dayOffset = (i - 1) % 28; // Feb 1..28
      const dt = `2025-02-${String(dayOffset + 1).padStart(2, '0')}`;
      const amt = i * 100_000;
      const note = i === 1 ? '=SUM(1,2) تست فرمول' : `فاکتور فروش شماره ${i}`;
      insertInv.run(`INV-IN-${String(i).padStart(3, '0')}`, 'sale', partyId, warehouseId, dt, amt, amt, note, adminId, now, now);
      expectedPeriodDebit += amt;
    }

    // 50 in-range standalone payments (in)
    for (let i = 1; i <= 50; i++) {
      const dayOffset = (i - 1) % 14; // Mar 1..14
      const dt = `2025-03-${String(dayOffset + 1).padStart(2, '0')}`;
      const amt = i * 50_000;
      insertPay.run(partyId, cashBankId, 'in', amt, dt, `PAY-IN-${String(i).padStart(3, '0')}`, `دریافت نقدی ${i}`, adminId, now);
      expectedPeriodCredit += amt;
    }

    // Post-range invoice (after TO_DATE = 2025-03-15) — must NOT be included
    insertInv.run('INV-POST-1', 'sale', partyId, warehouseId, '2025-04-01', 99_000_000, 99_000_000, 'فاکتور بعد از دوره', adminId, now, now);

    expectedClosing = EXPECTED_OPENING_RIAL + expectedPeriodDebit - expectedPeriodCredit;

    // Seed 135 checks (115 receivable + 20 payable)
    const insertCheck = db.prepare(
      `INSERT INTO checks (
        direction, sayad_id, check_number, bank_name, branch, owner_name,
        party_id, amount_rial, issue_date, due_date, status, note, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const recStatuses = ['received', 'cashed', 'bounced'] as const;
    for (let i = 1; i <= 115; i++) {
      const status = recStatuses[(i - 1) % recStatuses.length];
      const month = i <= 40 ? '01' : i <= 90 ? '02' : '03';
      const day = String(((i - 1) % 25) + 1).padStart(2, '0');
      const dueDate = `2025-${month}-${day}`;
      const amt = 1_000_000 + i * 10_000;
      const ownerName = i === 1 ? '=SUM(A1:A2)' : `صاحب حساب ${i}`;
      const note = i === 1 ? '+cmd|test' : i === 2 ? 'کلمه-کلیدی-خاص' : `یادداشت ${i}`;
      insertCheck.run(
        'receivable',
        `123456789012${String(i).padStart(4, '0')}`,
        `REC-${String(i).padStart(4, '0')}`,
        'ملی',
        'مرکزی',
        ownerName,
        partyId,
        amt,
        '2025-01-01',
        dueDate,
        status,
        note,
        adminId,
        now,
        now
      );
      receivableTotal++;
      receivableSumRial += amt;
      if (status === 'bounced' && dueDate >= '2025-02-01' && dueDate <= '2025-02-28') {
        bouncedFebCount++;
        bouncedFebSumRial += amt;
      }
    }

    for (let i = 1; i <= 20; i++) {
      const status = i % 2 === 0 ? 'cleared' : 'issued';
      insertCheck.run(
        'payable',
        `987654321098${String(i).padStart(4, '0')}`,
        `PAY-${String(i).padStart(4, '0')}`,
        'ملت',
        'شعبه دو',
        'فروشگاه تست',
        otherPartyId,
        2_500_000,
        '2025-01-05',
        `2025-02-${String((i % 20) + 1).padStart(2, '0')}`,
        status,
        `چک پرداختی ${i}`,
        adminId,
        now,
        now
      );
      payableTotal++;
    }
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (closeDbFn) closeDbFn();
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    // Guarantee data/shop.db was never touched by tests
    const prodDbAfter = snapshotProdDb();
    expect(prodDbAfter).toEqual(prodDbBefore);
  });

  it('computes party statement opening balance, all 125+ in-range rows, running balance, and closing balance accurately', async () => {
    const res = await apiJson<ReportResponse>(
      `/api/reports/party-statement?partyId=${partyId}&fromDate=${FROM_DATE}&toDate=${TO_DATE}`,
      { cookie: accountantCookie }
    );
    expect(res.status).toBe(200);
    const report = res.json;

    // 1 opening row + 125 in-range transactions (pre-range folded into opening, post-range excluded)
    expect(report.rows.length).toBe(1 + IN_RANGE_TX_COUNT);
    expect(report.rows[0].date).toBe('اول دوره');
    expect(report.rows[0].doc).toBe('OPEN');
    expect(report.rows[0].balanceRial).toBe(EXPECTED_OPENING_RIAL);

    // Subtitle contains Jalali range
    expect(report.subtitle).toContain(formatJalali(FROM_DATE));
    expect(report.subtitle).toContain(formatJalali(TO_DATE));

    // Verify running balance invariant across every single row
    let running = EXPECTED_OPENING_RIAL;
    for (let i = 1; i < report.rows.length; i++) {
      const r = report.rows[i];
      running += Number(r.debitRial) - Number(r.creditRial);
      expect(r.balanceRial).toBe(running);
      expect(String(r.doc)).not.toBe('INV-PRE-1');
      expect(String(r.doc)).not.toBe('PAY-PRE-1');
      expect(String(r.doc)).not.toBe('INV-POST-1');
    }

    expect(running).toBe(expectedClosing);
    expect(report.totals?.balanceRial).toBe(expectedClosing);
    expect(report.totals?.debitRial).toBe(EXPECTED_OPENING_RIAL + expectedPeriodDebit);
    expect(report.totals?.creditRial).toBe(expectedPeriodCredit);
    expect(report.summary?.length).toBe(4);
    expect(report.summary?.[0].value).toBe(EXPECTED_OPENING_RIAL);
    expect(report.summary?.[3].value).toBe(expectedClosing);
  });

  it('exports party statement to RTL A4 Excel with repeated header, opening balance, all 125+ rows, closing balance, and formula guard', async () => {
    const res = await apiBuffer(
      `/api/reports/party-statement/export?partyId=${partyId}&fromDate=${FROM_DATE}&toDate=${TO_DATE}`,
      accountantCookie
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('spreadsheetml.sheet');

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.buffer as unknown as Parameters<ExcelJS.Xlsx['load']>[0]);
    const ws = wb.worksheets[0];
    expect(ws).toBeDefined();
    expect(ws.views[0]?.rightToLeft).toBe(true);
    expect(ws.pageSetup.paperSize).toBe(9); // A4
    expect(ws.pageSetup.printTitlesRow).toMatch(/^\d+:\d+$/);

    // Header banner includes shop name and Jalali date range
    expect(String(ws.getRow(1).getCell(1).value)).toContain(SHOP_NAME);
    expect(String(ws.getRow(2).getCell(1).value)).toContain(formatJalali(FROM_DATE));
    expect(String(ws.getRow(2).getCell(1).value)).toContain(formatJalali(TO_DATE));

    const headerRowNum = Number(String(ws.pageSetup.printTitlesRow).split(':')[0]);
    const firstDataRowNum = headerRowNum + 1;
    const totalRowNum = firstDataRowNum + 1 + IN_RANGE_TX_COUNT;

    // Opening row
    expect(ws.getRow(firstDataRowNum).getCell(1).value).toBe('اول دوره');
    expect(ws.getRow(firstDataRowNum).getCell(6).value).toBe(Math.round(EXPECTED_OPENING_RIAL / div));

    // Formula neutralization check on INV-IN-001
    let foundNeutralizedFormula = false;
    for (let r = firstDataRowNum; r < totalRowNum; r++) {
      const desc = String(ws.getRow(r).getCell(3).value ?? '');
      if (desc.includes('تست فرمول')) {
        expect(desc.startsWith("'=SUM")).toBe(true);
        foundNeutralizedFormula = true;
      }
    }
    expect(foundNeutralizedFormula).toBe(true);

    // Totals / closing balance row includes ALL 125+ transactions
    expect(ws.getRow(totalRowNum).getCell(1).value).toBe('جمع کل');
    expect(ws.getRow(totalRowNum).getCell(6).value).toBe(Math.round(expectedClosing / div));
  });

  it('keeps paginated /api/checks capped at 100 while /api/checks/print-data and /export return ALL 115+ matching checks', async () => {
    // Paginated endpoint still clamps to 100
    const paged = await apiJson<{ items: CheckRecord[]; total: number }>(
      '/api/checks?direction=receivable&page=1&pageSize=200',
      { cookie: cashierCookie }
    );
    expect(paged.status).toBe(200);
    expect(paged.json.total).toBe(receivableTotal);
    expect(paged.json.items.length).toBe(100);

    // Unpaginated print-data returns ALL 115 receivable checks
    const allRec = await apiJson<{ items: CheckRecord[]; total: number; totalAmountRial: number }>(
      '/api/checks/print-data?direction=receivable',
      { cookie: cashierCookie }
    );
    expect(allRec.status).toBe(200);
    expect(allRec.json.total).toBe(receivableTotal);
    expect(allRec.json.items.length).toBe(receivableTotal);
    expect(allRec.json.totalAmountRial).toBe(receivableSumRial);

    // Filtered print-data: bounced receivable checks in Feb 2025
    const filtered = await apiJson<{ items: CheckRecord[]; total: number; totalAmountRial: number }>(
      '/api/checks/print-data?direction=receivable&status=bounced&fromDueDate=2025-02-01&toDueDate=2025-02-28',
      { cookie: accountantCookie }
    );
    expect(filtered.status).toBe(200);
    expect(filtered.json.total).toBe(bouncedFebCount);
    expect(filtered.json.totalAmountRial).toBe(bouncedFebSumRial);
    expect(filtered.json.items.every((c) => c.status === 'bounced' && c.dueDate >= '2025-02-01' && c.dueDate <= '2025-02-28')).toBe(true);

    // Filtered print-data: payable direction
    const payRes = await apiJson<{ items: CheckRecord[]; total: number; totalAmountRial: number }>(
      '/api/checks/print-data?direction=payable',
      { cookie: adminCookie }
    );
    expect(payRes.status).toBe(200);
    expect(payRes.json.total).toBe(payableTotal);

    // Export ALL receivable checks to Excel and verify RTL, A4, repeated header, totals, and formula guard
    const xlsxRes = await apiBuffer('/api/checks/export?direction=receivable', cashierCookie);
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers.get('content-type')).toContain('spreadsheetml.sheet');

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxRes.buffer as unknown as Parameters<ExcelJS.Xlsx['load']>[0]);
    const ws = wb.worksheets[0];
    expect(ws.views[0]?.rightToLeft).toBe(true);
    expect(ws.pageSetup.paperSize).toBe(9);
    expect(ws.pageSetup.printTitlesRow).toMatch(/^\d+:\d+$/);
    expect(String(ws.getRow(1).getCell(1).value)).toContain(SHOP_NAME);

    const headerRowNum = Number(String(ws.pageSetup.printTitlesRow).split(':')[0]);
    const firstDataRowNum = headerRowNum + 1;
    const totalRowNum = firstDataRowNum + receivableTotal;

    // Verify formula neutralization on REC-0001
    let foundFormulaRow = false;
    for (let r = firstDataRowNum; r < totalRowNum; r++) {
      const chkNo = String(ws.getRow(r).getCell(3).value ?? '');
      if (chkNo === 'REC-0001') {
        expect(String(ws.getRow(r).getCell(7).value)).toBe("'=SUM(A1:A2)");
        expect(String(ws.getRow(r).getCell(14).value)).toBe("'+cmd|test");
        foundFormulaRow = true;
      }
    }
    expect(foundFormulaRow).toBe(true);

    // Verify totals row matches ALL 115 rows
    expect(ws.getRow(totalRowNum).getCell(2).value).toBe('جمع کل');
    expect(ws.getRow(totalRowNum).getCell(12).value).toBe(`${receivableTotal} فقره`);
    expect(ws.getRow(totalRowNum).getCell(13).value).toBe(Math.round(receivableSumRial / div));

    // Export filtered Excel (bounced in Feb 2025) and confirm row count & filter label
    const filteredXlsx = await apiBuffer(
      '/api/checks/export?direction=receivable&status=bounced&fromDueDate=2025-02-01&toDueDate=2025-02-28',
      accountantCookie
    );
    expect(filteredXlsx.status).toBe(200);
    const wb2 = new ExcelJS.Workbook();
    await wb2.xlsx.load(filteredXlsx.buffer as unknown as Parameters<ExcelJS.Xlsx['load']>[0]);
    const ws2 = wb2.worksheets[0];
    expect(String(ws2.getRow(2).getCell(1).value)).toContain('برگشت‌خورده');
    expect(String(ws2.getRow(2).getCell(1).value)).toContain(formatJalali('2025-02-01'));
    const h2 = Number(String(ws2.pageSetup.printTitlesRow).split(':')[0]);
    const t2 = h2 + 1 + bouncedFebCount;
    expect(ws2.getRow(t2).getCell(12).value).toBe(`${bouncedFebCount} فقره`);
    expect(ws2.getRow(t2).getCell(13).value).toBe(Math.round(bouncedFebSumRial / div));
  });

  it('enforces authentication, role checks, and query parameter validation on export and print endpoints', async () => {
    // Unauthenticated -> 401
    expect((await apiBuffer('/api/checks/export')).status).toBe(401);
    expect((await apiJson('/api/checks/print-data')).status).toBe(401);
    expect((await apiBuffer(`/api/reports/party-statement/export?partyId=${partyId}`)).status).toBe(401);

    // Warehouse role -> 403
    expect((await apiBuffer('/api/checks/export', warehouseCookie)).status).toBe(403);
    expect((await apiJson('/api/checks/print-data', { cookie: warehouseCookie })).status).toBe(403);
    expect((await apiBuffer(`/api/reports/party-statement/export?partyId=${partyId}`, warehouseCookie)).status).toBe(403);

    // Invalid query parameters -> 400
    expect((await apiBuffer('/api/checks/export?fromDueDate=not-a-date', adminCookie)).status).toBe(400);
    expect((await apiJson('/api/checks/print-data?status=invalid_status', { cookie: adminCookie })).status).toBe(400);
    expect((await apiJson('/api/checks/print-data?direction=sideways', { cookie: adminCookie })).status).toBe(400);
  });
});

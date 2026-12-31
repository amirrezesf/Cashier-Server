import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { AuthUser, InvoiceSettlement } from '../shared/types.ts';

function makeSettlement(
  partial: Pick<InvoiceSettlement, 'method' | 'amountRial'> & Partial<InvoiceSettlement>
): InvoiceSettlement {
  return {
    cashBankId: null,
    referenceNo: '',
    checkNumber: '',
    sayadId: '',
    bankName: '',
    dueDate: null,
    installmentCount: 0,
    note: '',
    ...partial,
  };
}

const PROD_DB_PATH = path.resolve(process.cwd(), 'data', 'shop.db');

function snapshotProdDb(): { exists: boolean; size: number; mtimeMs: number } {
  if (!fs.existsSync(PROD_DB_PATH)) {
    return { exists: false, size: 0, mtimeMs: 0 };
  }
  const st = fs.statSync(PROD_DB_PATH);
  return { exists: true, size: st.size, mtimeMs: st.mtimeMs };
}

const TOMAN = 10;

describe('Customer balance consistency (party page, party statement, aging report)', () => {
  const prodDbBefore = snapshotProdDb();

  let tmpDir = '';
  let db: DatabaseSync;
  let closeDbFn: (() => void) | null = null;
  let actor: AuthUser;
  let whId = 0;
  let cashBankId = 0;
  let productId = 0;

  let partiesService: typeof import('../server/services/parties.service.ts')['partiesService'];
  let productsService: typeof import('../server/services/products.service.ts')['productsService'];
  let inventoryService: typeof import('../server/services/inventory.service.ts')['inventoryService'];
  let invoicesService: typeof import('../server/services/invoices.service.ts')['invoicesService'];
  let treasuryService: typeof import('../server/services/treasury.service.ts')['treasuryService'];
  let checksService: typeof import('../server/services/checks.service.ts')['checksService'];
  let installmentsService: typeof import('../server/services/installments.service.ts')['installmentsService'];
  let reportsService: typeof import('../server/services/reports.service.ts')['reportsService'];

  function assertAllBalanceViewsEqual(
    partyId: number,
    partyCode: string,
    expectedToman: number,
    opts: { checkGlobalAgingTotal?: boolean } = {}
  ) {
    const expectedRial = expectedToman * TOMAN;

    // 1. Party page (findById & list)
    const party = partiesService.getById(partyId);
    expect(party.currentBalanceRial).toBe(expectedRial);

    const listed = partiesService.list(
      { page: 1, pageSize: 20, offset: 0, search: partyCode, sortBy: 'id', sortDir: 'DESC' },
      {}
    );
    const listRow = listed.items.find((p) => p.id === partyId);
    expect(listRow?.currentBalanceRial).toBe(expectedRial);

    // 2. Party statement (detailed mode with running balance invariant)
    const stmt = reportsService.generate('party-statement', { partyId }, 'admin');
    expect(stmt.meta?.closingBalanceRial).toBe(expectedRial);
    expect(stmt.totals?.balanceRial).toBe(expectedRial);
    expect(stmt.rows[stmt.rows.length - 1]?.balanceRial).toBe(expectedRial);

    let running = Number(stmt.rows[0].balanceRial);
    for (let i = 1; i < stmt.rows.length; i++) {
      const r = stmt.rows[i];
      running += Number(r.debitRial) - Number(r.creditRial);
      expect(r.balanceRial).toBe(running);
    }
    expect(running).toBe(expectedRial);

    // 3. Party statement (summary mode)
    const stmtSum = reportsService.generate('party-statement', {}, 'admin');
    const sumRow = stmtSum.rows.find((r) => r.code === partyCode);
    expect(sumRow?.balanceRial).toBe(expectedRial);

    // 4. Aging report (party row & total)
    const aging = reportsService.generate('aging-receivables', {}, 'admin');
    const agingRow = aging.rows.find((r) => r.code === partyCode);
    if (expectedRial > 0) {
      expect(agingRow?.totalDue).toBe(expectedRial);
    } else {
      expect(agingRow).toBeUndefined();
    }
    if (opts.checkGlobalAgingTotal) {
      expect(aging.totals?.totalDue ?? 0).toBe(Math.max(0, expectedRial));
    }

    // 5. Cross-check against accounting AR (1104) journal balance for this party
    const arRow = db
      .prepare(
        `SELECT COALESCE(SUM(jl.debit_rial - jl.credit_rial), 0) as bal
         FROM journal_lines jl
         JOIN accounts a ON a.id = jl.account_id
         WHERE a.code = '1104' AND jl.party_id = ?`
      )
      .get(partyId) as unknown as { bal: number };
    expect(arRow.bal).toBe(expectedRial);
  }

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-customer-balance-'));
    process.env.DB_PATH = path.join(tmpDir, 'test.db');
    process.env.BACKUP_DIR = path.join(tmpDir, 'backups');
    process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');

    const dbMod = await import('../server/db/index.ts');
    closeDbFn = dbMod.closeDb;
    db = dbMod.getDb();

    partiesService = (await import('../server/services/parties.service.ts')).partiesService;
    productsService = (await import('../server/services/products.service.ts')).productsService;
    inventoryService = (await import('../server/services/inventory.service.ts')).inventoryService;
    invoicesService = (await import('../server/services/invoices.service.ts')).invoicesService;
    treasuryService = (await import('../server/services/treasury.service.ts')).treasuryService;
    checksService = (await import('../server/services/checks.service.ts')).checksService;
    installmentsService = (await import('../server/services/installments.service.ts')).installmentsService;
    reportsService = (await import('../server/services/reports.service.ts')).reportsService;

    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO users (id, username, full_name, password_hash, role, is_active, created_at, updated_at)
       VALUES (1, 'admin', 'مدیر تست', 'x', 'admin', 1, ?, ?)`
    ).run(now, now);
    actor = {
      id: 1,
      username: 'admin',
      fullName: 'مدیر تست',
      role: 'admin',
      isActive: true,
      createdAt: now,
    };

    whId = (db.prepare('SELECT id FROM warehouses ORDER BY id ASC LIMIT 1').get() as { id: number }).id;
    cashBankId = (db.prepare('SELECT id FROM cash_banks ORDER BY id ASC LIMIT 1').get() as { id: number }).id;

    const prod = productsService.create(
      {
        sku: 'CB-PROD-1',
        name: 'کالای تست مانده',
        categoryId: null,
        brand: '',
        model: '',
        color: '',
        unit: 'عدد',
        secondaryUnit: '',
        secondaryUnitRatio: 1,
        retailPriceRial: 1_000_000 * TOMAN,
        colleaguePriceRial: 1_000_000 * TOMAN,
        installerPriceRial: 1_000_000 * TOMAN,
        minStock: 0,
        maxStock: 0,
        warrantyMonths: 12,
        tracksSerial: false,
        isActive: true,
        description: '',
        barcodes: [],
        specs: [],
      },
      actor,
      '127.0.0.1',
      true
    );
    productId = prod.id;

    inventoryService.recordMovement(
      {
        movementType: 'opening',
        productId,
        warehouseId: whId,
        quantity: 200,
        unitCostRial: 500_000 * TOMAN,
        movementDate: '2026-01-01',
        note: 'موجودی اولیه تست',
      },
      actor,
      '127.0.0.1',
      true
    );
  });

  afterAll(() => {
    if (closeDbFn) closeDbFn();
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    const prodDbAfter = snapshotProdDb();
    expect(prodDbAfter).toEqual(prodDbBefore);
  });

  it('matches across party page, statement and aging report at every step of the 7-step sequence and sales return', () => {
    const cust = partiesService.create(
      {
        type: 'customer',
        fullName: 'مشتری سناریوی هفت‌مرحله‌ای',
        companyName: '',
        phone: '',
        mobile: '09120001001',
        nationalId: '',
        economicCode: '',
        address: '',
        priceLevel: 'retail',
        creditLimitRial: 0,
        openingBalanceRial: 0,
        isActive: true,
        note: '',
      },
      actor,
      '127.0.0.1'
    );

    // 1. Sale 2,000,000, fully cash -> owes 0
    invoicesService.createDraft(
      {
        type: 'sale',
        partyId: cust.id,
        warehouseId: whId,
        priceLevel: 'retail',
        invoiceDate: '2026-01-10',
        taxRate: 0,
        deliveryFeeRial: 0,
        installationFeeRial: 0,
        items: [{ productId, quantity: 2, unitPriceRial: 1_000_000 * TOMAN }],
        settlements: [makeSettlement({ method: 'cash', amountRial: 2_000_000 * TOMAN, cashBankId })],
        finalizeNow: true,
      },
      actor,
      '127.0.0.1'
    );
    assertAllBalanceViewsEqual(cust.id, cust.code, 0, { checkGlobalAgingTotal: true });

    // 2. Sale 10,000,000 on account -> 10,000,000
    const sale2 = invoicesService.createDraft(
      {
        type: 'sale',
        partyId: cust.id,
        warehouseId: whId,
        priceLevel: 'retail',
        invoiceDate: '2026-01-11',
        taxRate: 0,
        deliveryFeeRial: 0,
        installationFeeRial: 0,
        items: [{ productId, quantity: 10, unitPriceRial: 1_000_000 * TOMAN }],
        settlements: [makeSettlement({ method: 'on_account', amountRial: 10_000_000 * TOMAN })],
        finalizeNow: true,
      },
      actor,
      '127.0.0.1'
    );
    assertAllBalanceViewsEqual(cust.id, cust.code, 10_000_000, { checkGlobalAgingTotal: true });

    // 3. Receive 3,000,000 cash -> 7,000,000
    treasuryService.recordPayment(
      {
        direction: 'in',
        method: 'cash',
        cashBankId,
        partyId: cust.id,
        amountRial: 3_000_000 * TOMAN,
        paymentDate: '2026-01-12',
        referenceNo: 'RCP-1',
        note: 'دریافت نقدی ۳ میلیون',
      },
      actor,
      '127.0.0.1'
    );
    assertAllBalanceViewsEqual(cust.id, cust.code, 7_000_000, { checkGlobalAgingTotal: true });

    // 4. Receive a 4,000,000 check -> 3,000,000
    const chk = checksService.create(
      {
        direction: 'receivable',
        sayadId: '1234567890123456',
        checkNumber: 'CHK-4M',
        bankName: 'ملی',
        branch: 'مرکزی',
        ownerName: cust.fullName,
        partyId: cust.id,
        invoiceId: null,
        amountRial: 4_000_000 * TOMAN,
        issueDate: '2026-01-13',
        dueDate: '2026-02-13',
        note: 'چک ۴ میلیون تومانی',
      },
      actor,
      '127.0.0.1'
    );
    assertAllBalanceViewsEqual(cust.id, cust.code, 3_000_000, { checkGlobalAgingTotal: true });

    // 5. That check bounces -> 7,000,000
    checksService.transition(
      chk.id,
      { toStatus: 'bounced', eventDate: '2026-02-14', note: 'برگشت چک ۴ میلیون' },
      actor,
      '127.0.0.1'
    );
    assertAllBalanceViewsEqual(cust.id, cust.code, 7_000_000, { checkGlobalAgingTotal: true });

    // Date-range statement splitting check receipt (< 2026-02-01) and bounce (>= 2026-02-01)
    const ranged = reportsService.generate(
      'party-statement',
      { partyId: cust.id, fromDate: '2026-02-01', toDate: '2026-02-14' },
      'admin'
    );
    expect(ranged.meta?.openingBalanceRial).toBe(3_000_000 * TOMAN);
    expect(ranged.meta?.closingBalanceRial).toBe(7_000_000 * TOMAN);

    // 6. Sale 6,000,000: 1,000,000 cash, 5,000,000 in installments -> 12,000,000
    const sale6 = invoicesService.createDraft(
      {
        type: 'sale',
        partyId: cust.id,
        warehouseId: whId,
        priceLevel: 'retail',
        invoiceDate: '2026-02-15',
        taxRate: 0,
        deliveryFeeRial: 0,
        installationFeeRial: 0,
        items: [{ productId, quantity: 6, unitPriceRial: 1_000_000 * TOMAN }],
        settlements: [
          makeSettlement({ method: 'cash', amountRial: 1_000_000 * TOMAN, cashBankId }),
          makeSettlement({ method: 'installment', amountRial: 5_000_000 * TOMAN, installmentCount: 5, dueDate: '2026-03-15' }),
        ],
        finalizeNow: true,
      },
      actor,
      '127.0.0.1'
    );
    assertAllBalanceViewsEqual(cust.id, cust.code, 12_000_000, { checkGlobalAgingTotal: true });

    // 7. Pay one installment of 1,000,000 -> 11,000,000
    const planRow = db
      .prepare('SELECT id FROM installment_plans WHERE invoice_id = ?')
      .get(sale6.id) as { id: number };
    installmentsService.recordPayment(
      planRow.id,
      {
        cashBankId,
        method: 'cash',
        amountRial: 1_000_000 * TOMAN,
        paymentDate: '2026-03-15',
        referenceNo: 'INST-1',
        note: 'پرداخت قسط اول',
      },
      actor,
      '127.0.0.1'
    );
    assertAllBalanceViewsEqual(cust.id, cust.code, 11_000_000, { checkGlobalAgingTotal: true });

    // 8. Sales return of 1,000,000 on account -> 10,000,000
    const retOnAccount = invoicesService.createDraft(
      {
        type: 'sale_return',
        partyId: cust.id,
        warehouseId: whId,
        priceLevel: 'retail',
        invoiceDate: '2026-03-16',
        taxRate: 0,
        deliveryFeeRial: 0,
        installationFeeRial: 0,
        referenceInvoiceId: sale2.id,
        items: [{ productId, quantity: 1, unitPriceRial: 1_000_000 * TOMAN }],
        settlements: [makeSettlement({ method: 'on_account', amountRial: 1_000_000 * TOMAN })],
        finalizeNow: true,
      },
      actor,
      '127.0.0.1'
    );
    assertAllBalanceViewsEqual(cust.id, cust.code, 10_000_000, { checkGlobalAgingTotal: true });

    // 9. Sales return of 1,000,000 refunded in cash -> stays 10,000,000
    invoicesService.createDraft(
      {
        type: 'sale_return',
        partyId: cust.id,
        warehouseId: whId,
        priceLevel: 'retail',
        invoiceDate: '2026-03-17',
        taxRate: 0,
        deliveryFeeRial: 0,
        installationFeeRial: 0,
        referenceInvoiceId: sale2.id,
        items: [{ productId, quantity: 1, unitPriceRial: 1_000_000 * TOMAN }],
        settlements: [makeSettlement({ method: 'cash', amountRial: 1_000_000 * TOMAN, cashBankId })],
        finalizeNow: true,
      },
      actor,
      '127.0.0.1'
    );
    assertAllBalanceViewsEqual(cust.id, cust.code, 10_000_000, { checkGlobalAgingTotal: true });

    // Reversing the on-account sales return restores balance back to 11,000,000
    invoicesService.reverse(retOnAccount.id, { reason: 'اصلاح برگشتی', reverseDate: '2026-03-18' }, actor, '127.0.0.1');
    assertAllBalanceViewsEqual(cust.id, cust.code, 11_000_000, { checkGlobalAgingTotal: true });
  });

  it('never double-counts cashed checks, bounced-then-returned checks, or reversed installment sales', () => {
    const cust = partiesService.create(
      {
        type: 'customer',
        fullName: 'مشتری تست عدم شمارش مضاعف',
        companyName: '',
        phone: '',
        mobile: '09120001002',
        nationalId: '',
        economicCode: '',
        address: '',
        priceLevel: 'retail',
        creditLimitRial: 0,
        openingBalanceRial: 0,
        isActive: true,
        note: '',
      },
      actor,
      '127.0.0.1'
    );

    // Sale 5,000,000 on account
    invoicesService.createDraft(
      {
        type: 'sale',
        partyId: cust.id,
        warehouseId: whId,
        priceLevel: 'retail',
        invoiceDate: '2026-01-20',
        taxRate: 0,
        items: [{ productId, quantity: 5, unitPriceRial: 1_000_000 * TOMAN }],
        settlements: [makeSettlement({ method: 'on_account', amountRial: 5_000_000 * TOMAN })],
        finalizeNow: true,
      },
      actor,
      '127.0.0.1'
    );
    assertAllBalanceViewsEqual(cust.id, cust.code, 5_000_000);

    // Receive check 2M -> 3M; deposit -> 3M; cash -> still 3M (not 1M!)
    const chk1 = checksService.create(
      {
        direction: 'receivable',
        sayadId: '2234567890123456',
        checkNumber: 'CHK-CASH',
        bankName: 'ملت',
        branch: '',
        ownerName: cust.fullName,
        partyId: cust.id,
        invoiceId: null,
        amountRial: 2_000_000 * TOMAN,
        issueDate: '2026-01-21',
        dueDate: '2026-01-25',
        note: '',
      },
      actor,
      '127.0.0.1'
    );
    assertAllBalanceViewsEqual(cust.id, cust.code, 3_000_000);
    checksService.transition(chk1.id, { toStatus: 'deposited', cashBankId, eventDate: '2026-01-24', note: '' }, actor, '127.0.0.1');
    assertAllBalanceViewsEqual(cust.id, cust.code, 3_000_000);
    checksService.transition(chk1.id, { toStatus: 'cashed', cashBankId, eventDate: '2026-01-25', note: '' }, actor, '127.0.0.1');
    assertAllBalanceViewsEqual(cust.id, cust.code, 3_000_000);

    // Receive check 1M -> 2M; bounce -> 3M; return -> still 3M (not 4M!)
    const chk2 = checksService.create(
      {
        direction: 'receivable',
        sayadId: '3234567890123456',
        checkNumber: 'CHK-BOUNCE-RET',
        bankName: 'صادرات',
        branch: '',
        ownerName: cust.fullName,
        partyId: cust.id,
        invoiceId: null,
        amountRial: 1_000_000 * TOMAN,
        issueDate: '2026-01-26',
        dueDate: '2026-01-27',
        note: '',
      },
      actor,
      '127.0.0.1'
    );
    assertAllBalanceViewsEqual(cust.id, cust.code, 2_000_000);
    checksService.transition(chk2.id, { toStatus: 'bounced', eventDate: '2026-01-28', note: '' }, actor, '127.0.0.1');
    assertAllBalanceViewsEqual(cust.id, cust.code, 3_000_000);
    checksService.transition(chk2.id, { toStatus: 'returned', eventDate: '2026-01-29', note: '' }, actor, '127.0.0.1');
    assertAllBalanceViewsEqual(cust.id, cust.code, 3_000_000);

    // Sale 4M with 4M installment -> 7M; reverse it -> back to 3M
    const instSale = invoicesService.createDraft(
      {
        type: 'sale',
        partyId: cust.id,
        warehouseId: whId,
        priceLevel: 'retail',
        invoiceDate: '2026-02-01',
        taxRate: 0,
        items: [{ productId, quantity: 4, unitPriceRial: 1_000_000 * TOMAN }],
        settlements: [makeSettlement({ method: 'installment', amountRial: 4_000_000 * TOMAN, installmentCount: 4, dueDate: '2026-03-01' })],
        finalizeNow: true,
      },
      actor,
      '127.0.0.1'
    );
    expect(partiesService.getById(cust.id).currentBalanceRial).toBe(7_000_000 * TOMAN);
    expect(reportsService.generate('party-statement', { partyId: cust.id }, 'admin').meta?.closingBalanceRial).toBe(7_000_000 * TOMAN);

    invoicesService.reverse(instSale.id, { reason: 'لغو فروش اقساطی', reverseDate: '2026-02-02' }, actor, '127.0.0.1');
    expect(partiesService.getById(cust.id).currentBalanceRial).toBe(3_000_000 * TOMAN);
    expect(reportsService.generate('party-statement', { partyId: cust.id }, 'admin').meta?.closingBalanceRial).toBe(3_000_000 * TOMAN);
    expect(reportsService.generate('aging-receivables', {}, 'admin').rows.find((r) => r.code === cust.code)?.totalDue).toBe(3_000_000 * TOMAN);
  });
});

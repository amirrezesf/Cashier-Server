import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { AuthUser, InvoiceSettlement, ReportKey } from '../shared/types.ts';
import { formatMoney } from '../shared/normalize.ts';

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
function snapshotProdDb() {
  if (!fs.existsSync(PROD_DB_PATH)) return { exists: false, size: 0, mtimeMs: 0 };
  const st = fs.statSync(PROD_DB_PATH);
  return { exists: true, size: st.size, mtimeMs: st.mtimeMs };
}

describe('Two-fiscal-year reports & accounting audit', () => {
  const prodDbBefore = snapshotProdDb();

  let tmpDir = '';
  let db: DatabaseSync;
  let closeDbFn: (() => void) | null = null;
  let admin: AuthUser;
  let cashier: AuthUser;

  let whId = 0;
  let cashId = 0;
  let bankId = 0;
  let posId = 0;
  let expCatId = 0;

  let prodAId = 0;
  let prodBId = 0;
  let cust1Id = 0;
  let cust2Id = 0;
  let supplierId = 0;
  let installerId = 0;

  let productsService: typeof import('../server/services/products.service.ts')['productsService'];
  let partiesService: typeof import('../server/services/parties.service.ts')['partiesService'];
  let inventoryService: typeof import('../server/services/inventory.service.ts')['inventoryService'];
  let invoicesService: typeof import('../server/services/invoices.service.ts')['invoicesService'];
  let treasuryService: typeof import('../server/services/treasury.service.ts')['treasuryService'];
  let checksService: typeof import('../server/services/checks.service.ts')['checksService'];
  let installmentsService: typeof import('../server/services/installments.service.ts')['installmentsService'];
  let accountingService: typeof import('../server/services/accounting.service.ts')['accountingService'];
  let reportsService: typeof import('../server/services/reports.service.ts')['reportsService'];

  const Y1_START = '2025-03-21';
  const Y1_END = '2026-03-20';
  const Y2_START = '2026-03-21';
  const Y2_END = '2027-03-20';

  function glBalance(code: string, opts: { fromDate?: string; toDate?: string; includeOpening?: boolean; includeClosing?: boolean } = {}): number {
    const where = ["je.status = 'posted'", 'a.code = ?'];
    const params: Array<string | number> = [code];
    if (opts.fromDate) {
      where.push('je.entry_date >= ?');
      params.push(opts.fromDate);
    }
    if (opts.toDate) {
      where.push('je.entry_date <= ?');
      params.push(opts.toDate);
    }
    if (opts.includeOpening === false) {
      where.push('je.is_opening = 0');
    }
    if (opts.includeClosing === false) {
      where.push('je.is_closing = 0');
    }
    const row = db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN a.type IN ('asset','expense') THEN jl.debit_rial - jl.credit_rial ELSE jl.credit_rial - jl.debit_rial END), 0) as bal
         FROM journal_lines jl
         JOIN journal_entries je ON je.id = jl.entry_id
         JOIN accounts a ON a.id = jl.account_id
         WHERE ${where.join(' AND ')}`
      )
      .get(...params) as { bal: number };
    return row.bal;
  }

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-reports-audit-'));
    process.env.DB_PATH = path.join(tmpDir, 'test.db');
    process.env.BACKUP_DIR = path.join(tmpDir, 'backups');
    process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');

    const dbMod = await import('../server/db/index.ts');
    closeDbFn = dbMod.closeDb;
    db = dbMod.getDb();

    productsService = (await import('../server/services/products.service.ts')).productsService;
    partiesService = (await import('../server/services/parties.service.ts')).partiesService;
    inventoryService = (await import('../server/services/inventory.service.ts')).inventoryService;
    invoicesService = (await import('../server/services/invoices.service.ts')).invoicesService;
    treasuryService = (await import('../server/services/treasury.service.ts')).treasuryService;
    checksService = (await import('../server/services/checks.service.ts')).checksService;
    installmentsService = (await import('../server/services/installments.service.ts')).installmentsService;
    accountingService = (await import('../server/services/accounting.service.ts')).accountingService;
    reportsService = (await import('../server/services/reports.service.ts')).reportsService;

    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO users (id, username, full_name, password_hash, role, is_active, created_at, updated_at)
       VALUES (1, 'admin', 'مدیر تست', 'x', 'admin', 1, ?, ?)`
    ).run(now, now);
    db.prepare(
      `INSERT INTO users (id, username, full_name, password_hash, role, is_active, created_at, updated_at)
       VALUES (2, 'cashier', 'صندوق‌دار تست', 'x', 'cashier', 1, ?, ?)`
    ).run(now, now);

    admin = { id: 1, username: 'admin', fullName: 'مدیر تست', role: 'admin', isActive: true, createdAt: now };
    cashier = { id: 2, username: 'cashier', fullName: 'صندوق‌دار تست', role: 'cashier', isActive: true, createdAt: now };

    whId = (db.prepare('SELECT id FROM warehouses ORDER BY id ASC LIMIT 1').get() as { id: number }).id;

    // Inspect default cash_banks
    const cbs = treasuryService.listAccounts();
    cashId = cbs.find((c) => c.type === 'cash')?.id || treasuryService.createAccount({
      name: 'صندوق اصلی', type: 'cash', bankName: '', accountNumber: '', cardNumber: '', iban: '',
      openingBalanceRial: 0, isActive: true, note: '',
    }, admin, '127.0.0.1').id;
    bankId = cbs.find((c) => c.type === 'bank')?.id || treasuryService.createAccount({
      name: 'بانک ملت', type: 'bank', bankName: 'ملت', accountNumber: '123', cardNumber: '', iban: '',
      openingBalanceRial: 0, isActive: true, note: '',
    }, admin, '127.0.0.1').id;
    posId = cbs.find((c) => c.type === 'pos')?.id || treasuryService.createAccount({
      name: 'کارتخوان', type: 'pos', bankName: 'ملت', accountNumber: '456', cardNumber: '', iban: '',
      openingBalanceRial: 0, isActive: true, note: '',
    }, admin, '127.0.0.1').id;

    const expCat = treasuryService.createExpenseCategory({ name: 'اجاره و قبوض', note: '', isActive: true }, admin, '127.0.0.1');
    expCatId = expCat.id;

    // Ensure fiscal years 1404 and 1405 don't conflict with any seeded row
    db.prepare('DELETE FROM fiscal_years').run();
    const fy1 = accountingService.createFiscalYear({ name: 'سال مالی ۱۴۰۴', startDate: Y1_START, endDate: Y1_END }, admin, '127.0.0.1');

    // Parties
    const c1 = partiesService.create({
      type: 'customer', fullName: 'مشتری اول', companyName: '', phone: '', mobile: '09120000001',
      nationalId: '', economicCode: '', address: '', priceLevel: 'retail', creditLimitRial: 0,
      openingBalanceRial: 0, isActive: true, note: '',
    }, admin, '127.0.0.1');
    const c2 = partiesService.create({
      type: 'customer', fullName: 'مشتری دوم', companyName: '', phone: '', mobile: '09120000002',
      nationalId: '', economicCode: '', address: '', priceLevel: 'retail', creditLimitRial: 0,
      openingBalanceRial: 0, isActive: true, note: '',
    }, admin, '127.0.0.1');
    const sup = partiesService.create({
      type: 'supplier', fullName: 'تأمین‌کننده اصلی', companyName: '', phone: '', mobile: '09120000003',
      nationalId: '', economicCode: '', address: '', priceLevel: 'colleague', creditLimitRial: 0,
      openingBalanceRial: 0, isActive: true, note: '',
    }, admin, '127.0.0.1');
    const inst = partiesService.create({
      type: 'installer', fullName: 'نصاب نمونه', companyName: '', phone: '', mobile: '09120000004',
      nationalId: '', economicCode: '', address: '', priceLevel: 'installer', creditLimitRial: 0,
      openingBalanceRial: 0, isActive: true, note: '',
    }, admin, '127.0.0.1');
    cust1Id = c1.id;
    cust2Id = c2.id;
    supplierId = sup.id;
    installerId = inst.id;

    // Products
    const pA = productsService.create({
      sku: 'AUD-A', name: 'یخچال نمونه A', categoryId: null, brand: 'برند آلفا', model: 'A1', color: 'سفید',
      unit: 'عدد', secondaryUnit: '', secondaryUnitRatio: 1,
      retailPriceRial: 20_000_000, colleaguePriceRial: 18_000_000, installerPriceRial: 18_500_000,
      minStock: 2, maxStock: 20, warrantyMonths: 24, tracksSerial: false, isActive: true,
      description: '', barcodes: [], specs: [],
    }, admin, '127.0.0.1', true);
    const pB = productsService.create({
      sku: 'AUD-B', name: 'اجاق گاز نمونه B', categoryId: null, brand: 'برند بتا', model: 'B1', color: 'استیل',
      unit: 'عدد', secondaryUnit: '', secondaryUnitRatio: 1,
      retailPriceRial: 10_000_000, colleaguePriceRial: 9_000_000, installerPriceRial: 9_200_000,
      minStock: 2, maxStock: 20, warrantyMonths: 12, tracksSerial: false, isActive: true,
      description: '', barcodes: [], specs: [],
    }, admin, '127.0.0.1', true);
    prodAId = pA.id;
    prodBId = pB.id;

    // ================= YEAR 1 (1404: 2025-03-21 .. 2026-03-20) =================
    // First-day boundary: Opening stock on Y1_START (2025-03-21)
    inventoryService.recordMovement({
      movementType: 'opening', productId: prodAId, warehouseId: whId,
      quantity: 10, unitCostRial: 10_000_000, movementDate: Y1_START, note: 'موجودی اول دوره ۱۴۰۴ A',
    }, admin, '127.0.0.1', true);
    inventoryService.recordMovement({
      movementType: 'opening', productId: prodBId, warehouseId: whId,
      quantity: 10, unitCostRial: 5_000_000, movementDate: Y1_START, note: 'موجودی اول دوره ۱۴۰۴ B',
    }, admin, '127.0.0.1', true);

    // Purchase with freight & other costs + 10% VAT (total = 10*12M + 5*6M = 150M subtotal, tax=15M, freight=4.5M, other=1.5M => total=171M)
    const pur1 = invoicesService.createDraft({
      type: 'purchase', partyId: supplierId, warehouseId: whId, priceLevel: 'colleague',
      invoiceDate: '2025-04-10', taxRate: 10, freightCostRial: 4_500_000, otherCostRial: 1_500_000,
      items: [
        { productId: prodAId, quantity: 10, unitPriceRial: 12_000_000 },
        { productId: prodBId, quantity: 5, unitPriceRial: 6_000_000 },
      ],
      settlements: [
        makeSettlement({ method: 'transfer', amountRial: 50_000_000, cashBankId: bankId }),
        makeSettlement({ method: 'on_account', amountRial: 121_000_000 }),
      ],
      finalizeNow: true,
    }, admin, '127.0.0.1');

    // Cash sale on Y1_START (tests first-day date filter!) with discount, delivery, installation, installer commission, 10% VAT
    // subtotal = 2*20M = 40M, totalDiscount = 2M -> taxable=38M, tax=3.8M, delivery=1M, install=0.5M -> total=43.3M
    const saleCashY1 = invoicesService.createDraft({
      type: 'sale', partyId: cust1Id, warehouseId: whId, installerId, installerCommissionRial: 300_000,
      priceLevel: 'retail', invoiceDate: Y1_START, totalDiscountType: 'amount', totalDiscountValue: 2_000_000,
      taxRate: 10, deliveryFeeRial: 1_000_000, installationFeeRial: 500_000,
      items: [{ productId: prodAId, quantity: 2, unitPriceRial: 20_000_000 }],
      settlements: [makeSettlement({ method: 'cash', amountRial: 43_300_000, cashBankId: cashId })],
      finalizeNow: true,
    }, admin, '127.0.0.1');

    // Check sale (2 checks: one cashed in Y1, one bounced in Y1)
    // subtotal = 3*10M = 30M, tax=3M -> total=33M
    invoicesService.createDraft({
      type: 'sale', partyId: cust1Id, warehouseId: whId, priceLevel: 'retail',
      invoiceDate: '2025-06-15', taxRate: 10,
      items: [{ productId: prodBId, quantity: 3, unitPriceRial: 10_000_000 }],
      settlements: [
        makeSettlement({ method: 'check', amountRial: 20_000_000, checkNumber: 'CHK-Y1-OK', sayadId: '1000000000000001', bankName: 'ملت', dueDate: '2025-07-15' }),
        makeSettlement({ method: 'check', amountRial: 13_000_000, checkNumber: 'CHK-Y1-BNC', sayadId: '1000000000000002', bankName: 'ملی', dueDate: '2025-08-15' }),
      ],
      finalizeNow: true,
    }, admin, '127.0.0.1');

    const chkOk = db.prepare("SELECT id FROM checks WHERE check_number = 'CHK-Y1-OK'").get() as { id: number };
    const chkBnc = db.prepare("SELECT id FROM checks WHERE check_number = 'CHK-Y1-BNC'").get() as { id: number };
    checksService.transition(chkOk.id, { toStatus: 'deposited', cashBankId: bankId, eventDate: '2025-07-10', note: '' }, admin, '127.0.0.1');
    checksService.transition(chkOk.id, { toStatus: 'cashed', cashBankId: bankId, eventDate: '2025-07-16', note: '' }, admin, '127.0.0.1');
    checksService.transition(chkBnc.id, { toStatus: 'bounced', eventDate: '2025-08-16', note: 'عدم موجودی' }, admin, '127.0.0.1');

    // Installment sale in Y1: subtotal = 2*20M + 2*10M = 60M, tax=6M -> total=66M (16M card + 50M installment over 5 months)
    const saleInst = invoicesService.createDraft({
      type: 'sale', partyId: cust2Id, warehouseId: whId, priceLevel: 'retail',
      invoiceDate: '2025-09-01', taxRate: 10,
      items: [
        { productId: prodAId, quantity: 2, unitPriceRial: 20_000_000 },
        { productId: prodBId, quantity: 2, unitPriceRial: 10_000_000 },
      ],
      settlements: [
        makeSettlement({ method: 'card', amountRial: 16_000_000, cashBankId: posId }),
        makeSettlement({ method: 'installment', amountRial: 50_000_000, installmentCount: 5, dueDate: '2025-10-01' }),
      ],
      finalizeNow: true,
    }, admin, '127.0.0.1');

    // Pay 2 installments in Y1 (20M total)
    const instPlan = db.prepare('SELECT id FROM installment_plans WHERE invoice_id = ?').get(saleInst.id) as { id: number };
    installmentsService.recordPayment(instPlan.id, {
      cashBankId: cashId, method: 'cash', amountRial: 10_000_000, paymentDate: '2025-10-01', referenceNo: 'IN-1', note: 'قسط ۱',
    }, admin, '127.0.0.1');
    installmentsService.recordPayment(instPlan.id, {
      cashBankId: bankId, method: 'transfer', amountRial: 10_000_000, paymentDate: '2025-11-01', referenceNo: 'IN-2', note: 'قسط ۲',
    }, admin, '127.0.0.1');

    // Sales return in Y1 (1 unit of A from saleCashY1, with 10% VAT: 20M + 2M = 22M, refunded in cash)
    invoicesService.createDraft({
      type: 'sale_return', partyId: cust1Id, warehouseId: whId, priceLevel: 'retail',
      invoiceDate: '2025-12-01', taxRate: 10, referenceInvoiceId: saleCashY1.id,
      items: [{ productId: prodAId, quantity: 1, unitPriceRial: 20_000_000 }],
      settlements: [makeSettlement({ method: 'cash', amountRial: 22_000_000, cashBankId: cashId })],
      finalizeNow: true,
    }, admin, '127.0.0.1');

    // Purchase return in Y1 (1 unit of B from pur1, 6M + 0.6M VAT = 6.6M on account)
    invoicesService.createDraft({
      type: 'purchase_return', partyId: supplierId, warehouseId: whId, priceLevel: 'colleague',
      invoiceDate: '2025-12-15', taxRate: 10, referenceInvoiceId: pur1.id,
      items: [{ productId: prodBId, quantity: 1, unitPriceRial: 6_000_000 }],
      settlements: [makeSettlement({ method: 'on_account', amountRial: 6_600_000 })],
      finalizeNow: true,
    }, admin, '127.0.0.1');

    // Operating expense in Y1
    treasuryService.recordPayment({
      direction: 'out', method: 'expense', cashBankId: bankId, expenseCategoryId: expCatId,
      amountRial: 8_000_000, paymentDate: '2026-01-10', referenceNo: 'EXP-1', note: 'اجاره دی‌ماه',
    }, admin, '127.0.0.1');

    // Stock adjustment (waste) in Y1 on last day Y1_END (2026-03-20)!
    inventoryService.recordMovement({
      movementType: 'waste', productId: prodBId, warehouseId: whId,
      quantity: 1, movementDate: Y1_END, note: 'آسیب‌دیدگی آخر سال ۱۴۰۴',
    }, admin, '127.0.0.1', true);

    // Close Fiscal Year 1 -> creates closing entry for 1404 & opening entry for 1405!
    accountingService.closeFiscalYear(fy1.id, {
      nextYearName: 'سال مالی ۱۴۰۵',
      closingDate: Y1_END,
      nextStartDate: Y2_START,
      nextEndDate: Y2_END,
    }, admin, '127.0.0.1');

    // ================= YEAR 2 (1405: 2026-03-21 .. 2027-03-20) =================
    // Purchase with freight in Y2 on Y2_START
    invoicesService.createDraft({
      type: 'purchase', partyId: supplierId, warehouseId: whId, priceLevel: 'colleague',
      invoiceDate: Y2_START, taxRate: 10, freightCostRial: 2_000_000, otherCostRial: 0,
      items: [{ productId: prodAId, quantity: 4, unitPriceRial: 13_000_000 }],
      settlements: [makeSettlement({ method: 'on_account', amountRial: 59_200_000 })],
      finalizeNow: true,
    }, admin, '127.0.0.1');

    // Cash sale in Y2 by cashier (tests sales-by-user too)
    // subtotal=1*22M+2*11M=44M, line discount on A = 1M => taxable=43M, tax=4.3M => total=47.3M
    const saleY2 = invoicesService.createDraft({
      type: 'sale', partyId: cust2Id, warehouseId: whId, priceLevel: 'retail',
      invoiceDate: '2026-05-10', taxRate: 10,
      items: [
        { productId: prodAId, quantity: 1, unitPriceRial: 22_000_000, discountType: 'amount', discountValue: 1_000_000 },
        { productId: prodBId, quantity: 2, unitPriceRial: 11_000_000 },
      ],
      settlements: [makeSettlement({ method: 'card', amountRial: 47_300_000, cashBankId: posId })],
      finalizeNow: true,
    }, cashier, '127.0.0.1');

    // Pay 1 more installment in Y2
    installmentsService.recordPayment(instPlan.id, {
      cashBankId: cashId, method: 'cash', amountRial: 10_000_000, paymentDate: '2026-06-01', referenceNo: 'IN-3', note: 'قسط ۳',
    }, admin, '127.0.0.1');

    // Sales return in Y2 (1 unit of B from saleY2, 11M + 1.1M VAT = 12.1M on account)
    invoicesService.createDraft({
      type: 'sale_return', partyId: cust2Id, warehouseId: whId, priceLevel: 'retail',
      invoiceDate: '2026-06-15', taxRate: 10, referenceInvoiceId: saleY2.id,
      items: [{ productId: prodBId, quantity: 1, unitPriceRial: 11_000_000 }],
      settlements: [makeSettlement({ method: 'on_account', amountRial: 12_100_000 })],
      finalizeNow: true,
    }, admin, '127.0.0.1');

    // Expense in Y2
    treasuryService.recordPayment({
      direction: 'out', method: 'expense', cashBankId: cashId, expenseCategoryId: expCatId,
      amountRial: 3_000_000, paymentDate: '2026-07-01', referenceNo: 'EXP-2', note: 'قبض برق ۱۴۰۵',
    }, admin, '127.0.0.1');

    // Positive stock adjustment in Y2 (overage) on Y2_END
    inventoryService.recordMovement({
      movementType: 'adjustment', productId: prodAId, warehouseId: whId,
      quantity: 1, movementDate: Y2_END, note: 'اضافی شمارش آخر ۱۴۰۵',
    }, admin, '127.0.0.1', true);
  });

  afterAll(() => {
    if (closeDbFn) closeDbFn();
    if (tmpDir && fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true });
    expect(snapshotProdDb()).toEqual(prodDbBefore);
  });

  it('audits all 7 invariants and prints exact numbers', async () => {
    // 1. Trial balance & balance sheet
    const tbAll = reportsService.generate('trial-balance', {}, 'admin');
    const tbY1 = reportsService.generate('trial-balance', { fromDate: Y1_START, toDate: Y1_END }, 'admin');
    const tbY2 = reportsService.generate('trial-balance', { fromDate: Y2_START, toDate: Y2_END }, 'admin');
    const bsY1 = reportsService.generate('balance-sheet', { toDate: Y1_END }, 'admin');
    const bsAll = reportsService.generate('balance-sheet', {}, 'admin');

    const bsY1Assets = Number(bsY1.summary?.[0]?.value ?? 0);
    const bsY1LiabEq = Number(bsY1.summary?.[1]?.value ?? 0) + Number(bsY1.summary?.[2]?.value ?? 0);
    const bsAllAssets = Number(bsAll.summary?.[0]?.value ?? 0);
    const bsAllLiabEq = Number(bsAll.summary?.[1]?.value ?? 0) + Number(bsAll.summary?.[2]?.value ?? 0);

    // 2. Inventory value vs GL 1106 vs stock cards
    const invVal = reportsService.generate('inventory-value', {}, 'admin');
    const invReportTotal = Number(invVal.totals?.totalCostValue ?? 0);
    const invGlNoOpening = glBalance('1106', { includeOpening: false });
    const invGlAll = glBalance('1106', { includeOpening: true });
    const stockCardA = reportsService.generate('stock-card', { productId: prodAId }, 'admin');
    const stockCardB = reportsService.generate('stock-card', { productId: prodBId }, 'admin');
    const scLastA = Number(stockCardA.rows[stockCardA.rows.length - 1]?.balance ?? 0);
    const scLastB = Number(stockCardB.rows[stockCardB.rows.length - 1]?.balance ?? 0);
    const invRowA = invVal.rows.find((r) => r.sku === 'AUD-A');
    const invRowB = invVal.rows.find((r) => r.sku === 'AUD-B');

    // 3. Party balances vs AR (1104) & AP (2101)
    const stmtAll = reportsService.generate('party-statement', {}, 'admin');
    const custSum = stmtAll.rows
      .filter((r) => r.fullName === 'مشتری اول' || r.fullName === 'مشتری دوم')
      .reduce((s, r) => s + Number(r.balanceRial), 0);
    const supSum = stmtAll.rows
      .filter((r) => r.fullName === 'تأمین‌کننده اصلی')
      .reduce((s, r) => s + Number(r.balanceRial), 0);
    const arGlNoOpen = glBalance('1104', { includeOpening: false });
    const apGlNoOpen = glBalance('2101', { includeOpening: false });
    const cust1Stmt = reportsService.generate('party-statement', { partyId: cust1Id }, 'admin');
    const cust2Stmt = reportsService.generate('party-statement', { partyId: cust2Id }, 'admin');
    const supStmt = reportsService.generate('party-statement', { partyId: supplierId }, 'admin');

    // 4. Cash & bank treasury vs GL (1101 + 1102 + 1103)
    const cbAccounts = treasuryService.listAccounts();
    const treasuryTotal = cbAccounts.reduce((s, a) => s + a.currentBalanceRial, 0);
    const cashGlNoOpen = glBalance('1101', { includeOpening: false });
    const bankGlNoOpen = glBalance('1102', { includeOpening: false });
    const posGlNoOpen = glBalance('1103', { includeOpening: false });
    const liquidGlNoOpen = cashGlNoOpen + bankGlNoOpen + posGlNoOpen;
    const cashTreasury = cbAccounts.filter((a) => a.type === 'cash').reduce((s, a) => s + a.currentBalanceRial, 0);
    const bankTreasury = cbAccounts.filter((a) => a.type === 'bank').reduce((s, a) => s + a.currentBalanceRial, 0);
    const posTreasury = cbAccounts.filter((a) => a.type === 'pos').reduce((s, a) => s + a.currentBalanceRial, 0);

    // 5. Sales, cost, profit across reports vs P&L (Year 1 and Year 2 and Combined)
    const pnlAll = reportsService.generate('profit-loss', {}, 'admin');
    const pnlY1 = reportsService.generate('profit-loss', { fromDate: Y1_START, toDate: Y1_END }, 'admin');
    const pnlY2 = reportsService.generate('profit-loss', { fromDate: Y2_START, toDate: Y2_END }, 'admin');
    const salesDay = reportsService.generate('sales-by-day', {}, 'admin');
    const salesProd = reportsService.generate('sales-by-product', {}, 'admin');
    const salesBrand = reportsService.generate('sales-by-brand', {}, 'admin');
    const salesUser = reportsService.generate('sales-by-user', {}, 'admin');
    const profInv = reportsService.generate('profit-by-invoice', {}, 'admin');
    const profProd = reportsService.generate('profit-by-product', {}, 'admin');

    // 6. VAT summary vs finalized invoices net of returns vs GL (2103 - 1107)
    const vatRep = reportsService.generate('vat-summary', {}, 'admin');
    const vatRow = db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN type='sale' THEN tax_rial WHEN type='sale_return' THEN -tax_rial ELSE 0 END), 0) as out_vat,
        COALESCE(SUM(CASE WHEN type='purchase' THEN tax_rial WHEN type='purchase_return' THEN -tax_rial ELSE 0 END), 0) as in_vat
      FROM invoices WHERE status='finalized' AND is_reversal=0
    `).get() as { out_vat: number; in_vat: number };
    const glOutVatNoOpen = glBalance('2103', { includeOpening: false });
    const glInVatNoOpen = glBalance('1107', { includeOpening: false });

    // 7. Date filters & Excel export
    const dayY1Start = reportsService.generate('sales-by-day', { fromDate: Y1_START, toDate: Y1_START }, 'admin');
    const scY1End = reportsService.generate('stock-card', { fromDate: Y1_END, toDate: Y1_END }, 'admin');
    const scY2End = reportsService.generate('stock-card', { fromDate: Y2_END, toDate: Y2_END }, 'admin');
    const tbExcel = await reportsService.exportToExcel('trial-balance', { fromDate: Y2_START, toDate: Y2_END }, 'admin');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(tbExcel.buffer as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    let excelTotalDebitTurn: number | string | null = null;
    ws.eachRow((row) => {
      if (row.getCell(1).value === 'جمع کل') {
        excelTotalDebitTurn = row.getCell(3).value as number | string | null;
      }
    });

    const bsY2 = reportsService.generate('balance-sheet', { toDate: Y2_END }, 'admin');
    const tbSpanning = reportsService.generate('trial-balance', { fromDate: Y1_START, toDate: Y2_END }, 'admin');
    const scBWithFromY1 = reportsService.generate('stock-card', { productId: prodBId, fromDate: Y1_END, toDate: Y1_END }, 'admin');
    const scBWithFromY2 = reportsService.generate('stock-card', { productId: prodBId, fromDate: Y2_START, toDate: Y2_END }, 'admin');
    const accList = accountingService.listAccounts(true);
    const accBal = (code: string) => accList.find((a) => a.code === code)?.balanceRial ?? 0;

    console.log(JSON.stringify({
      POST_FIX: {
        tbAll: tbAll.totals,
        tbSpanning: tbSpanning.totals,
        tbY1: tbY1.totals,
        tbY2: tbY2.totals,
        bsY1: { assets: bsY1Assets, liabPlusEq: bsY1LiabEq },
        bsAll: { assets: bsAllAssets, liabPlusEq: bsAllLiabEq },
        invReportTotal,
        invGlNoOpening,
        invGlAll,
        invDiff: invReportTotal - invGlNoOpening,
        invAccountFromList: accBal('1106'),
        stockCardQtyA: scLastA,
        stockCardQtyB: scLastB,
        stockCardBEndingOnY1End: scBWithFromY1.rows[scBWithFromY1.rows.length - 1]?.balance,
        stockCardBEndingOnY2End: scBWithFromY2.rows[scBWithFromY2.rows.length - 1]?.balance,
        custReportSum: custSum,
        arGlAll: glBalance('1104'),
        arAccountFromList: accBal('1104'),
        supReportBal: supSum,
        apGlAll: glBalance('2101'),
        apAccountFromList: accBal('2101'),
        treasuryTotal,
        liquidGlAll: glBalance('1101') + glBalance('1102') + glBalance('1103'),
        cash: { treasury: cashTreasury, gl: accBal('1101') },
        bank: { treasury: bankTreasury, gl: accBal('1102') },
        pos: { treasury: posTreasury, gl: accBal('1103') },
        pnlAll: { revenue: pnlAll.summary?.[0]?.value, expense: pnlAll.summary?.[1]?.value, netProfit: pnlAll.summary?.[2]?.value },
        pnlY1: { revenue: pnlY1.summary?.[0]?.value, expense: pnlY1.summary?.[1]?.value, netProfit: pnlY1.summary?.[2]?.value },
        pnlY2: { revenue: pnlY2.summary?.[0]?.value, expense: pnlY2.summary?.[1]?.value, netProfit: pnlY2.summary?.[2]?.value },
        salesByDay: salesDay.totals,
        salesByProduct: salesProd.totals,
        salesByBrand: salesBrand.totals,
        salesByUser: salesUser.totals,
        profitByInvoice: profInv.totals,
        profitByProduct: profProd.totals,
        vatSummaryOut: vatRep.summary?.[0]?.value,
        vatSummaryIn: vatRep.summary?.[1]?.value,
        invoicesNetOutputVat: vatRow.out_vat,
        invoicesNetInputVat: vatRow.in_vat,
        dayY1StartCount: dayY1Start.rows.length,
        scY1EndCount: scY1End.rows.length,
        scY2EndCount: scY2End.rows.length,
        tbY2ScreenDebitTurnToman: formatMoney(Number(tbY2.totals?.debitTurn ?? 0), 'toman', { withUnit: false }),
        tbY2ExcelDebitTurnToman: excelTotalDebitTurn,
      },
    }, null, 2));

    // 1. Trial balance debits === credits (all, spanning Y1..Y2, Y1, Y2), and Balance Sheet balances without Y2 opening doubling
    expect(tbAll.totals?.debitTurn).toBe(tbAll.totals?.creditTurn);
    expect(tbAll.totals?.debitBal).toBe(tbAll.totals?.creditBal);
    expect(tbSpanning.totals?.debitTurn).toBe(tbSpanning.totals?.creditTurn);
    expect(tbSpanning.totals?.debitBal).toBe(tbSpanning.totals?.creditBal);
    expect(tbY1.totals?.debitTurn).toBe(tbY1.totals?.creditTurn);
    expect(tbY2.totals?.debitTurn).toBe(tbY2.totals?.creditTurn);
    expect(tbSpanning.totals?.debitTurn).toBe(tbAll.totals?.debitTurn);
    expect(bsY1Assets).toBe(bsY1LiabEq);
    expect(bsAllAssets).toBe(bsAllLiabEq);
    expect(bsY2.summary?.[0]?.value).toBe(bsAllAssets);
    const totalAssetAccountsNoOpen = accList
      .filter((a) => a.type === 'asset' && a.isActive)
      .reduce((s, a) => s + (a.balanceRial ?? 0), 0);
    expect(bsAllAssets).toBe(totalAssetAccountsNoOpen);
    expect(accBal('1101')).toBe(cashTreasury);

    // 2. Inventory value matches GL 1106 (within integer weighted-average rounding <= 1 Rial/unit) & stock card qty matches exactly
    expect(scLastA).toBe(invRowA?.qty);
    expect(scLastB).toBe(invRowB?.qty);
    // Product B: Y1 = 10 opening + 5 purchase - 3 sale - 2 sale - 1 purchase_return - 1 waste = 8; Y2 = 8 - 2 sale + 1 sale_return = 7
    const totalUnits = Number(invVal.totals?.qty ?? 0);
    expect(Math.abs(invReportTotal - invGlNoOpening)).toBeLessThanOrEqual(totalUnits);
    expect(accBal('1106')).toBe(invGlNoOpening);
    expect(scBWithFromY1.rows[scBWithFromY1.rows.length - 1]?.balance).toBe(8);
    expect(scBWithFromY2.rows[scBWithFromY2.rows.length - 1]?.balance).toBe(invRowB?.qty);

    // 3. Party balances match AR (1104) & AP (2101)
    expect(custSum).toBe(arGlNoOpen);
    expect(accBal('1104')).toBe(custSum);
    expect(-supSum).toBe(apGlNoOpen);
    expect(accBal('2101')).toBe(-supSum);

    // 4. Cash & bank treasury matches GL (1101, 1102, 1103)
    expect(cashTreasury).toBe(cashGlNoOpen);
    expect(bankTreasury).toBe(bankGlNoOpen);
    expect(posTreasury).toBe(posGlNoOpen);
    expect(treasuryTotal).toBe(liquidGlNoOpen);
    expect(accBal('1101') + accBal('1102') + accBal('1103')).toBe(treasuryTotal);

    // 5. Sales, cost & profit agree across reports and P&L
    expect(salesUser.totals?.totalSales).toBe(salesDay.totals?.netSales);
    expect(salesUser.totals?.totalDiscount).toBe(salesDay.totals?.discountsRial);
    expect(salesDay.totals?.taxRial).toBe(vatRow.out_vat);
    expect(salesProd.totals?.netSales).toBe(salesBrand.totals?.netSales);
    // Net product sales inc VAT + service fees (4103 = 1,500,000) === sales-by-day netSales
    const serviceRev = Number(pnlAll.rows.find((r) => r.code === '4103')?.amountRial ?? 0);
    const overageGain = Number(pnlAll.rows.find((r) => r.code === '4104')?.amountRial ?? 0);
    const opExp = Number(pnlAll.rows.find((r) => r.code === '5102')?.amountRial ?? 0);
    const wasteExp = Number(pnlAll.rows.find((r) => r.code === '5103')?.amountRial ?? 0);
    const commExp = Number(pnlAll.rows.find((r) => r.code === '5104')?.amountRial ?? 0);
    expect(Number(salesProd.totals?.netSales) + serviceRev).toBe(salesDay.totals?.netSales);
    expect(profInv.totals?.revenue).toBe(Number(profProd.totals?.revenue) + serviceRev);
    expect(profInv.totals?.cogs).toBe(Number(profProd.totals?.cost) + commExp);
    expect(Number(profInv.totals?.profit) + overageGain - wasteExp - opExp).toBe(pnlAll.summary?.[2]?.value);

    // 6. VAT matches finalized invoices net of returns & GL (2103 / 1107)
    expect(vatRep.summary?.[0]?.value).toBe(vatRow.out_vat);
    expect(vatRep.summary?.[1]?.value).toBe(vatRow.in_vat);
    expect(vatRow.out_vat).toBe(glOutVatNoOpen);
    expect(vatRow.in_vat).toBe(glInVatNoOpen);
    expect(accBal('2103')).toBe(vatRow.out_vat);
    expect(accBal('1107')).toBe(vatRow.in_vat);

    // 7. Date filters inclusive on first/last day, and Excel matches screen Toman decimal precision
    expect(dayY1Start.rows.length).toBe(1);
    expect(scY1End.rows.length).toBe(1);
    expect(scY2End.rows.length).toBe(1);
    expect(excelTotalDebitTurn).toBe(Number(tbY2.totals?.debitTurn ?? 0) / 10);
  });
});

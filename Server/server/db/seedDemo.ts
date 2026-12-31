import type { DatabaseSync } from 'node:sqlite';
import { getDb, withTransaction } from './index.ts';
import { partiesService } from '../services/parties.service.ts';
import { treasuryService } from '../services/treasury.service.ts';
import { invoicesService } from '../services/invoices.service.ts';
import { checksService } from '../services/checks.service.ts';
import { installmentsService } from '../services/installments.service.ts';
import { deliveriesService } from '../services/deliveries.service.ts';
import { inventoryService } from '../services/inventory.service.ts';
import { accountingService } from '../services/accounting.service.ts';
import { calculateInvoiceTotals } from '../services/invoiceMath.ts';
import { todayIsoDate } from '../../shared/jalali.ts';
import type { AuthUser, DiscountType, InvoiceSettlement, InvoiceType } from '../../shared/types.ts';

function addDays(iso: string, delta: number): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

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

function getProductMap(db: DatabaseSync): Map<string, { id: number; name: string; retailPriceRial: number; colleaguePriceRial: number; costRial: number; tracksSerial: boolean }> {
  const rows = db
    .prepare(
      `SELECT id, sku, name, retail_price_rial, colleague_price_rial, avg_cost_rial, tracks_serial
       FROM products`
    )
    .all() as unknown as Array<{
    id: number;
    sku: string;
    name: string;
    retail_price_rial: number;
    colleague_price_rial: number;
    avg_cost_rial: number;
    tracks_serial: number;
  }>;
  const map = new Map<string, { id: number; name: string; retailPriceRial: number; colleaguePriceRial: number; costRial: number; tracksSerial: boolean }>();
  for (const r of rows) {
    map.set(r.sku, {
      id: r.id,
      name: r.name,
      retailPriceRial: r.retail_price_rial,
      colleaguePriceRial: r.colleague_price_rial,
      costRial: r.avg_cost_rial,
      tracksSerial: Boolean(r.tracks_serial),
    });
  }
  return map;
}

function getAvailableSerials(db: DatabaseSync, productId: number, warehouseId: number, count: number): string[] {
  const rows = db
    .prepare(
      `SELECT serial_number FROM product_serials
       WHERE product_id = ? AND warehouse_id = ? AND status = 'in_stock'
       ORDER BY id ASC LIMIT ?`
    )
    .all(productId, warehouseId, count) as unknown as Array<{ serial_number: string }>;
  return rows.map((r) => r.serial_number);
}

function exactInvoiceTotal(params: {
  type: InvoiceType;
  items: Array<{ productId: number; quantity: number; unitPriceRial: number; discountType?: DiscountType; discountValue?: number }>;
  totalDiscountType?: DiscountType;
  totalDiscountValue?: number;
  taxRate?: number;
  deliveryFeeRial?: number;
  installationFeeRial?: number;
  freightCostRial?: number;
  otherCostRial?: number;
}): number {
  return calculateInvoiceTotals(params).totalRial;
}

function backfillSeedOpeningVouchers(db: DatabaseSync, createdByUserId: number | null): number {
  const rows = db
    .prepare(
      `SELECT sm.id FROM stock_movements sm
       WHERE sm.movement_type = 'opening' AND sm.reference_type = 'seed'
         AND NOT EXISTS (
           SELECT 1 FROM journal_entries je
           WHERE je.reference_type = 'stock_movement' AND je.reference_id = sm.id
         )
       ORDER BY sm.id ASC`
    )
    .all() as unknown as Array<{ id: number }>;

  let posted = 0;
  for (const r of rows) {
    if (accountingService.postStockMovementVoucher(r.id, createdByUserId, db)) {
      posted++;
    }
  }
  return posted;
}

export interface DemoSeedResult {
  skipped: boolean;
  openingVouchersPosted: number;
  partiesCreated: number;
  extraAccountsCreated: number;
  invoicesCreated: number;
  paymentsCreated: number;
  checksCreated: number;
  closingsCreated: number;
}

/**
 * Seeds realistic customers, suppliers, installers, cash/bank accounts,
 * purchases, sales (cash/card/transfer/check/installment/on-account),
 * returns, proforma, deliveries, treasury expenses/transfers/closings,
 * and balanced double-entry accounting vouchers using real domain services.
 * Safe & idempotent: skips if parties or invoices already exist.
 */
export function seedDemoData(actor: AuthUser | null, ipAddress = '127.0.0.1'): DemoSeedResult {
  const db = getDb();

  const existingParties = (db.prepare('SELECT COUNT(*) as c FROM parties').get() as { c: number }).c;
  const existingInvoices = (db.prepare('SELECT COUNT(*) as c FROM invoices').get() as { c: number }).c;
  const productCount = (db.prepare('SELECT COUNT(*) as c FROM products').get() as { c: number }).c;

  if (existingParties > 0 || existingInvoices > 0 || productCount === 0) {
    return {
      skipped: true,
      openingVouchersPosted: 0,
      partiesCreated: 0,
      extraAccountsCreated: 0,
      invoicesCreated: 0,
      paymentsCreated: 0,
      checksCreated: 0,
      closingsCreated: 0,
    };
  }

  const now = new Date().toISOString();
  const today = todayIsoDate();
  const sysActor: AuthUser = actor ?? {
    id: null as unknown as number,
    username: 'seed',
    fullName: 'داده نمونه',
    role: 'admin',
    isActive: true,
    createdAt: now,
  };

  // Ensure opening stock movements from seed.ts are posted to GL (1106 / 3101)
  const openingVouchersPosted = withTransaction((txDb) =>
    backfillSeedOpeningVouchers(txDb, actor?.id ?? null)
  );

  // Resolve warehouses
  const whRows = db.prepare('SELECT id, type FROM warehouses ORDER BY id ASC').all() as Array<{
    id: number;
    type: 'shop' | 'storage' | 'showroom';
  }>;
  const shopId = whRows.find((w) => w.type === 'shop')?.id ?? whRows[0].id;
  const storageId = whRows.find((w) => w.type === 'storage')?.id ?? shopId;

  // Ensure fiscal year covers earliest seeded date (45 days ago)
  const earliestDate = addDays(today, -45);
  const fyCover = db
    .prepare('SELECT id FROM fiscal_years WHERE start_date <= ? AND end_date >= ? LIMIT 1')
    .get(earliestDate, earliestDate) as { id: number } | undefined;
  const safeEarliest = fyCover ? earliestDate : (db.prepare('SELECT start_date FROM fiscal_years ORDER BY start_date ASC LIMIT 1').get() as { start_date: string } | undefined)?.start_date ?? addDays(today, -27);
  const d = (offsetFromToday: number) => {
    const candidate = addDays(today, offsetFromToday);
    return candidate < safeEarliest ? safeEarliest : candidate;
  };

  // ---------------- 1. CASH & BANK ACCOUNTS (صندوق و بانک) ----------------
  const existingCbs = treasuryService.listAccounts();
  const cashMainId = existingCbs.find((a) => a.type === 'cash')!.id;
  const posMainId = existingCbs.find((a) => a.type === 'pos')!.id;
  const bankMellatId = existingCbs.find((a) => a.type === 'bank')!.id;

  // Give default bank a realistic Iranian bank name/details (keeping opening balance 0 so GL stays exact)
  const defaultBank = existingCbs.find((a) => a.id === bankMellatId)!;
  if (!defaultBank.bankName) {
    treasuryService.updateAccount(
      bankMellatId,
      {
        name: 'حساب بانکی اصلی (ملت)',
        type: 'bank',
        bankName: 'بانک ملت',
        accountNumber: '1234567890',
        cardNumber: '6104337900112233',
        iban: 'IR820120000000001234567890',
        openingBalanceRial: 0,
        isActive: true,
        note: 'حساب اصلی واریز کارتخوان و پرداخت به تأمین‌کنندگان',
      },
      sysActor,
      ipAddress
    );
  }

  let extraAccountsCreated = 0;
  const pettyCash = treasuryService.createAccount(
    {
      name: 'صندوق تنخواه فروشگاه',
      type: 'cash',
      bankName: '',
      accountNumber: '',
      cardNumber: '',
      iban: '',
      openingBalanceRial: 0,
      isActive: true,
      note: 'تنخواه‌گردان هزینه‌های جاری و پیک روزانه',
    },
    sysActor,
    ipAddress
  );
  extraAccountsCreated++;

  const bankSaman = treasuryService.createAccount(
    {
      name: 'بانک سامان - جاری فروشگاه',
      type: 'bank',
      bankName: 'بانک سامان',
      accountNumber: '810-40-55443322-1',
      cardNumber: '6219861044556677',
      iban: 'IR540560081040554433220001',
      openingBalanceRial: 0,
      isActive: true,
      note: 'حساب پشتیبان و تسویه چک‌های صیادی',
    },
    sysActor,
    ipAddress
  );
  extraAccountsCreated++;

  const expCats = treasuryService.listExpenseCategories();
  const catByName = (part: string) =>
    expCats.find((c) => c.name.includes(part))?.id ?? expCats[0]?.id ?? null;

  // ---------------- 2. PARTIES (مشتریان، تأمین‌کنندگان، نصاب‌ها) ----------------
  const cKarimi = partiesService.create({
    type: 'customer',
    fullName: 'محمدرضا کریمی',
    companyName: '',
    phone: '02144556611',
    mobile: '09123450011',
    nationalId: '0012345678',
    economicCode: '',
    address: 'تهران، سعادت‌آباد، بلوار فرهنگ، پلاک ۲۴، واحد ۳',
    priceLevel: 'retail',
    creditLimitRial: 500_000_000,
    openingBalanceRial: 0,
    isActive: true,
    note: 'مشتری خوش‌حساب خرید نقدی و چکی',
  }, sysActor, ipAddress);

  const cAhmadi = partiesService.create({
    type: 'customer',
    fullName: 'سارا احمدی',
    companyName: '',
    phone: '02188776622',
    mobile: '09124560022',
    nationalId: '0045678912',
    economicCode: '',
    address: 'تهران، یوسف‌آباد، خیابان جهان‌آرا، کوچه ۱۲، پلاک ۸',
    priceLevel: 'retail',
    creditLimitRial: 600_000_000,
    openingBalanceRial: 0,
    isActive: true,
    note: 'خرید اقساطی پکیج آشپزخانه',
  }, sysActor, ipAddress);

  const cMohammadi = partiesService.create({
    type: 'customer',
    fullName: 'حسین محمدی',
    companyName: '',
    phone: '02122334433',
    mobile: '09125670033',
    nationalId: '0067891234',
    economicCode: '',
    address: 'تهران، تهرانپارس، فلکه سوم، خیابان ۱۹۶ شرقی، پلاک ۴۱',
    priceLevel: 'retail',
    creditLimitRial: 400_000_000,
    openingBalanceRial: 0,
    isActive: true,
    note: 'پیگیری چک برگشتی و قسط معوق',
  }, sysActor, ipAddress);

  const cArya = partiesService.create({
    type: 'customer',
    fullName: 'فرهاد ناصری',
    companyName: 'فروشگاه کابینت مدرن آریا',
    phone: '02166778844',
    mobile: '09126780044',
    nationalId: '0078912345',
    economicCode: '411556677889',
    address: 'تهران، یافت‌آباد، بلوار معلم، مجتمع کابینت آریا',
    priceLevel: 'colleague',
    creditLimitRial: 1_500_000_000,
    openingBalanceRial: 0,
    isActive: true,
    note: 'همکار کابینت‌ساز با خرید مستمر عمده',
  }, sysActor, ipAddress);

  const cPars = partiesService.create({
    type: 'customer',
    fullName: 'مهندس امیرحسین شریفی',
    companyName: 'شرکت ساختمانی پارس‌سازه',
    phone: '02188112255',
    mobile: '09127890055',
    nationalId: '0089123456',
    economicCode: '411998877665',
    address: 'تهران، جردن، خیابان ناهید غربی، پلاک ۱۵، طبقه ۴',
    priceLevel: 'colleague',
    creditLimitRial: 2_000_000_000,
    openingBalanceRial: 0,
    isActive: true,
    note: 'پروژه ۱۲ واحدی - سفارش هود، گاز و سینک',
  }, sysActor, ipAddress);

  const cHosseini = partiesService.create({
    type: 'customer',
    fullName: 'زهرا حسینی',
    companyName: '',
    phone: '02133445566',
    mobile: '09128900066',
    nationalId: '0091234567',
    economicCode: '',
    address: 'تهران، پیروزی، خیابان نبرد، کوچه شهید کاظمی، پلاک ۷',
    priceLevel: 'retail',
    creditLimitRial: 250_000_000,
    openingBalanceRial: 0,
    isActive: true,
    note: 'مشتری خرده و تعویض شیرآلات',
  }, sysActor, ipAddress);

  const sAkhavan = partiesService.create({
    type: 'supplier',
    fullName: 'پخش مرکزی اخوان و استیل البرز',
    companyName: 'بازرگانی تجهیزات آشپزخانه پایتخت',
    phone: '02155667701',
    mobile: '09121112201',
    nationalId: '',
    economicCode: '411223344556',
    address: 'تهران، سه‌راه امین‌حضور، پاساژ لوازم آشپزخانه، پلاک ۱۰۸',
    priceLevel: 'colleague',
    creditLimitRial: 0,
    openingBalanceRial: 0,
    isActive: true,
    note: 'تأمین‌کننده اصلی فر، سینک و اجاق گاز',
  }, sysActor, ipAddress);

  const sShiralat = partiesService.create({
    type: 'supplier',
    fullName: 'بازرگانی شیرآلات و چینی بهداشتی ایران',
    companyName: 'شرکت پخش شیرآلات البرز',
    phone: '02155667702',
    mobile: '09121112202',
    nationalId: '',
    economicCode: '411334455667',
    address: 'تهران، بازار بزرگ، خیابان خیام، سرای بهداشتی',
    priceLevel: 'colleague',
    creditLimitRial: 0,
    openingBalanceRial: 0,
    isActive: true,
    note: 'تأمین شیرآلات شودر، قهرمان و چینی گلسار',
  }, sysActor, ipAddress);

  const sBimax = partiesService.create({
    type: 'supplier',
    fullName: 'نمایندگی پخش هود بیمکث و آکس',
    companyName: 'شرکت هواکش و هود برتر',
    phone: '02155667703',
    mobile: '09121112203',
    nationalId: '',
    economicCode: '411445566778',
    address: 'تهران، جاده مخصوص کرج، کیلومتر ۱۲، انبار شماره ۴',
    priceLevel: 'colleague',
    creditLimitRial: 0,
    openingBalanceRial: 0,
    isActive: true,
    note: 'ارسال مستقیم هود و اجاق شیشه‌ای',
  }, sysActor, ipAddress);

  const instAkbari = partiesService.create({
    type: 'installer',
    fullName: 'علی اکبری',
    companyName: 'نصب تخصصی هود و گاز',
    phone: '',
    mobile: '09193334401',
    nationalId: '0033445566',
    economicCode: '',
    address: 'تهران، پوشش مناطق شمال و غرب',
    priceLevel: 'installer',
    creditLimitRial: 0,
    openingBalanceRial: 0,
    isActive: true,
    note: 'نصاب مجاز با سابقه ۸ سال',
  }, sysActor, ipAddress);

  const instJalali = partiesService.create({
    type: 'installer',
    fullName: 'مهدی جلالی',
    companyName: 'تکنسین فر توکار و تجهیزات آشپزخانه',
    phone: '',
    mobile: '09193334402',
    nationalId: '0044556677',
    economicCode: '',
    address: 'تهران، پوشش مناطق مرکز و شرق',
    priceLevel: 'installer',
    creditLimitRial: 0,
    openingBalanceRial: 0,
    isActive: true,
    note: 'متخصص نصب فر برقی و اجاق صفحه‌ای',
  }, sysActor, ipAddress);

  const instRezaei = partiesService.create({
    type: 'installer',
    fullName: 'امید رضایی',
    companyName: 'خدمات شیرآلات و سرویس بهداشتی',
    phone: '',
    mobile: '09193334403',
    nationalId: '0055667788',
    economicCode: '',
    address: 'تهران، پوشش کل شهر',
    priceLevel: 'installer',
    creditLimitRial: 0,
    openingBalanceRial: 0,
    isActive: true,
    note: 'نصب شیرآلات شاوری و توالت فرنگی',
  }, sysActor, ipAddress);

  const partiesCreated = 12;
  const p = getProductMap(db);
  const sku = (code: string) => p.get(code)!;

  let invoicesCreated = 0;
  let paymentsCreated = 0;
  let checksCreated = 0;
  let closingsCreated = 0;

  // ---------------- 3. PURCHASES (with freight, VAT, serials, issued check) ----------------
  const pur1Items = [
    { productId: sku('HD-AX-900').id, quantity: 4, unitPriceRial: 98_000_000, serialNumbers: ['AXH900-P001', 'AXH900-P002', 'AXH900-P003', 'AXH900-P004'] },
    { productId: sku('CK-CN-504').id, quantity: 4, unitPriceRial: 129_000_000, serialNumbers: ['CNG504-P001', 'CNG504-P002', 'CNG504-P003', 'CNG504-P004'] },
    { productId: sku('SK-AL-116').id, quantity: 5, unitPriceRial: 87_000_000 },
  ];
  const pur1Total = exactInvoiceTotal({
    type: 'purchase', items: pur1Items, taxRate: 10, freightCostRial: 12_000_000, otherCostRial: 3_000_000,
  });
  const pur1 = invoicesService.createDraft({
    type: 'purchase',
    partyId: sAkhavan.id,
    warehouseId: shopId,
    priceLevel: 'colleague',
    invoiceDate: d(-26),
    taxRate: 10,
    freightCostRial: 12_000_000,
    otherCostRial: 3_000_000,
    note: 'خرید شارژ انبار فروشگاه - همراه با کرایه حمل باربری',
    items: pur1Items,
    settlements: [
      makeSettlement({ method: 'on_account', amountRial: pur1Total }),
    ],
    finalizeNow: true,
  }, sysActor, ipAddress);
  invoicesCreated++;

  const pur2Items = [
    { productId: sku('FC-KW-310').id, quantity: 10, unitPriceRial: 49_500_000 },
    { productId: sku('FC-KH-205').id, quantity: 12, unitPriceRial: 24_500_000 },
    { productId: sku('WC-GL-401').id, quantity: 5, unitPriceRial: 74_000_000 },
  ];
  const pur2Total = exactInvoiceTotal({
    type: 'purchase', items: pur2Items, taxRate: 10, freightCostRial: 8_000_000,
  });
  const pur2CheckAmt = 400_000_000;
  invoicesService.createDraft({
    type: 'purchase',
    partyId: sShiralat.id,
    warehouseId: shopId,
    priceLevel: 'colleague',
    invoiceDate: d(-19),
    taxRate: 10,
    freightCostRial: 8_000_000,
    note: 'خرید عمده شیرآلات و توالت فرنگی',
    items: pur2Items,
    settlements: [
      makeSettlement({
        method: 'check',
        amountRial: pur2CheckAmt,
        checkNumber: 'IS-900101',
        sayadId: '2026000000900101',
        bankName: 'بانک ملت',
        dueDate: d(5),
        note: 'چک پرداختی به بازرگانی شیرآلات ایران',
      }),
      makeSettlement({ method: 'on_account', amountRial: pur2Total - pur2CheckAmt }),
    ],
    finalizeNow: true,
  }, sysActor, ipAddress);
  invoicesCreated++;
  checksCreated++;

  const pur3Items = [
    { productId: sku('OV-AK-681').id, quantity: 3, unitPriceRial: 224_000_000, serialNumbers: ['AKF25-P001', 'AKF25-P002', 'AKF25-P003'] },
    { productId: sku('HD-BN-702').id, quantity: 4, unitPriceRial: 72_000_000, serialNumbers: ['BMB2072-P001', 'BMB2072-P002', 'BMB2072-P003', 'BMB2072-P004'] },
  ];
  const pur3Total = exactInvoiceTotal({
    type: 'purchase', items: pur3Items, taxRate: 10, freightCostRial: 6_000_000,
  });
  invoicesService.createDraft({
    type: 'purchase',
    partyId: sBimax.id,
    warehouseId: shopId,
    priceLevel: 'colleague',
    invoiceDate: d(-11),
    taxRate: 10,
    freightCostRial: 6_000_000,
    note: 'تکمیل موجودی فر و هود مخفی',
    items: pur3Items,
    settlements: [
      makeSettlement({ method: 'on_account', amountRial: pur3Total }),
    ],
    finalizeNow: true,
  }, sysActor, ipAddress);
  invoicesCreated++;

  // Helper to build a sale with real in-stock serials (prefers shopId, falls back to storageId)
  const createSale = (opts: {
    partyId: number;
    dayOffset: number;
    priceLevel: 'retail' | 'colleague';
    lines: Array<{ code: string; qty: number; unitPriceRial?: number; discountType?: DiscountType; discountValue?: number }>;
    totalDiscountType?: DiscountType;
    totalDiscountValue?: number;
    deliveryFeeRial?: number;
    installationFeeRial?: number;
    installerId?: number;
    installerCommissionRial?: number;
    taxRate?: number;
    note?: string;
    buildSettlements: (total: number) => InvoiceSettlement[];
    delivery?: { address: string; phone: string; scheduledOffset: number; needsInstallation: boolean; technicianId?: number; note?: string };
  }) => {
    const whId = shopId;
    const items = opts.lines.map((l) => {
      const prod = sku(l.code);
      const price = l.unitPriceRial ?? (opts.priceLevel === 'colleague' ? prod.colleaguePriceRial : prod.retailPriceRial);
      const serials = prod.tracksSerial ? getAvailableSerials(db, prod.id, whId, l.qty) : undefined;
      return {
        productId: prod.id,
        quantity: l.qty,
        unitPriceRial: price,
        ...(l.discountType ? { discountType: l.discountType, discountValue: l.discountValue ?? 0 } : {}),
        ...(serials ? { serialNumbers: serials } : {}),
      };
    });
    const taxRate = opts.taxRate ?? 10;
    const total = exactInvoiceTotal({
      type: 'sale',
      items,
      totalDiscountType: opts.totalDiscountType,
      totalDiscountValue: opts.totalDiscountValue,
      taxRate,
      deliveryFeeRial: opts.deliveryFeeRial,
      installationFeeRial: opts.installationFeeRial,
    });
    const inv = invoicesService.createDraft({
      type: 'sale',
      partyId: opts.partyId,
      warehouseId: whId,
      installerId: opts.installerId ?? null,
      installerCommissionRial: opts.installerCommissionRial ?? 0,
      priceLevel: opts.priceLevel,
      invoiceDate: d(opts.dayOffset),
      totalDiscountType: opts.totalDiscountType,
      totalDiscountValue: opts.totalDiscountValue,
      taxRate,
      deliveryFeeRial: opts.deliveryFeeRial ?? 0,
      installationFeeRial: opts.installationFeeRial ?? 0,
      note: opts.note ?? '',
      items,
      settlements: opts.buildSettlements(total),
      delivery: opts.delivery
        ? {
            technicianId: opts.delivery.technicianId ?? null,
            address: opts.delivery.address,
            phone: opts.delivery.phone,
            scheduledDate: d(opts.delivery.scheduledOffset),
            needsInstallation: opts.delivery.needsInstallation,
            note: opts.delivery.note ?? '',
          }
        : null,
      finalizeNow: true,
    }, sysActor, ipAddress);
    invoicesCreated++;
    return inv;
  };

  // ---------------- 4. SALES ACROSS LAST 13 DAYS + TODAY (for lively Recharts charts) ----------------
  // Day -13: Cash + Card sale to Karimi
  createSale({
    partyId: cKarimi.id,
    dayOffset: -13,
    priceLevel: 'retail',
    lines: [
      { code: 'HD-AX-900', qty: 1 },
      { code: 'FC-KW-310', qty: 2 },
    ],
    deliveryFeeRial: 3_500_000,
    installationFeeRial: 5_000_000,
    installerId: instAkbari.id,
    installerCommissionRial: 2_500_000,
    note: 'خرید نقدی و کارتخوان هود و شیر ظرفشویی',
    buildSettlements: (t) => [
      makeSettlement({ method: 'cash', amountRial: 100_000_000, cashBankId: cashMainId }),
      makeSettlement({ method: 'card', amountRial: t - 100_000_000, cashBankId: posMainId }),
    ],
    delivery: {
      address: cKarimi.address,
      phone: cKarimi.mobile,
      scheduledOffset: -12,
      needsInstallation: true,
      technicianId: instAkbari.id,
      note: 'نصب هود در سعادت‌آباد',
    },
  });

  // Day -12: Installment sale to Sara Ahmadi (creates overdue + upcoming installment!)
  const saleSara = createSale({
    partyId: cAhmadi.id,
    dayOffset: -12,
    priceLevel: 'retail',
    lines: [
      { code: 'OV-AK-681', qty: 1 },
      { code: 'CK-CN-504', qty: 1 },
    ],
    deliveryFeeRial: 4_000_000,
    installationFeeRial: 7_000_000,
    installerId: instJalali.id,
    installerCommissionRial: 3_500_000,
    note: 'فروش اقساطی فر توکار و اجاق گاز صفحه‌ای',
    buildSettlements: (t) => [
      makeSettlement({ method: 'card', amountRial: 150_000_000, cashBankId: posMainId }),
      makeSettlement({
        method: 'installment',
        amountRial: t - 150_000_000,
        installmentCount: 4,
        dueDate: d(-5), // First installment slightly overdue if unpaid — we'll pay 1 below and leave next near due, OR leave 1 overdue!
        note: '۴ قسط ماهانه',
      }),
    ],
    delivery: {
      address: cAhmadi.address,
      phone: cAhmadi.mobile,
      scheduledOffset: -10,
      needsInstallation: true,
      technicianId: instJalali.id,
    },
  });

  // Day -11: Colleague bulk sale to Arya Cabinet (card + received check cashed + on_account)
  createSale({
    partyId: cArya.id,
    dayOffset: -11,
    priceLevel: 'colleague',
    lines: [
      { code: 'SK-AL-116', qty: 2 },
      { code: 'HD-BN-702', qty: 2 },
    ],
    totalDiscountType: 'amount',
    totalDiscountValue: 10_000_000,
    note: 'سفارش همکار - تحویل در نمایشگاه یافت‌آباد',
    buildSettlements: (t) => [
      makeSettlement({ method: 'transfer', amountRial: 150_000_000, cashBankId: bankMellatId, referenceNo: 'TR-10011' }),
      makeSettlement({
        method: 'check',
        amountRial: 180_000_000,
        checkNumber: 'RC-500101',
        sayadId: '1026000000500101',
        bankName: 'بانک صادرات',
        dueDate: d(-4),
      }),
      makeSettlement({ method: 'on_account', amountRial: t - 330_000_000 }),
    ],
  });
  checksCreated++;

  // Day -10: Hossein Mohammadi sale with received check that BOUNCES + installment!
  createSale({
    partyId: cMohammadi.id,
    dayOffset: -10,
    priceLevel: 'retail',
    lines: [
      { code: 'WC-GL-401', qty: 2 },
      { code: 'FC-KH-205', qty: 2 },
    ],
    installationFeeRial: 4_000_000,
    installerId: instRezaei.id,
    installerCommissionRial: 2_000_000,
    note: 'خرید تجهیزات سرویس بهداشتی با چک صیادی',
    buildSettlements: (t) => [
      makeSettlement({ method: 'cash', amountRial: 60_000_000, cashBankId: cashMainId }),
      makeSettlement({
        method: 'check',
        amountRial: 150_000_000,
        checkNumber: 'RC-500102',
        sayadId: '1026000000500102',
        bankName: 'بانک ملی',
        dueDate: d(-3),
      }),
      makeSettlement({ method: 'on_account', amountRial: t - 210_000_000 }),
    ],
    delivery: {
      address: cMohammadi.address,
      phone: cMohammadi.mobile,
      scheduledOffset: -8,
      needsInstallation: true,
      technicianId: instRezaei.id,
    },
  });
  checksCreated++;

  // Day -9: Zahra Hosseini cash sale (will have a partial sales return on day -4!)
  const saleZahra = createSale({
    partyId: cHosseini.id,
    dayOffset: -9,
    priceLevel: 'retail',
    lines: [
      { code: 'FC-KW-310', qty: 3 },
      { code: 'FC-KH-205', qty: 2 },
    ],
    note: 'فروش نقدی شیرآلات',
    buildSettlements: (t) => [
      makeSettlement({ method: 'cash', amountRial: t, cashBankId: cashMainId }),
    ],
  });

  // Day -8: Cash/Card sale to Karimi (line discount)
  createSale({
    partyId: cKarimi.id,
    dayOffset: -8,
    priceLevel: 'retail',
    lines: [
      { code: 'SK-AL-116', qty: 1, discountType: 'amount', discountValue: 5_000_000 },
      { code: 'FC-KH-205', qty: 1 },
    ],
    note: 'فروش با تخفیف ردیفی',
    buildSettlements: (t) => [
      makeSettlement({ method: 'card', amountRial: t, cashBankId: posMainId }),
    ],
  });

  // Day -7: Pars Sazeh project sale (big transfer + due-soon received check + on-account)
  createSale({
    partyId: cPars.id,
    dayOffset: -7,
    priceLevel: 'colleague',
    lines: [
      { code: 'HD-AX-900', qty: 2 },
      { code: 'CK-CN-504', qty: 2 },
    ],
    totalDiscountType: 'percent',
    totalDiscountValue: 3,
    deliveryFeeRial: 6_000_000,
    installationFeeRial: 10_000_000,
    installerId: instAkbari.id,
    installerCommissionRial: 5_000_000,
    note: 'فروش پروژه‌ای - فاز اول تجهیز واحدها',
    buildSettlements: (t) => [
      makeSettlement({ method: 'transfer', amountRial: 250_000_000, cashBankId: bankSaman.id, referenceNo: 'TR-10025' }),
      makeSettlement({
        method: 'check',
        amountRial: 200_000_000,
        checkNumber: 'RC-500103',
        sayadId: '1026000000500103',
        bankName: 'بانک پارسیان',
        dueDate: d(3), // Due soon! Shows in reminder badge
      }),
      makeSettlement({ method: 'on_account', amountRial: t - 450_000_000 }),
    ],
    delivery: {
      address: cPars.address,
      phone: cPars.mobile,
      scheduledOffset: 1,
      needsInstallation: true,
      technicianId: instAkbari.id,
      note: 'هماهنگی با سرپرست پروژه قبل از ارسال',
    },
  });
  checksCreated++;

  // Day -6: Small cash & POS sale
  createSale({
    partyId: cHosseini.id,
    dayOffset: -6,
    priceLevel: 'retail',
    lines: [{ code: 'FC-KH-205', qty: 3 }],
    note: 'فروش حضوری صندوق',
    buildSettlements: (t) => [
      makeSettlement({ method: 'card', amountRial: t, cashBankId: posMainId }),
    ],
  });

  // Day -5: Colleague sale to Arya (deposited check + transfer)
  createSale({
    partyId: cArya.id,
    dayOffset: -5,
    priceLevel: 'colleague',
    lines: [
      { code: 'HD-BN-702', qty: 1 },
      { code: 'FC-KW-310', qty: 2 },
    ],
    buildSettlements: (t) => [
      makeSettlement({
        method: 'check',
        amountRial: 120_000_000,
        checkNumber: 'RC-500104',
        sayadId: '1026000000500104',
        bankName: 'بانک پاسارگاد',
        dueDate: d(12),
      }),
      makeSettlement({ method: 'transfer', amountRial: t - 120_000_000, cashBankId: bankMellatId, referenceNo: 'TR-10030' }),
    ],
  });
  checksCreated++;

  // Day -4: Sales return from Zahra (1 unit of FC-KW-310 refunded cash)
  const ret1Items = [{ productId: sku('FC-KW-310').id, quantity: 1, unitPriceRial: sku('FC-KW-310').retailPriceRial }];
  const ret1Total = exactInvoiceTotal({ type: 'sale_return', items: ret1Items, taxRate: 10 });
  invoicesService.createDraft({
    type: 'sale_return',
    partyId: cHosseini.id,
    warehouseId: shopId,
    priceLevel: 'retail',
    invoiceDate: d(-4),
    taxRate: 10,
    referenceInvoiceId: saleZahra.id,
    note: 'مرجوعی ۱ عدد شیر ظرفشویی - تعویض رنگ',
    items: ret1Items,
    settlements: [
      makeSettlement({ method: 'cash', amountRial: ret1Total, cashBankId: cashMainId }),
    ],
    finalizeNow: true,
  }, sysActor, ipAddress);
  invoicesCreated++;

  // Day -3: Retail sale of toilet + faucet to Karimi
  createSale({
    partyId: cKarimi.id,
    dayOffset: -3,
    priceLevel: 'retail',
    lines: [
      { code: 'WC-GL-401', qty: 1 },
      { code: 'FC-KW-310', qty: 1 },
    ],
    note: 'خرید سرویس طبقه دوم',
    buildSettlements: (t) => [
      makeSettlement({ method: 'card', amountRial: t, cashBankId: posMainId }),
    ],
  });

  // Day -2: High-value sale of oven + sink to Pars Sazeh
  createSale({
    partyId: cPars.id,
    dayOffset: -2,
    priceLevel: 'colleague',
    lines: [
      { code: 'OV-AK-681', qty: 1 },
      { code: 'SK-AL-116', qty: 1 },
    ],
    note: 'تجهیز واحد نمونه پروژه',
    buildSettlements: (t) => [
      makeSettlement({ method: 'transfer', amountRial: 250_000_000, cashBankId: bankMellatId, referenceNo: 'TR-10042' }),
      makeSettlement({ method: 'on_account', amountRial: t - 250_000_000 }),
    ],
    delivery: {
      address: cPars.address,
      phone: cPars.mobile,
      scheduledOffset: 0,
      needsInstallation: true,
      technicianId: instJalali.id,
    },
  });

  // Day -1 (yesterday): Cash + Card sale to Ahmadi
  createSale({
    partyId: cAhmadi.id,
    dayOffset: -1,
    priceLevel: 'retail',
    lines: [
      { code: 'HD-BN-702', qty: 1 },
      { code: 'FC-KH-205', qty: 2 },
    ],
    note: 'فروش روز گذشته فروشگاه',
    buildSettlements: (t) => [
      makeSettlement({ method: 'cash', amountRial: 50_000_000, cashBankId: cashMainId }),
      makeSettlement({ method: 'card', amountRial: t - 50_000_000, cashBankId: posMainId }),
    ],
  });

  // Today: 2 sales (populates "فروش امروز" KPI + today bar on Recharts!)
  createSale({
    partyId: cKarimi.id,
    dayOffset: 0,
    priceLevel: 'retail',
    lines: [
      { code: 'CK-CN-504', qty: 1 },
      { code: 'FC-KW-310', qty: 1 },
    ],
    note: 'فروش امروز - صندوق فروشگاه',
    buildSettlements: (t) => [
      makeSettlement({ method: 'card', amountRial: t, cashBankId: posMainId }),
    ],
  });
  createSale({
    partyId: cHosseini.id,
    dayOffset: 0,
    priceLevel: 'retail',
    lines: [{ code: 'SK-AL-116', qty: 1 }],
    note: 'فروش نقدی امروز',
    buildSettlements: (t) => [
      makeSettlement({ method: 'cash', amountRial: t, cashBankId: cashMainId }),
    ],
  });

  // Purchase return (1 unit of SK-AL-116 to Akhavan, on account)
  const pretItems = [{ productId: sku('SK-AL-116').id, quantity: 1, unitPriceRial: 87_000_000 }];
  const pretTotal = exactInvoiceTotal({ type: 'purchase_return', items: pretItems, taxRate: 10 });
  invoicesService.createDraft({
    type: 'purchase_return',
    partyId: sAkhavan.id,
    warehouseId: shopId,
    priceLevel: 'colleague',
    invoiceDate: d(-5),
    taxRate: 10,
    referenceInvoiceId: pur1.id,
    note: 'مرجوعی ۱ عدد سینک به‌علت خط‌وخش کارخانه‌ای',
    items: pretItems,
    settlements: [
      makeSettlement({ method: 'on_account', amountRial: pretTotal }),
    ],
    finalizeNow: true,
  }, sysActor, ipAddress);
  invoicesCreated++;

  // Proforma invoice (draft quote for Pars Sazeh)
  invoicesService.createDraft({
    type: 'proforma',
    partyId: cPars.id,
    warehouseId: shopId,
    priceLevel: 'colleague',
    invoiceDate: d(0),
    dueDate: d(7),
    taxRate: 10,
    note: 'پیش‌فاکتور فاز دوم پروژه پارس‌سازه - معتبر به مدت ۷ روز',
    items: [
      { productId: sku('HD-AX-900').id, quantity: 3, unitPriceRial: sku('HD-AX-900').colleaguePriceRial },
      { productId: sku('CK-CN-504').id, quantity: 3, unitPriceRial: sku('CK-CN-504').colleaguePriceRial },
      { productId: sku('SK-AL-116').id, quantity: 3, unitPriceRial: sku('SK-AL-116').colleaguePriceRial },
    ],
    finalizeNow: false,
  }, sysActor, ipAddress);
  invoicesCreated++;

  // ---------------- 5. CHECK LIFECYCLE TRANSITIONS ----------------
  const chk1 = db.prepare("SELECT id FROM checks WHERE check_number = 'RC-500101'").get() as { id: number } | undefined;
  if (chk1) {
    checksService.transition(chk1.id, { toStatus: 'deposited', cashBankId: bankMellatId, eventDate: d(-5), note: 'واگذاری به بانک ملت' }, sysActor, ipAddress);
    checksService.transition(chk1.id, { toStatus: 'cashed', cashBankId: bankMellatId, eventDate: d(-4), note: 'وصول شد' }, sysActor, ipAddress);
  }
  const chk2 = db.prepare("SELECT id FROM checks WHERE check_number = 'RC-500102'").get() as { id: number } | undefined;
  if (chk2) {
    checksService.transition(chk2.id, { toStatus: 'deposited', cashBankId: bankMellatId, eventDate: d(-4), note: 'واگذاری به بانک' }, sysActor, ipAddress);
    checksService.transition(chk2.id, { toStatus: 'bounced', eventDate: d(-2), note: 'عدم موجودی - برگشت خورده' }, sysActor, ipAddress);
  }
  const chk4 = db.prepare("SELECT id FROM checks WHERE check_number = 'RC-500104'").get() as { id: number } | undefined;
  if (chk4) {
    checksService.transition(chk4.id, { toStatus: 'deposited', cashBankId: bankSaman.id, eventDate: d(-1), note: 'در جریان وصول در بانک سامان' }, sysActor, ipAddress);
  }

  // ---------------- 6. INSTALLMENT PAYMENT ----------------
  const saraPlan = db.prepare('SELECT id FROM installment_plans WHERE invoice_id = ?').get(saleSara.id) as { id: number } | undefined;
  if (saraPlan) {
    // Pay a partial amount so the first installment remains partially overdue (tests late list + reminders!)
    installmentsService.recordPayment(
      saraPlan.id,
      {
        cashBankId: cashMainId,
        method: 'cash',
        amountRial: 30_000_000,
        paymentDate: d(-6),
        referenceNo: 'INS-101',
        note: 'پرداخت بخشی از قسط اول خانم احمدی',
      },
      sysActor,
      ipAddress
    );
    paymentsCreated++;
  }

  // ---------------- 7. DELIVERIES STATUS UPDATES ----------------
  const delivs = db.prepare('SELECT id, invoice_id FROM deliveries ORDER BY id ASC').all() as Array<{ id: number; invoice_id: number }>;
  if (delivs[0]) {
    deliveriesService.update(delivs[0].id, { status: 'installed', completedDate: d(-12), note: 'نصب و تست مکش انجام شد' }, sysActor, ipAddress);
  }
  if (delivs[1]) {
    deliveriesService.update(delivs[1].id, { status: 'installed', completedDate: d(-10), note: 'راه‌اندازی کامل فر و اجاق' }, sysActor, ipAddress);
  }
  if (delivs[2]) {
    deliveriesService.update(delivs[2].id, { status: 'delivered', completedDate: d(-8), note: 'تحویل در محل؛ منتظر نصب' }, sysActor, ipAddress);
  }
  if (delivs[3]) {
    deliveriesService.update(delivs[3].id, { status: 'scheduled', note: 'هماهنگ‌شده با نصاب' }, sysActor, ipAddress);
  }

  // ---------------- 8. TREASURY RECEIPTS, PAYMENTS, TRANSFERS, EXPENSES ----------------
  // Partial payment to Akhavan supplier
  treasuryService.recordPayment({
    direction: 'out',
    method: 'transfer',
    cashBankId: bankMellatId,
    partyId: sAkhavan.id,
    amountRial: 350_000_000,
    paymentDate: d(-15),
    referenceNo: 'PAY-SUP-01',
    note: 'علی‌الحساب فاکتور خرید اخوان و استیل البرز',
  }, sysActor, ipAddress);
  paymentsCreated++;

  // Receipt from Arya on account
  treasuryService.recordPayment({
    direction: 'in',
    method: 'transfer',
    cashBankId: bankMellatId,
    partyId: cArya.id,
    amountRial: 40_000_000,
    paymentDate: d(-6),
    referenceNo: 'REC-CUS-01',
    note: 'دریافت بخشی از مانده حساب کابینت آریا',
  }, sysActor, ipAddress);
  paymentsCreated++;

  // Account transfers (keeps every bank & cash box richly populated!)
  treasuryService.recordTransfer({
    fromCashBankId: posMainId,
    toCashBankId: bankMellatId,
    amountRial: 220_000_000,
    paymentDate: d(-4),
    referenceNo: 'TRF-01',
    note: 'تسویه شاپرک به حساب بانک ملت',
  }, sysActor, ipAddress);
  paymentsCreated++;

  treasuryService.recordTransfer({
    fromCashBankId: bankMellatId,
    toCashBankId: pettyCash.id,
    amountRial: 35_000_000,
    paymentDate: d(-7),
    referenceNo: 'TRF-02',
    note: 'شارژ صندوق تنخواه فروشگاه',
  }, sysActor, ipAddress);
  paymentsCreated++;

  treasuryService.recordTransfer({
    fromCashBankId: bankMellatId,
    toCashBankId: bankSaman.id,
    amountRial: 100_000_000,
    paymentDate: d(-3),
    referenceNo: 'TRF-03',
    note: 'انتقال وجه برای پوشش چک‌های بانک سامان',
  }, sysActor, ipAddress);
  paymentsCreated++;

  // Operating expenses across categories
  const expenses: Array<{ cb: number; cat: string; amt: number; day: number; ref: string; note: string }> = [
    { cb: bankMellatId, cat: 'اجاره', amt: 120_000_000, day: -14, ref: 'EXP-101', note: 'اجاره ماهانه فروشگاه و انبار' },
    { cb: bankMellatId, cat: 'برق', amt: 18_500_000, day: -9, ref: 'EXP-102', note: 'قبض برق، آب و اینترنت فروشگاه' },
    { cb: bankSaman.id, cat: 'حقوق', amt: 85_000_000, day: -5, ref: 'EXP-103', note: 'علی‌الحساب حقوق پرسنل فروش' },
    { cb: pettyCash.id, cat: 'حمل', amt: 6_500_000, day: -3, ref: 'EXP-104', note: 'کرایه پیک ارسال فوری سفارش‌ها' },
    { cb: pettyCash.id, cat: 'تبلیغات', amt: 9_000_000, day: -2, ref: 'EXP-105', note: 'چاپ بروشور و بسته‌بندی هدیه' },
  ];
  for (const e of expenses) {
    treasuryService.recordPayment({
      direction: 'out',
      method: 'expense',
      cashBankId: e.cb,
      expenseCategoryId: catByName(e.cat),
      amountRial: e.amt,
      paymentDate: d(e.day),
      referenceNo: e.ref,
      note: e.note,
    }, sysActor, ipAddress);
    paymentsCreated++;
  }

  // Daily Cash Closings (بستن صندوق روزانه)
  const preview3 = treasuryService.previewClosing(cashMainId, d(-3));
  treasuryService.submitClosing({
    cashBankId: cashMainId,
    closingDate: d(-3),
    countedRial: preview3.expectedRial - 200_000,
    note: 'اختلاف جزئی شمارش صندوق - بررسی شد',
  }, sysActor, ipAddress);
  closingsCreated++;

  const preview1 = treasuryService.previewClosing(cashMainId, d(-1));
  treasuryService.submitClosing({
    cashBankId: cashMainId,
    closingDate: d(-1),
    countedRial: preview1.expectedRial,
    note: 'بستن صندوق روز گذشته - کاملاً منطبق',
  }, sysActor, ipAddress);
  closingsCreated++;

  // One small waste adjustment in storage (shows in waste report & P&L)
  const storageWasteQty = db
    .prepare('SELECT COALESCE(SUM(quantity), 0) as q FROM stock_movements WHERE product_id = ? AND warehouse_id = ?')
    .get(sku('FC-KH-205').id, storageId) as { q: number };
  if (storageWasteQty.q >= 2) {
    inventoryService.recordMovement({
      movementType: 'waste',
      productId: sku('FC-KH-205').id,
      warehouseId: storageId,
      quantity: 1,
      movementDate: d(-6),
      note: 'آسیب‌دیدگی کارتن و آبکاری حین جابه‌جایی در انبار',
    }, sysActor, ipAddress, true);
  }

  return {
    skipped: false,
    openingVouchersPosted,
    partiesCreated,
    extraAccountsCreated,
    invoicesCreated,
    paymentsCreated,
    checksCreated,
    closingsCreated,
  };
}

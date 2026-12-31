import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { getDb, closeDb } from './index.ts';

interface SeedProduct {
  sku: string;
  name: string;
  category: string;
  brand: string;
  model: string;
  color: string;
  unit: string;
  secondaryUnit: string;
  secondaryUnitRatio: number;
  retailPriceToman: number;
  colleaguePriceToman: number;
  installerPriceToman: number;
  costToman: number;
  minStock: number;
  maxStock: number;
  warrantyMonths: number;
  tracksSerial: boolean;
  barcode: string;
  extraBarcode?: string;
  imageUrl?: string;
  specs: Array<[string, string]>;
  stockByWh: { shop: number; storage: number; showroom: number };
  serialPrefix?: string;
}

const SAMPLE_PRODUCTS: SeedProduct[] = [
  {
    sku: 'HD-AX-900',
    name: 'هود مورب آکس مدل H900 شیشه‌ای',
    category: 'هود مورب',
    brand: 'آکس',
    model: 'H900',
    color: 'مشکی مات',
    unit: 'دستگاه',
    secondaryUnit: 'کارتن',
    secondaryUnitRatio: 1,
    retailPriceToman: 12800000,
    colleaguePriceToman: 11200000,
    installerPriceToman: 11600000,
    costToman: 9800000,
    minStock: 3,
    maxStock: 20,
    warrantyMonths: 24,
    tracksSerial: true,
    barcode: '6261001009001',
    extraBarcode: '6261001009002',
    imageUrl: '/src/assets/images/product_range_hood_1798494740810.jpg',
    specs: [
      ['عرض', '۹۰ سانتی‌متر'],
      ['قدرت مکش', '۷۰۰ مترمکعب بر ساعت'],
      ['سطح صدا', '۵۶ دسی‌بل'],
      ['نوع فیلتر', 'آلومینیومی سه‌لایه قابل شستشو'],
    ],
    stockByWh: { shop: 3, storage: 6, showroom: 1 },
    serialPrefix: 'AXH900',
  },
  {
    sku: 'HD-BN-702',
    name: 'هود مخفی بیمکث مدل B2072U',
    category: 'هود مخفی',
    brand: 'بیمکث',
    model: 'B2072U',
    color: 'استیل',
    unit: 'دستگاه',
    secondaryUnit: '',
    secondaryUnitRatio: 0,
    retailPriceToman: 9400000,
    colleaguePriceToman: 8300000,
    installerPriceToman: 8600000,
    costToman: 7200000,
    minStock: 4,
    maxStock: 25,
    warrantyMonths: 25,
    tracksSerial: true,
    barcode: '6261002020721',
    imageUrl: '/src/assets/images/product_range_hood_1798494740810.jpg',
    specs: [
      ['عرض', '۷۰ سانتی‌متر'],
      ['قدرت مکش', '۶۰۰ مترمکعب بر ساعت'],
      ['موتور', '۴ دور توربو فلزی'],
    ],
    stockByWh: { shop: 2, storage: 8, showroom: 1 },
    serialPrefix: 'BMB2072',
  },
  {
    sku: 'SK-AL-116',
    name: 'سینک ظرفشویی توکار استیل البرز مدل 736/2',
    category: 'سینک استیل',
    brand: 'استیل البرز',
    model: '736/2',
    color: 'استیل ضدخش',
    unit: 'عدد',
    secondaryUnit: 'کارتن',
    secondaryUnitRatio: 2,
    retailPriceToman: 11500000,
    colleaguePriceToman: 10100000,
    installerPriceToman: 10400000,
    costToman: 8700000,
    minStock: 4,
    maxStock: 18,
    warrantyMonths: 120,
    tracksSerial: false,
    barcode: '6262001007362',
    imageUrl: '/src/assets/images/product_kitchen_sink_1798494740758.jpg',
    specs: [
      ['ابعاد', '۱۱۶ در ۵۰ سانتی‌متر'],
      ['عمق لگن', '۲۰ سانتی‌متر'],
      ['ضخامت ورق', '۰.۸ میلی‌متر'],
      ['تعداد لگن', 'دو لگن'],
    ],
    stockByWh: { shop: 2, storage: 5, showroom: 1 },
  },
  {
    sku: 'SK-GR-860',
    name: 'سینک گرانیتی فونیکس مدل P860 دو لگن',
    category: 'سینک گرانیتی',
    brand: 'فونیکس',
    model: 'P860',
    color: 'طوسی سنگی',
    unit: 'عدد',
    secondaryUnit: '',
    secondaryUnitRatio: 0,
    retailPriceToman: 8900000,
    colleaguePriceToman: 7800000,
    installerPriceToman: 8100000,
    costToman: 6600000,
    minStock: 3,
    maxStock: 15,
    warrantyMonths: 60,
    tracksSerial: false,
    barcode: '6262003008605',
    imageUrl: '/src/assets/images/product_kitchen_sink_1798494740758.jpg',
    specs: [
      ['ابعاد', '۸۶ در ۵۰ سانتی‌متر'],
      ['جنس', 'گرانیت کوارتز ۸۰ درصد'],
      ['مقاومت حرارتی', 'تا ۲۸۰ درجه سانتی‌گراد'],
    ],
    stockByWh: { shop: 1, storage: 1, showroom: 1 },
  },
  {
    sku: 'CK-CN-504',
    name: 'اجاق گاز صفحه‌ای شیشه‌ای کن مدل G504',
    category: 'اجاق گاز صفحه‌ای',
    brand: 'کن',
    model: 'G504',
    color: 'مشکی',
    unit: 'دستگاه',
    secondaryUnit: '',
    secondaryUnitRatio: 0,
    retailPriceToman: 16400000,
    colleaguePriceToman: 14700000,
    installerPriceToman: 15100000,
    costToman: 12900000,
    minStock: 3,
    maxStock: 15,
    warrantyMonths: 24,
    tracksSerial: true,
    barcode: '6263001005047',
    imageUrl: '/src/assets/images/product_gas_cooktop_1798494742326.jpg',
    specs: [
      ['تعداد شعله', '۵ شعله (پلوپز وسط)'],
      ['عرض', '۹۰ سانتی‌متر'],
      ['سرشعله و ترموکوپل', 'ساباف ایتالیا'],
      ['جنس شبکه', 'چدنی سنگین'],
    ],
    stockByWh: { shop: 2, storage: 4, showroom: 1 },
    serialPrefix: 'CNG504',
  },
  {
    sku: 'CK-DM-511',
    name: 'اجاق گاز صفحه‌ای استیل داتیس مدل DG-511',
    category: 'اجاق گاز صفحه‌ای',
    brand: 'داتیس',
    model: 'DG-511',
    color: 'استیل خش‌دار',
    unit: 'دستگاه',
    secondaryUnit: '',
    secondaryUnitRatio: 0,
    retailPriceToman: 14200000,
    colleaguePriceToman: 12600000,
    installerPriceToman: 13000000,
    costToman: 11000000,
    minStock: 3,
    maxStock: 14,
    warrantyMonths: 18,
    tracksSerial: true,
    barcode: '6263002005118',
    imageUrl: '/src/assets/images/product_gas_cooktop_1798494742326.jpg',
    specs: [
      ['تعداد شعله', '۵ شعله'],
      ['عرض', '۸۷ سانتی‌متر'],
      ['فندک', 'اتوماتیک صفر ثانیه'],
    ],
    stockByWh: { shop: 1, storage: 2, showroom: 0 },
    serialPrefix: 'DTDG511',
  },
  {
    sku: 'OV-AK-681',
    name: 'فر توکار برقی اخوان مدل F25 لمسی',
    category: 'فر توکار',
    brand: 'اخوان',
    model: 'F25',
    color: 'شیشه مشکی و استیل',
    unit: 'دستگاه',
    secondaryUnit: '',
    secondaryUnitRatio: 0,
    retailPriceToman: 28500000,
    colleaguePriceToman: 25600000,
    installerPriceToman: 26300000,
    costToman: 22400000,
    minStock: 2,
    maxStock: 10,
    warrantyMonths: 20,
    tracksSerial: true,
    barcode: '6264001000253',
    imageUrl: '/src/assets/images/product_builtin_oven_1798494740845.jpg',
    specs: [
      ['گنجایش', '۷۰ لیتر'],
      ['تعداد برنامه‌های پخت', '۱۰ برنامه'],
      ['رده انرژی', 'A'],
      ['تایمر', 'دیجیتال لمسی'],
    ],
    stockByWh: { shop: 1, storage: 3, showroom: 1 },
    serialPrefix: 'AKF25',
  },
  {
    sku: 'OV-SL-990',
    name: 'فر توکار برق و گاز استیل البرز مدل S990',
    category: 'فر توکار',
    brand: 'استیل البرز',
    model: 'S990',
    color: 'مشکی',
    unit: 'دستگاه',
    secondaryUnit: '',
    secondaryUnitRatio: 0,
    retailPriceToman: 31200000,
    colleaguePriceToman: 28100000,
    installerPriceToman: 28900000,
    costToman: 24900000,
    minStock: 2,
    maxStock: 8,
    warrantyMonths: 24,
    tracksSerial: true,
    barcode: '6264002009901',
    imageUrl: '/src/assets/images/product_builtin_oven_1798494740845.jpg',
    specs: [
      ['گنجایش', '۷۸ لیتر'],
      ['نوع انرژی', 'برق و گاز'],
      ['ریل', 'تلسکوپی'],
    ],
    stockByWh: { shop: 0, storage: 2, showroom: 1 },
    serialPrefix: 'SLS990',
  },
  {
    sku: 'FC-KW-310',
    name: 'شیر ظرفشویی شاوری شودر مدل آرتا نیکل مات',
    category: 'شیر ظرفشویی',
    brand: 'شودر',
    model: 'آرتا',
    color: 'نیکل مات',
    unit: 'عدد',
    secondaryUnit: 'کارتن',
    secondaryUnitRatio: 6,
    retailPriceToman: 6850000,
    colleaguePriceToman: 5900000,
    installerPriceToman: 6150000,
    costToman: 4950000,
    minStock: 5,
    maxStock: 30,
    warrantyMonths: 60,
    tracksSerial: false,
    barcode: '6265001003109',
    imageUrl: '/src/assets/images/product_kitchen_faucet_1798494742240.jpg',
    specs: [
      ['نوع علم', 'شاوری شلنگ‌دار دومنظوره'],
      ['کارتریج', 'سرامیکی ۳۵ میلی‌متری'],
      ['آلیاژ تنه', 'برنج استاندارد'],
    ],
    stockByWh: { shop: 6, storage: 12, showroom: 1 },
  },
  {
    sku: 'FC-KH-205',
    name: 'شیر روشویی پایه بلند قهرمان مدل الیزه',
    category: 'شیر روشویی',
    brand: 'قهرمان',
    model: 'الیزه',
    color: 'کروم براق',
    unit: 'عدد',
    secondaryUnit: 'کارتن',
    secondaryUnitRatio: 8,
    retailPriceToman: 3450000,
    colleaguePriceToman: 2950000,
    installerPriceToman: 3100000,
    costToman: 2450000,
    minStock: 6,
    maxStock: 40,
    warrantyMonths: 60,
    tracksSerial: false,
    barcode: '6265002002054',
    imageUrl: '/src/assets/images/product_kitchen_faucet_1798494742240.jpg',
    specs: [
      ['ارتفاع', '۲۷ سانتی‌متر'],
      ['پرلاتور', 'کاهنده مصرف آب'],
    ],
    stockByWh: { shop: 4, storage: 16, showroom: 1 },
  },
  {
    sku: 'WC-GL-401',
    name: 'توالت فرنگی یک‌تکه گلسار مدل آدرین تخلیه توربوجت',
    category: 'توالت فرنگی',
    brand: 'گلسار',
    model: 'آدرین',
    color: 'سفید براق',
    unit: 'عدد',
    secondaryUnit: '',
    secondaryUnitRatio: 0,
    retailPriceToman: 9800000,
    colleaguePriceToman: 8600000,
    installerPriceToman: 8900000,
    costToman: 7400000,
    minStock: 3,
    maxStock: 16,
    warrantyMonths: 60,
    tracksSerial: false,
    barcode: '6266001004012',
    specs: [
      ['سیستم تخلیه', 'توربوجت واش‌دان'],
      ['آکس تخلیه', '۲۲ تا ۲۴ سانتی‌متر'],
      ['درب', 'آرام‌بند'],
    ],
    stockByWh: { shop: 2, storage: 6, showroom: 1 },
  },
  {
    sku: 'WC-MR-180',
    name: 'فلاش‌تانک توکار مروارید مدل Slim باریک',
    category: 'تجهیزات سرویس',
    brand: 'مروارید',
    model: 'Slim',
    color: 'آبی/سفید',
    unit: 'عدد',
    secondaryUnit: 'کارتن',
    secondaryUnitRatio: 4,
    retailPriceToman: 4600000,
    colleaguePriceToman: 3950000,
    installerPriceToman: 4100000,
    costToman: 3300000,
    minStock: 4,
    maxStock: 20,
    warrantyMonths: 36,
    tracksSerial: false,
    barcode: '6266002001809',
    specs: [
      ['ضخامت مخزن', '۸ سانتی‌متر'],
      ['نوع کلید', 'دوزمانه'],
    ],
    stockByWh: { shop: 1, storage: 2, showroom: 0 },
  },
];

export function seedDatabase(db: DatabaseSync, createdByUserId: number | null = null): {
  categoriesCreated: number;
  productsCreated: number;
  movementsCreated: number;
  serialsCreated: number;
} {
  const existingProducts = (db.prepare('SELECT COUNT(*) as c FROM products').get() as { c: number }).c;
  if (existingProducts > 0) {
    return { categoriesCreated: 0, productsCreated: 0, movementsCreated: 0, serialsCreated: 0 };
  }

  const now = new Date().toISOString();
  const today = now.slice(0, 10);

  const insertCat = db.prepare(
    'INSERT INTO categories (name, parent_id, sort_order, created_at) VALUES (?, ?, ?, ?)'
  );
  const catMap = new Map<string, number>();

  const addCat = (name: string, parentName: string | null, sortOrder: number): number => {
    const parentId = parentName ? catMap.get(parentName) ?? null : null;
    const res = insertCat.run(name, parentId, sortOrder, now);
    const id = Number(res.lastInsertRowid);
    catMap.set(name, id);
    return id;
  };

  addCat('تجهیزات آشپزخانه', null, 1);
  addCat('هود آشپزخانه', 'تجهیزات آشپزخانه', 1);
  addCat('هود مورب', 'هود آشپزخانه', 1);
  addCat('هود مخفی', 'هود آشپزخانه', 2);
  addCat('سینک ظرفشویی', 'تجهیزات آشپزخانه', 2);
  addCat('سینک استیل', 'سینک ظرفشویی', 1);
  addCat('سینک گرانیتی', 'سینک ظرفشویی', 2);
  addCat('اجاق گاز صفحه‌ای', 'تجهیزات آشپزخانه', 3);
  addCat('فر توکار', 'تجهیزات آشپزخانه', 4);

  addCat('شیرآلات بهداشتی', null, 2);
  addCat('شیر ظرفشویی', 'شیرآلات بهداشتی', 1);
  addCat('شیر روشویی', 'شیرآلات بهداشتی', 2);

  addCat('چینی بهداشتی', null, 3);
  addCat('توالت فرنگی', 'چینی بهداشتی', 1);
  addCat('تجهیزات سرویس', 'چینی بهداشتی', 2);

  const warehouses = db.prepare('SELECT id, type FROM warehouses ORDER BY id ASC').all() as Array<{
    id: number;
    type: 'shop' | 'storage' | 'showroom';
  }>;
  const whByType = new Map<string, number>();
  for (const w of warehouses) {
    if (!whByType.has(w.type)) whByType.set(w.type, w.id);
  }
  const shopId = whByType.get('shop') ?? warehouses[0]?.id;
  const storageId = whByType.get('storage') ?? shopId;
  const showroomId = whByType.get('showroom') ?? shopId;

  const insertProd = db.prepare(`
    INSERT INTO products (
      sku, name, category_id, brand, model, color, unit, secondary_unit, secondary_unit_ratio,
      retail_price_rial, colleague_price_rial, installer_price_rial, last_cost_rial, avg_cost_rial,
      min_stock, max_stock, warranty_months, tracks_serial, is_active, description, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
  `);
  const insertBarcode = db.prepare(
    'INSERT INTO product_barcodes (product_id, barcode, is_primary, label, created_at) VALUES (?, ?, ?, ?, ?)'
  );
  const insertSpec = db.prepare(
    'INSERT INTO product_specs (product_id, spec_key, spec_value, sort_order) VALUES (?, ?, ?, ?)'
  );
  const insertImage = db.prepare(
    'INSERT INTO product_images (product_id, url, is_primary, sort_order, created_at) VALUES (?, ?, 1, 0, ?)'
  );
  const insertMove = db.prepare(`
    INSERT INTO stock_movements (
      product_id, warehouse_id, movement_type, quantity, unit_cost_rial,
      reference_type, reference_id, batch_id, note, movement_date, created_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)
  `);
  const insertSerial = db.prepare(`
    INSERT INTO product_serials (
      product_id, warehouse_id, serial_number, status, warranty_months, warranty_expires_at, note, created_at, updated_at
    ) VALUES (?, ?, ?, 'in_stock', ?, NULL, 'موجودی اول دوره', ?, ?)
  `);

  let movementsCreated = 0;
  let serialsCreated = 0;

  for (const p of SAMPLE_PRODUCTS) {
    const costRial = p.costToman * 10;
    const res = insertProd.run(
      p.sku,
      p.name,
      catMap.get(p.category) ?? null,
      p.brand,
      p.model,
      p.color,
      p.unit,
      p.secondaryUnit,
      p.secondaryUnitRatio,
      p.retailPriceToman * 10,
      p.colleaguePriceToman * 10,
      p.installerPriceToman * 10,
      costRial,
      costRial,
      p.minStock,
      p.maxStock,
      p.warrantyMonths,
      p.tracksSerial ? 1 : 0,
      '',
      now,
      now
    );
    const productId = Number(res.lastInsertRowid);

    insertBarcode.run(productId, p.barcode, 1, 'بارکد اصلی', now);
    if (p.extraBarcode) {
      insertBarcode.run(productId, p.extraBarcode, 0, 'بارکد کارتن', now);
    }

    p.specs.forEach(([k, v], idx) => {
      insertSpec.run(productId, k, v, idx);
    });

    if (p.imageUrl) {
      insertImage.run(productId, p.imageUrl, now);
    }

    const whEntries: Array<[number, number]> = [
      [shopId, p.stockByWh.shop],
      [storageId, p.stockByWh.storage],
      [showroomId, p.stockByWh.showroom],
    ];

    let serialSeq = 1;
    const batchId = `SEED-${crypto.randomUUID().slice(0, 8)}`;

    for (const [whId, qty] of whEntries) {
      if (!whId || qty <= 0) continue;
      insertMove.run(
        productId,
        whId,
        'opening',
        qty,
        costRial,
        'seed',
        batchId,
        'موجودی اولیه فروشگاه',
        today,
        createdByUserId,
        now
      );
      movementsCreated++;

      if (p.tracksSerial && p.serialPrefix) {
        for (let i = 0; i < qty; i++) {
          const sn = `${p.serialPrefix}-${String(serialSeq).padStart(4, '0')}`;
          insertSerial.run(productId, whId, sn, p.warrantyMonths, now, now);
          serialSeq++;
          serialsCreated++;
        }
      }
    }
  }

  // Seed default chart-of-accounts entries for future accounting phase
  const accCount = (db.prepare('SELECT COUNT(*) as c FROM accounts').get() as { c: number }).c;
  if (accCount === 0) {
    const insAcc = db.prepare(
      'INSERT INTO accounts (code, name, type, parent_id, is_system, is_active) VALUES (?, ?, ?, NULL, 1, 1)'
    );
    insAcc.run('1101', 'صندوق فروشگاه', 'asset');
    insAcc.run('1102', 'بانک و کارت‌خوان', 'asset');
    insAcc.run('1103', 'اسناد دریافتنی (چک مشتریان)', 'asset');
    insAcc.run('1104', 'حساب‌های دریافتنی', 'asset');
    insAcc.run('1201', 'موجودی کالا', 'asset');
    insAcc.run('2101', 'حساب‌های پرداختنی تامین‌کنندگان', 'liability');
    insAcc.run('2102', 'اسناد پرداختنی', 'liability');
    insAcc.run('3101', 'سرمایه', 'equity');
    insAcc.run('4101', 'فروش کالا', 'revenue');
    insAcc.run('5101', 'بهای تمام‌شده کالای فروش‌رفته', 'expense');
  }

  return {
    categoriesCreated: catMap.size,
    productsCreated: SAMPLE_PRODUCTS.length,
    movementsCreated,
    serialsCreated,
  };
}

// Allow running via `npm run seed`
if (process.argv[1] && process.argv[1].endsWith('seed.ts')) {
  const db = getDb();
  const res = seedDatabase(db, null);
  const existingUser = db
    .prepare(
      'SELECT id, username, full_name, role, is_active, created_at FROM users ORDER BY id ASC LIMIT 1'
    )
    .get() as
    | { id: number; username: string; full_name: string; role: 'admin' | 'accountant' | 'cashier' | 'warehouse'; is_active: number; created_at: string }
    | undefined;
  const { seedDemoData } = await import('./seedDemo.ts');
  const actor = existingUser
    ? {
        id: existingUser.id,
        username: existingUser.username,
        fullName: existingUser.full_name,
        role: existingUser.role,
        isActive: Boolean(existingUser.is_active),
        createdAt: existingUser.created_at,
      }
    : null;
  const demo = seedDemoData(actor);
  console.log('Seed completed:', { ...res, demo });
  closeDb();
}

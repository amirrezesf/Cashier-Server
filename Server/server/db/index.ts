import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config, ensureDirectories } from '../config.ts';
import { migrations } from './migrations/001_initial_schema.ts';
import { migration002, type MigrationV2 } from './migrations/002_phase2_sales_pos.ts';
import { migration003 } from './migrations/003_phase3_treasury.ts';
import { migration004 } from './migrations/004_phase4_accounting.ts';
import { migration005 } from './migrations/005_bulk_price_batches.ts';
import { isoToJalali, jalaliMonthLength, jalaliToIsoDate, todayIsoDate } from '../../shared/jalali.ts';

const allMigrations: MigrationV2[] = [...migrations, migration002, migration003, migration004, migration005];

interface StoreDbContext {
  storeSlug: string;
  dbPath: string;
  db: DatabaseSync;
}

const storeDbStorage = new AsyncLocalStorage<StoreDbContext>();
const storeDbCache = new Map<string, DatabaseSync>();

let dbInstance: DatabaseSync | null = null;

function configurePragmas(db: DatabaseSync): void {
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
}

function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>;
  const applied = new Set(appliedRows.map((r) => r.version));

  const ordered = [...allMigrations].sort((a, b) => a.version - b.version);
  for (const mig of ordered) {
    if (applied.has(mig.version)) continue;
    if (mig.disableForeignKeys) {
      db.exec('PRAGMA foreign_keys = OFF;');
    }
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(mig.sql);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        mig.version,
        mig.name,
        new Date().toISOString()
      );
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      if (mig.disableForeignKeys) {
        db.exec('PRAGMA foreign_keys = ON;');
      }
    }
  }
}

function ensureDefaultSettingsAndWarehouses(db: DatabaseSync): void {
  const now = new Date().toISOString();
  const defaults: Array<[string, string]> = [
    ['shopName', 'فروشگاه تجهیزات آشپزخانه و لوازم خانگی'],
    ['displayCurrency', 'toman'],
    ['allowNegativeStock', 'false'],
    ['defaultLabelSize', '50x30'],
    ['phone', ''],
    ['address', ''],
    ['vatRate', '10'],
    ['shopLogoUrl', ''],
    ['invoiceHeader', ''],
    ['invoiceFooter', 'از خرید شما سپاسگزاریم. اعتبار گارانتی مطابق مندرجات برگه گارانتی است.'],
    ['economicCode', ''],
    ['nationalId', ''],
    ['postalCode', ''],
    ['warrantyTerms', 'گارانتی شامل عیوب فنی و کارخانه‌ای با ارائه این برگه و شماره سریال دستگاه است. آسیب‌های فیزیکی و نوسان برق مشمول گارانتی نیست.'],
  ];
  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)'
  );
  for (const [key, value] of defaults) {
    insertSetting.run(key, value, now);
  }

  const whCount = (db.prepare('SELECT COUNT(*) as c FROM warehouses').get() as { c: number }).c;
  if (whCount === 0) {
    const insertWh = db.prepare(
      'INSERT INTO warehouses (name, code, type, address, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)'
    );
    insertWh.run('فروشگاه اصلی', 'SHOP-01', 'shop', 'طبقه همکف - بخش فروش', now);
    insertWh.run('انبار مرکزی', 'STR-01', 'storage', 'انبار پشتی فروشگاه', now);
    insertWh.run('نمایشگاه', 'SHW-01', 'showroom', 'ویترین و نمونه‌های نمایشگاهی', now);
  }

  const cbCount = (db.prepare('SELECT COUNT(*) as c FROM cash_banks').get() as { c: number }).c;
  if (cbCount === 0) {
    const insertCb = db.prepare(
      'INSERT INTO cash_banks (name, type, account_number, card_number, iban, is_active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)'
    );
    insertCb.run('صندوق نقدی فروشگاه', 'cash', '', '', '', now);
    insertCb.run('دستگاه کارتخوان اصلی', 'pos', '', '', '', now);
    insertCb.run('حساب بانکی اصلی', 'bank', '', '', '', now);
  }

  const expCount = (db.prepare('SELECT COUNT(*) as c FROM expense_categories').get() as { c: number }).c;
  if (expCount === 0) {
    const insertExp = db.prepare(
      'INSERT OR IGNORE INTO expense_categories (name, note, is_active, created_at) VALUES (?, ?, 1, ?)'
    );
    const defaultCats = [
      'اجاره فروشگاه و انبار',
      'برق، آب، گاز و اینترنت',
      'حقوق و دستمزد',
      'حمل و نقل و باربری',
      'تبلیغات و بسته‌بندی',
      'تعمیرات و نگهداری',
      'هزینه‌های متفرقه',
    ];
    for (const c of defaultCats) {
      insertExp.run(c, '', now);
    }
  }

  const smsDefaults: Array<[string, string, string]> = [
    [
      'check_due_soon',
      'یادآور سررسید نزدیک چک',
      '{name} گرامی، یادآور می‌شویم چک شماره {checkNumber} به مبلغ {amount} در تاریخ {dueDate} سررسید می‌شود. {shopName}',
    ],
    [
      'check_overdue',
      'یادآور چک سررسید گذشته',
      '{name} گرامی، چک شماره {checkNumber} به مبلغ {amount} با سررسید {dueDate} نیاز به پیگیری دارد. لطفاً با {shopName} تماس بگیرید.',
    ],
    [
      'installment_due_soon',
      'یادآور سررسید نزدیک قسط',
      '{name} گرامی، قسط قرارداد {planNumber} به مبلغ {amount} در تاریخ {dueDate} سررسید می‌شود. {shopName}',
    ],
    [
      'installment_overdue',
      'یادآور قسط معوق',
      '{name} گرامی، قسط معوق قرارداد {planNumber} به مبلغ {amount} (سررسید {dueDate}) پرداخت نشده است. لطفاً با {shopName} هماهنگ فرمایید.',
    ],
  ];
  const insertSms = db.prepare(
    'INSERT OR IGNORE INTO sms_templates (key, title, body, is_active, updated_at) VALUES (?, ?, ?, 1, ?)'
  );
  for (const [key, title, body] of smsDefaults) {
    insertSms.run(key, title, body, now);
  }
}

export function ensureDefaultChartOfAccounts(db: DatabaseSync): void {
  const now = new Date().toISOString();
  const seed: Array<{
    code: string;
    name: string;
    type: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
    level: 'group' | 'general' | 'subsidiary' | 'detail';
    parentCode: string | null;
    isSystem: number;
    description?: string;
  }> = [
    // Level 1: Groups (گروه)
    { code: '1', name: 'دارایی‌ها', type: 'asset', level: 'group', parentCode: null, isSystem: 1 },
    { code: '2', name: 'بدهی‌ها', type: 'liability', level: 'group', parentCode: null, isSystem: 1 },
    { code: '3', name: 'حقوق صاحبان سرمایه', type: 'equity', level: 'group', parentCode: null, isSystem: 1 },
    { code: '4', name: 'درآمدها', type: 'revenue', level: 'group', parentCode: null, isSystem: 1 },
    { code: '5', name: 'بهای تمام‌شده و هزینه‌ها', type: 'expense', level: 'group', parentCode: null, isSystem: 1 },

    // Level 2: General (کل)
    { code: '11', name: 'دارایی‌های جاری', type: 'asset', level: 'general', parentCode: '1', isSystem: 1 },
    { code: '21', name: 'بدهی‌های جاری', type: 'liability', level: 'general', parentCode: '2', isSystem: 1 },
    { code: '31', name: 'سرمایه و سود انباشته', type: 'equity', level: 'general', parentCode: '3', isSystem: 1 },
    { code: '41', name: 'درآمدهای عملیاتی', type: 'revenue', level: 'general', parentCode: '4', isSystem: 1 },
    { code: '51', name: 'بهای تمام‌شده و هزینه‌های عملیاتی', type: 'expense', level: 'general', parentCode: '5', isSystem: 1 },

    // Level 3: Subsidiary (معین)
    { code: '1101', name: 'صندوق نقدی', type: 'asset', level: 'subsidiary', parentCode: '11', isSystem: 1 },
    { code: '1102', name: 'بانک‌ها', type: 'asset', level: 'subsidiary', parentCode: '11', isSystem: 1 },
    { code: '1103', name: 'دریافتنی کارتخوان (POS)', type: 'asset', level: 'subsidiary', parentCode: '11', isSystem: 1 },
    { code: '1104', name: 'حساب‌های دریافتنی تجاری', type: 'asset', level: 'subsidiary', parentCode: '11', isSystem: 1 },
    { code: '1105', name: 'اسناد دریافتنی (چک‌های دریافتی)', type: 'asset', level: 'subsidiary', parentCode: '11', isSystem: 1 },
    { code: '1106', name: 'موجودی کالا', type: 'asset', level: 'subsidiary', parentCode: '11', isSystem: 1 },
    { code: '1107', name: 'مالیات بر ارزش افزوده خرید', type: 'asset', level: 'subsidiary', parentCode: '11', isSystem: 1 },

    { code: '2101', name: 'حساب‌های پرداختنی تجاری', type: 'liability', level: 'subsidiary', parentCode: '21', isSystem: 1 },
    { code: '2102', name: 'اسناد پرداختنی (چک‌های صادره)', type: 'liability', level: 'subsidiary', parentCode: '21', isSystem: 1 },
    { code: '2103', name: 'مالیات بر ارزش افزوده فروش', type: 'liability', level: 'subsidiary', parentCode: '21', isSystem: 1 },
    { code: '2104', name: 'کمیسیون و حق‌الزحمه نصابان پرداختنی', type: 'liability', level: 'subsidiary', parentCode: '21', isSystem: 1 },

    { code: '3101', name: 'سرمایه اولیه', type: 'equity', level: 'subsidiary', parentCode: '31', isSystem: 1 },
    { code: '3102', name: 'سود و زیان انباشته', type: 'equity', level: 'subsidiary', parentCode: '31', isSystem: 1 },
    { code: '3103', name: 'خلاصه سود و زیان سال جاری', type: 'equity', level: 'subsidiary', parentCode: '31', isSystem: 1 },

    { code: '4101', name: 'درآمد فروش کالا', type: 'revenue', level: 'subsidiary', parentCode: '41', isSystem: 1 },
    { code: '4102', name: 'تخفیفات و برگشت از فروش', type: 'revenue', level: 'subsidiary', parentCode: '41', isSystem: 1, description: 'حساب کاهنده درآمد فروش' },
    { code: '4103', name: 'درآمد خدمات ارسال و نصب', type: 'revenue', level: 'subsidiary', parentCode: '41', isSystem: 1 },
    { code: '4104', name: 'اضافی انبار و تعدیلات مثبت', type: 'revenue', level: 'subsidiary', parentCode: '41', isSystem: 1 },

    { code: '5101', name: 'بهای تمام‌شده کالای فروش‌رفته', type: 'expense', level: 'subsidiary', parentCode: '51', isSystem: 1 },
    { code: '5102', name: 'هزینه‌های عملیاتی فروشگاه', type: 'expense', level: 'subsidiary', parentCode: '51', isSystem: 1 },
    { code: '5103', name: 'کسری و ضایعات انبار', type: 'expense', level: 'subsidiary', parentCode: '51', isSystem: 1 },
    { code: '5104', name: 'هزینه کمیسیون نصابان', type: 'expense', level: 'subsidiary', parentCode: '51', isSystem: 1 },

    // Level 4: Default Details (تفصیلی)
    { code: '110101', name: 'صندوق اصلی فروشگاه', type: 'asset', level: 'detail', parentCode: '1101', isSystem: 0 },
    { code: '110201', name: 'حساب بانکی اصلی', type: 'asset', level: 'detail', parentCode: '1102', isSystem: 0 },
    { code: '110301', name: 'کارتخوان اصلی', type: 'asset', level: 'detail', parentCode: '1103', isSystem: 0 },
  ];

  const getByCode = db.prepare('SELECT id FROM accounts WHERE code = ?');
  const insertAcc = db.prepare(
    `INSERT OR IGNORE INTO accounts (code, name, type, level, parent_id, description, is_system, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
  );
  for (const row of seed) {
    const parent = row.parentCode
      ? (getByCode.get(row.parentCode) as unknown as { id: number } | undefined)
      : undefined;
    insertAcc.run(
      row.code,
      row.name,
      row.type,
      row.level,
      parent ? parent.id : null,
      row.description || '',
      row.isSystem
    );
  }

  // Ensure at least one open fiscal year exists for the current Jalali year
  const fyCount = (db.prepare('SELECT COUNT(*) as c FROM fiscal_years').get() as unknown as { c: number }).c;
  if (fyCount === 0) {
    const j = isoToJalali(todayIsoDate());
    const startIso = jalaliToIsoDate(j.jy, 1, 1);
    const endDay = jalaliMonthLength(j.jy, 12);
    const endIso = jalaliToIsoDate(j.jy, 12, endDay);
    db.prepare(
      `INSERT OR IGNORE INTO fiscal_years (name, start_date, end_date, status, created_at)
       VALUES (?, ?, ?, 'open', ?)`
    ).run(`سال مالی ${j.jy}`, startIso, endIso, now);
  }
}

export function openStoreDb(dbPath: string, defaultShopName?: string): DatabaseSync {
  const resolved = path.resolve(dbPath);
  const existing = storeDbCache.get(resolved);
  if (existing) return existing;
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const db = new DatabaseSync(resolved);
  configurePragmas(db);
  runMigrations(db);
  ensureDefaultSettingsAndWarehouses(db);
  if (defaultShopName) {
    db.prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES ('shopName', ?, ?)
       ON CONFLICT(key) DO NOTHING`
    ).run(defaultShopName, new Date().toISOString());
  }
  ensureDefaultChartOfAccounts(db);
  storeDbCache.set(resolved, db);
  return db;
}

export function closeStoreDb(dbPath: string): void {
  const resolved = path.resolve(dbPath);
  const existing = storeDbCache.get(resolved);
  if (!existing) return;
  try {
    existing.close();
  } finally {
    storeDbCache.delete(resolved);
  }
}

export function closeAllStoreDbs(): void {
  for (const [key, db] of storeDbCache.entries()) {
    try {
      db.close();
    } catch {
      // Ignore close errors during shutdown
    }
    storeDbCache.delete(key);
  }
}

export function runWithStoreDb<T>(storeSlug: string, dbPath: string, fn: () => T): T {
  const resolved = path.resolve(dbPath);
  const db = openStoreDb(resolved);
  return storeDbStorage.run({ storeSlug, dbPath: resolved, db }, fn);
}

export function getActiveStoreSlug(): string | null {
  return storeDbStorage.getStore()?.storeSlug ?? null;
}

export function getDb(): DatabaseSync {
  const storeCtx = storeDbStorage.getStore();
  if (storeCtx) return storeCtx.db;
  if (dbInstance) return dbInstance;
  ensureDirectories();
  const db = new DatabaseSync(config.dbPath);
  configurePragmas(db);
  runMigrations(db);
  ensureDefaultSettingsAndWarehouses(db);
  ensureDefaultChartOfAccounts(db);
  dbInstance = db;
  return db;
}

export function closeDb(): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } finally {
      dbInstance = null;
    }
  }
}

export function reopenDb(): DatabaseSync {
  closeDb();
  return getDb();
}

export function withTransaction<T>(fn: (db: DatabaseSync) => T): T {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn(db);
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback errors if transaction already ended
    }
    throw err;
  }
}

export function createInMemoryTestDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  configurePragmas(db);
  runMigrations(db);
  ensureDefaultChartOfAccounts(db);
  return db;
}

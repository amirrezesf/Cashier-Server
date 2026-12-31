import type { ReportKey } from './types.ts';

export type FeatureKey =
  | 'checks'
  | 'installments'
  | 'proforma'
  | 'consignment'
  | 'serials'
  | 'warehouses'
  | 'stockCounts'
  | 'barcodeLabels'
  | 'delivery'
  | 'smsReminders'
  | 'accounting';

export type FeatureGroup = 'sales' | 'stock' | 'services';

export type FeatureFlags = Record<FeatureKey, boolean>;

export interface FeatureDefinition {
  key: FeatureKey;
  group: FeatureGroup;
  label: string;
  description: string;
  defaultEnabled: boolean;
  unavailableReason?: string;
}

export interface AlwaysOnFeatureDefinition {
  key: string;
  label: string;
  description: string;
}

export interface FeatureBlocker {
  key: FeatureKey;
  label: string;
  count: number;
  reason: string;
}

export interface MissingSerialProduct {
  productId: number;
  sku: string;
  name: string;
  warehouseId: number | null;
  warehouseName: string | null;
  stockQty: number;
  serialCount: number;
  missingQty: number;
  tracksSerial: boolean;
}

export const FEATURE_GROUP_LABELS: Record<FeatureGroup, string> = {
  sales: 'روش فروش',
  stock: 'مدیریت انبار',
  services: 'خدمات و ابزارهای جانبی',
};

export const ALWAYS_ON_FEATURES: AlwaysOnFeatureDefinition[] = [
  {
    key: 'products',
    label: 'کالاها و دسته‌بندی',
    description: 'ثبت کالاها، قیمت‌ها، بارکدها و دسته‌بندی فروشگاه همیشه فعال است.',
  },
  {
    key: 'stock',
    label: 'موجودی و ورود و خروج انبار',
    description: 'ثبت موجودی، رسید و حواله و محاسبه بهای تمام‌شده میانگین همیشه فعال است.',
  },
  {
    key: 'invoices',
    label: 'فاکتور فروش و خرید',
    description: 'صدور فاکتور فروش، خرید و برگشتی در صندوق و مدیریت همیشه فعال است.',
  },
  {
    key: 'parties',
    label: 'مشتریان و تأمین‌کنندگان',
    description: 'مدیریت حساب مشتریان، فروشندگان و گردش مالی آن‌ها همیشه فعال است.',
  },
  {
    key: 'treasury',
    label: 'صندوق و بانک',
    description: 'ثبت دریافت، پرداخت، هزینه‌ها و بستن صندوق روزانه همیشه فعال است.',
  },
  {
    key: 'users',
    label: 'کاربران و سطح دسترسی',
    description: 'تعریف نقش‌های مدیر، فروشنده، انباردار و حسابدار همیشه فعال است.',
  },
  {
    key: 'backup',
    label: 'پشتیبان‌گیری و بازیابی',
    description: 'تهیه نسخه پشتیبان و بازیابی اطلاعات دیتابیس همیشه فعال است.',
  },
];

export const OPTIONAL_FEATURES: FeatureDefinition[] = [
  // Step 3: How you sell
  {
    key: 'checks',
    group: 'sales',
    label: 'چک‌ها',
    description: 'ثبت چک‌های دریافتی و پرداختی با پیگیری تاریخ سررسید، واگذاری و وصول را فعال می‌کند.',
    defaultEnabled: true,
  },
  {
    key: 'installments',
    group: 'sales',
    label: 'فروش اقساطی',
    description: 'امکان ساخت قرارداد اقساطی، دفترچه قسط، ثبت پرداخت جزئی و پیگیری معوقات را اضافه می‌کند.',
    defaultEnabled: true,
  },
  {
    key: 'proforma',
    group: 'sales',
    label: 'پیش‌فاکتور',
    description: 'اجازه می‌دهد قبل از فروش قطعی پیش‌فاکتور صادر کنید و بعداً آن را به فاکتور فروش تبدیل کنید.',
    defaultEnabled: true,
  },
  {
    key: 'consignment',
    group: 'sales',
    label: 'حواله امانی',
    description: 'مدیریت کالاهایی که به صورت امانی نزد مشتری یا همکار می‌ماند را اضافه می‌کند.',
    defaultEnabled: false,
    unavailableReason:
      'این بخش تا تکمیل ثبت خروج، بازگشت، تسویه امانی و اسناد حسابداری مربوطه غیرفعال است و فعلاً امکان فعال‌سازی ندارد.',
  },

  // Step 4: How you manage stock
  {
    key: 'serials',
    group: 'stock',
    label: 'شماره سریال و گارانتی',
    description: 'ثبت شماره سریال یکتا برای هر دستگاه و محاسبه خودکار تاریخ پایان گارانتی را فعال می‌کند.',
    defaultEnabled: true,
  },
  {
    key: 'warehouses',
    group: 'stock',
    label: 'چند انبار',
    description: 'امکان تعریف چند انبار مجزا و ثبت حواله انتقال کالا بین انبارها را اضافه می‌کند.',
    defaultEnabled: false,
  },
  {
    key: 'stockCounts',
    group: 'stock',
    label: 'انبارگردانی',
    description: 'ابزار شمارش دوره‌ای کالاها با بارکدخوان و ثبت خودکار کسری یا اضافی انبار را فعال می‌کند.',
    defaultEnabled: true,
  },
  {
    key: 'barcodeLabels',
    group: 'stock',
    label: 'چاپ برچسب بارکد',
    description: 'طراحی و چاپ برچسب بارکد کالاها در اندازه‌های استاندارد لیبل‌زن را اضافه می‌کند.',
    defaultEnabled: false,
  },

  // Step 5: Services
  {
    key: 'delivery',
    group: 'services',
    label: 'ارسال و نصب',
    description: 'زمان‌بندی ارسال کالا به محل مشتری و تخصیص نصاب پس از ثبت فروش را فعال می‌کند.',
    defaultEnabled: true,
  },
  {
    key: 'smsReminders',
    group: 'services',
    label: 'یادآور پیامکی',
    description: 'ارسال پیامک یادآوری سررسید چک و قسط با قالب‌های قابل ویرایش را اضافه می‌کند.',
    defaultEnabled: false,
  },
  {
    key: 'accounting',
    group: 'services',
    label: 'صفحات حسابداری',
    description: 'نمایش کدینگ حساب‌ها، اسناد دوبل، سال مالی و صورت‌های مالی را فعال می‌کند (اسناد در هر حال ثبت می‌شوند).',
    defaultEnabled: false,
  },
];

export const FEATURE_KEYS: FeatureKey[] = OPTIONAL_FEATURES.map((f) => f.key);

export const FEATURE_MAP: Record<FeatureKey, FeatureDefinition> = OPTIONAL_FEATURES.reduce(
  (acc, f) => {
    acc[f.key] = f;
    return acc;
  },
  {} as Record<FeatureKey, FeatureDefinition>
);

export const ALL_FEATURES_ENABLED: FeatureFlags = OPTIONAL_FEATURES.reduce((acc, f) => {
  acc[f.key] = !f.unavailableReason;
  return acc;
}, {} as FeatureFlags);

export const DEFAULT_FEATURES: FeatureFlags = OPTIONAL_FEATURES.reduce((acc, f) => {
  acc[f.key] = f.unavailableReason ? false : f.defaultEnabled;
  return acc;
}, {} as FeatureFlags);

export function getFeaturesByGroup(group: FeatureGroup): FeatureDefinition[] {
  return OPTIONAL_FEATURES.filter((f) => f.group === group);
}

/**
 * Parse stored feature JSON string.
 * Missing/empty values fall back to ALL_FEATURES_ENABLED so existing installations
 * keep every supported module active without any surprise changes.
 * Features marked unavailable (currently consignment) are always forced false.
 */
export function parseFeatureFlags(raw?: string | null): FeatureFlags {
  const result = { ...ALL_FEATURES_ENABLED };
  if (!raw || typeof raw !== 'string' || !raw.trim()) {
    return result;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return result;
    }
    const obj = parsed as Record<string, unknown>;
    for (const key of FEATURE_KEYS) {
      if (FEATURE_MAP[key].unavailableReason) {
        result[key] = false;
      } else if (typeof obj[key] === 'boolean') {
        result[key] = obj[key];
      }
    }
    return result;
  } catch {
    return result;
  }
}

export function normalizeFeaturePatch(
  base: FeatureFlags,
  patch: Partial<FeatureFlags>
): FeatureFlags {
  const next: FeatureFlags = { ...base };
  for (const key of FEATURE_KEYS) {
    if (FEATURE_MAP[key].unavailableReason) {
      next[key] = false;
    } else if (typeof patch[key] === 'boolean') {
      next[key] = patch[key];
    }
  }
  return next;
}

export function isFeatureEnabled(
  features: Partial<FeatureFlags> | undefined | null,
  key: FeatureKey
): boolean {
  if (FEATURE_MAP[key]?.unavailableReason) return false;
  if (!features) return true;
  return features[key] !== false;
}

/** Map report keys to the optional module that owns them (if any). */
export const REPORT_FEATURE_MAP: Partial<Record<ReportKey, FeatureKey>> = {
  journal: 'accounting',
  ledger: 'accounting',
  'trial-balance': 'accounting',
  'profit-loss': 'accounting',
  'balance-sheet': 'accounting',
  'checks-report': 'checks',
  'installments-report': 'installments',
};

export function isReportFeatureEnabled(
  reportKey: ReportKey,
  features: Partial<FeatureFlags> | undefined | null
): boolean {
  const required = REPORT_FEATURE_MAP[reportKey];
  if (!required) return true;
  return isFeatureEnabled(features, required);
}

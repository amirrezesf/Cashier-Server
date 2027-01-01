import type { DatabaseSync } from 'node:sqlite';
import { getDb } from '../db/index.ts';
import { parseFeatureFlags } from '../../shared/features.ts';
import type { ShopSettings } from '../../shared/types.ts';

export const settingsRepo = {
  getAll(db: DatabaseSync = getDb()): ShopSettings {
    const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{
      key: string;
      value: string;
    }>;
    const map = new Map(rows.map((r) => [r.key, r.value]));
    return {
      shopName: map.get('shopName') || 'فروشگاه تجهیزات آشپزخانه و لوازم خانگی',
      displayCurrency: map.get('displayCurrency') === 'rial' ? 'rial' : 'toman',
      allowNegativeStock: map.get('allowNegativeStock') === 'true',
      defaultLabelSize: (map.get('defaultLabelSize') as ShopSettings['defaultLabelSize']) || '50x30',
      defaultInvoicePaperSize:
        map.get('defaultInvoicePaperSize') === 'a5' || map.get('defaultInvoicePaperSize') === 'thermal80'
          ? (map.get('defaultInvoicePaperSize') as ShopSettings['defaultInvoicePaperSize'])
          : 'a4',
      phone: map.get('phone') || '',
      address: map.get('address') || '',
      vatRate: Number.isFinite(Number(map.get('vatRate'))) ? Number(map.get('vatRate')) : 10,
      shopLogoUrl: map.get('shopLogoUrl') || '',
      invoiceHeader: map.get('invoiceHeader') || '',
      invoiceFooter:
        map.get('invoiceFooter') ??
        'از خرید شما سپاسگزاریم. اعتبار گارانتی مطابق مندرجات برگه گارانتی است.',
      economicCode: map.get('economicCode') || '',
      nationalId: map.get('nationalId') || '',
      postalCode: map.get('postalCode') || '',
      warrantyTerms:
        map.get('warrantyTerms') ??
        'گارانتی شامل عیوب فنی و کارخانه‌ای با ارائه این برگه و شماره سریال دستگاه است. آسیب‌های فیزیکی و نوسان برق مشمول گارانتی نیست.',
      features: parseFeatureFlags(map.get('features')),
    };
  },

  setMany(entries: Partial<Record<keyof ShopSettings, string>>, db: DatabaseSync = getDb()): void {
    const now = new Date().toISOString();
    const stmt = db.prepare(
      `INSERT INTO settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    );
    for (const [k, v] of Object.entries(entries)) {
      if (v !== undefined) {
        stmt.run(k, String(v), now);
      }
    }
  },
};

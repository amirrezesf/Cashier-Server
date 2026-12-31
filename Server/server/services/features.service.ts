import type { DatabaseSync } from 'node:sqlite';
import { getDb, withTransaction } from '../db/index.ts';
import { settingsRepo } from '../repositories/settings.repo.ts';
import { logAudit } from './audit.service.ts';
import { AppError } from '../utils/errors.ts';
import {
  FEATURE_KEYS,
  FEATURE_MAP,
  normalizeFeaturePatch,
  parseFeatureFlags,
  type FeatureBlocker,
  type FeatureFlags,
  type FeatureKey,
  type MissingSerialProduct,
} from '../../shared/features.ts';
import { toPersianDigits } from '../../shared/normalize.ts';
import type { AuthUser } from '../../shared/types.ts';

export class ModuleDisabledError extends AppError {
  constructor(featureKey: FeatureKey) {
    const def = FEATURE_MAP[featureKey];
    super(
      `بخش «${def.label}» غیرفعال است. مدیر سیستم می‌تواند آن را از مسیر تنظیمات ← امکانات فعال کند.`,
      403,
      'MODULE_DISABLED'
    );
  }
}

export class ModuleHasOpenItemsError extends AppError {
  readonly blockers: FeatureBlocker[];

  constructor(blockers: FeatureBlocker[]) {
    const message = blockers.map((b) => b.reason).join(' | ');
    super(message, 409, 'MODULE_HAS_OPEN_ITEMS', { blockers });
    this.blockers = blockers;
  }
}

/**
 * Check for open/active records that block disabling a specific feature module.
 * Pure DB read — accepts any DatabaseSync so it can be unit-tested with :memory:.
 */
export function getFeatureBlocker(key: FeatureKey, db: DatabaseSync = getDb()): FeatureBlocker | null {
  switch (key) {
    case 'checks': {
      const row = db
        .prepare(
          `SELECT COUNT(*) as c FROM checks
           WHERE status IN ('received', 'deposited', 'bounced', 'issued')`
        )
        .get() as unknown as { c: number };
      if (row.c > 0) {
        return {
          key,
          label: FEATURE_MAP.checks.label,
          count: row.c,
          reason: `امکان غیرفعال کردن چک‌ها نیست؛ ${toPersianDigits(row.c)} چک وصول‌نشده یا باز وجود دارد.`,
        };
      }
      return null;
    }

    case 'installments': {
      const row = db
        .prepare(
          `SELECT COUNT(*) as c FROM installment_plans
           WHERE status IN ('active', 'defaulted')`
        )
        .get() as unknown as { c: number };
      if (row.c > 0) {
        return {
          key,
          label: FEATURE_MAP.installments.label,
          count: row.c,
          reason: `امکان غیرفعال کردن فروش اقساطی نیست؛ ${toPersianDigits(row.c)} قرارداد اقساطی تسویه‌نشده وجود دارد.`,
        };
      }
      return null;
    }

    case 'delivery': {
      const row = db
        .prepare(
          `SELECT COUNT(*) as c FROM deliveries
           WHERE status IN ('pending', 'scheduled', 'in_transit')`
        )
        .get() as unknown as { c: number };
      if (row.c > 0) {
        return {
          key,
          label: FEATURE_MAP.delivery.label,
          count: row.c,
          reason: `امکان غیرفعال کردن ارسال و نصب نیست؛ ${toPersianDigits(row.c)} سفارش تحویل‌نشده وجود دارد.`,
        };
      }
      return null;
    }

    case 'warehouses': {
      const row = db
        .prepare(
          `SELECT COUNT(*) as c FROM (
             SELECT warehouse_id
             FROM stock_movements
             GROUP BY warehouse_id
             HAVING ABS(SUM(quantity)) > 0.0001
           )`
        )
        .get() as unknown as { c: number };
      if (row.c > 1) {
        return {
          key,
          label: FEATURE_MAP.warehouses.label,
          count: row.c,
          reason: `امکان غیرفعال کردن چند انبار نیست؛ در حال حاضر در ${toPersianDigits(row.c)} انبار موجودی ثبت‌شده وجود دارد. ابتدا همه موجودی‌ها را به یک انبار منتقل کنید.`,
        };
      }
      return null;
    }

    default:
      return null;
  }
}

export function getAllFeatureBlockers(db: DatabaseSync = getDb()): FeatureBlocker[] {
  const blockers: FeatureBlocker[] = [];
  for (const key of FEATURE_KEYS) {
    const b = getFeatureBlocker(key, db);
    if (b) blockers.push(b);
  }
  return blockers;
}

/**
 * Find in-stock products whose registered in_stock serial count is less than their stock quantity.
 * Prioritizes products with tracks_serial = 1; when includeUntracked is true, also includes
 * other active products that currently hold stock so admins can retroactively assign serials.
 */
export function getProductsMissingSerials(
  db: DatabaseSync = getDb(),
  includeUntracked = false
): MissingSerialProduct[] {
  const rows = db
    .prepare(
      `SELECT
         p.id as productId,
         p.sku,
         p.name,
         p.tracks_serial as tracksSerial,
         sm_agg.warehouseId,
         w.name as warehouseName,
         sm_agg.stockQty,
         COALESCE((
           SELECT COUNT(*) FROM product_serials ps
           WHERE ps.product_id = p.id
             AND ps.status = 'in_stock'
             AND (ps.warehouse_id = sm_agg.warehouseId OR ps.warehouse_id IS NULL)
         ), 0) as serialCount
       FROM (
         SELECT product_id, warehouse_id as warehouseId, SUM(quantity) as stockQty
         FROM stock_movements
         GROUP BY product_id, warehouse_id
         HAVING SUM(quantity) > 0
       ) sm_agg
       JOIN products p ON p.id = sm_agg.product_id
       LEFT JOIN warehouses w ON w.id = sm_agg.warehouseId
       WHERE p.is_active = 1
         ${includeUntracked ? '' : 'AND p.tracks_serial = 1'}
       ORDER BY p.tracks_serial DESC, p.name ASC`
    )
    .all() as unknown as Array<{
    productId: number;
    sku: string;
    name: string;
    tracksSerial: number;
    warehouseId: number | null;
    warehouseName: string | null;
    stockQty: number;
    serialCount: number;
  }>;

  const missing: MissingSerialProduct[] = [];
  for (const r of rows) {
    const needed = Math.floor(r.stockQty);
    const diff = needed - r.serialCount;
    if (diff > 0) {
      missing.push({
        productId: r.productId,
        sku: r.sku,
        name: r.name,
        warehouseId: r.warehouseId,
        warehouseName: r.warehouseName,
        stockQty: r.stockQty,
        serialCount: r.serialCount,
        missingQty: diff,
        tracksSerial: Boolean(r.tracksSerial),
      });
    }
  }
  return missing;
}

export function getEnabledFeatures(db: DatabaseSync = getDb()): FeatureFlags {
  const row = db.prepare(`SELECT value FROM settings WHERE key = 'features'`).get() as
    | { value: string }
    | undefined;
  return parseFeatureFlags(row?.value);
}

export function isFeatureEnabledInDb(key: FeatureKey, db: DatabaseSync = getDb()): boolean {
  return getEnabledFeatures(db)[key] !== false;
}

export function assertFeatureEnabled(key: FeatureKey, db: DatabaseSync = getDb()): void {
  if (!isFeatureEnabledInDb(key, db)) {
    throw new ModuleDisabledError(key);
  }
}

export interface UpdateFeaturesResult {
  features: FeatureFlags;
  serialsNewlyEnabled: boolean;
  missingSerials: MissingSerialProduct[];
  blockers: FeatureBlocker[];
}

export function applyFeaturesUpdate(
  db: DatabaseSync,
  patch: Partial<FeatureFlags>
): UpdateFeaturesResult {
  // Block enabling features marked unavailable (e.g. consignment until full lifecycle is built)
  for (const key of FEATURE_KEYS) {
    const reason = FEATURE_MAP[key].unavailableReason;
    if (reason && patch[key] === true) {
      throw new AppError(reason, 400, 'FEATURE_UNAVAILABLE');
    }
  }

  const before = getEnabledFeatures(db);
  const next = normalizeFeaturePatch(before, patch);

  // Check open-item blockers for any feature being turned OFF (true -> false)
  const blockers: FeatureBlocker[] = [];
  for (const key of FEATURE_KEYS) {
    if (before[key] && !next[key]) {
      const b = getFeatureBlocker(key, db);
      if (b) blockers.push(b);
    }
  }
  if (blockers.length > 0) {
    throw new ModuleHasOpenItemsError(blockers);
  }

  settingsRepo.setMany({ features: JSON.stringify(next) }, db);

  const serialsNewlyEnabled = !before.serials && next.serials;
  const missingSerials = serialsNewlyEnabled ? getProductsMissingSerials(db, true) : [];

  return {
    features: next,
    serialsNewlyEnabled,
    missingSerials,
    blockers: getAllFeatureBlockers(db),
  };
}

export const featuresService = {
  getStatus(): {
    features: FeatureFlags;
    blockers: FeatureBlocker[];
    missingSerialsCount: number;
  } {
    const db = getDb();
    const features = getEnabledFeatures(db);
    const blockers = getAllFeatureBlockers(db);
    const missingSerialsCount = features.serials
      ? getProductsMissingSerials(db, false).reduce((s, p) => s + p.missingQty, 0)
      : 0;
    return { features, blockers, missingSerialsCount };
  },

  update(patch: Partial<FeatureFlags>, actor: AuthUser, ipAddress: string): UpdateFeaturesResult {
    return withTransaction((db) => {
      const before = getEnabledFeatures(db);
      const result = applyFeaturesUpdate(db, patch);
      logAudit(
        {
          actor,
          action: 'update',
          entityType: 'features',
          entityId: 'global',
          before,
          after: result.features,
          ipAddress,
        },
        db
      );
      return result;
    });
  },
};

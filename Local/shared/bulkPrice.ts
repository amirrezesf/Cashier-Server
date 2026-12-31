export type BulkPriceMode = 'percent' | 'amount';
export type BulkPriceDirection = 'increase' | 'decrease';
export type BulkPriceRounding = 'none' | 'toman_1000' | 'toman_10000';
export type BulkPriceTarget = 'retail' | 'colleague' | 'installer';

export const BULK_PRICE_TARGET_LABELS: Record<BulkPriceTarget, string> = {
  retail: 'مصرف‌کننده',
  colleague: 'همکار',
  installer: 'نصاب',
};

export const BULK_PRICE_ROUNDING_LABELS: Record<BulkPriceRounding, string> = {
  none: 'بدون رند کردن',
  toman_1000: 'نزدیک‌ترین ۱,۰۰۰ تومان',
  toman_10000: 'نزدیک‌ترین ۱۰,۰۰۰ تومان',
};

export interface BulkPriceRule {
  mode: BulkPriceMode;
  direction: BulkPriceDirection;
  /** Percentage (e.g. 10 = 10%) when mode='percent', or integer Rial when mode='amount'. */
  value: number;
  rounding: BulkPriceRounding;
}

export interface BulkPricePreviewItem {
  productId: number;
  sku: string;
  name: string;
  brand: string;
  categoryName: string | null;
  avgCostRial: number;
  oldRetailPriceRial: number;
  newRetailPriceRial: number;
  oldColleaguePriceRial: number;
  newColleaguePriceRial: number;
  oldInstallerPriceRial: number;
  newInstallerPriceRial: number;
  retailBelowCost: boolean;
  colleagueBelowCost: boolean;
  installerBelowCost: boolean;
  changed: boolean;
  hasWarning: boolean;
}

export interface BulkPricePreviewResult {
  items: BulkPricePreviewItem[];
  totalCount: number;
  changedCount: number;
  warningCount: number;
  targets: BulkPriceTarget[];
}

export interface BulkPriceSkippedItem {
  productId: number;
  sku: string;
  name: string;
  reason: string;
  expectedRetailPriceRial: number;
  expectedColleaguePriceRial: number;
  expectedInstallerPriceRial: number;
  currentRetailPriceRial?: number;
  currentColleaguePriceRial?: number;
  currentInstallerPriceRial?: number;
}

export interface BulkPriceBatchSummary {
  id: number;
  mode: BulkPriceMode;
  direction: BulkPriceDirection;
  value: number;
  rounding: BulkPriceRounding;
  targets: BulkPriceTarget[];
  filters: {
    categoryId?: number | null;
    brand?: string;
    productIds?: number[];
  };
  affectedCount: number;
  warningCount: number;
  createdBy: number | null;
  createdByName: string | null;
  createdAt: string;
  undoneAt: string | null;
  undoneBy: number | null;
  undoneByName: string | null;
  undoRestoredCount: number | null;
  undoSkipped: BulkPriceSkippedItem[];
}

export interface BulkPriceApplyResult {
  batch: BulkPriceBatchSummary;
  affectedCount: number;
  warningCount: number;
}

export interface BulkPriceUndoResult {
  batch: BulkPriceBatchSummary;
  restoredCount: number;
  skippedCount: number;
  restored: Array<{ productId: number; sku: string; name: string }>;
  skipped: BulkPriceSkippedItem[];
}

export interface BulkPriceLastResponse {
  lastActiveBatch: BulkPriceBatchSummary | null;
}

/**
 * Compute a single updated integer Rial price according to the bulk price rule.
 * Rounding steps are expressed in Toman (1,000 Toman = 10,000 Rial; 10,000 Toman = 100,000 Rial).
 * Negative results are clamped to 0.
 */
export function computeBulkPriceValue(oldRial: number, rule: BulkPriceRule): number {
  const base = Number.isFinite(oldRial) ? Math.max(0, oldRial) : 0;
  const sign = rule.direction === 'increase' ? 1 : -1;

  let raw: number;
  if (rule.mode === 'percent') {
    raw = base * (1 + (sign * rule.value) / 100);
  } else {
    raw = base + sign * rule.value;
  }

  let rounded: number;
  if (rule.rounding === 'toman_1000') {
    rounded = Math.round(raw / 10_000) * 10_000;
  } else if (rule.rounding === 'toman_10000') {
    rounded = Math.round(raw / 100_000) * 100_000;
  } else {
    rounded = Math.round(raw);
  }

  return Math.max(0, rounded);
}

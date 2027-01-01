import { useCallback, useEffect, useState } from 'react';
import { PriceInput } from '../components/ui/PriceInput.tsx';
import { Button, Checkbox, Input, Modal, SegmentedControl, Spinner } from 'glisse';
import { AlertTriangle, CheckCircle2, Eye, RotateCcw, TrendingDown, TrendingUp } from 'lucide-react';
import { toast } from 'sonner';
import { GlassSelect } from '../components/ui/GlassSelect.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { apiGet, apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { formatJalali } from '../../../shared/jalali.ts';
import {
  formatMoney,
  parseMoneyToRial,
  parseNumberInput,
  toPersianDigits,
} from '../../../shared/normalize.ts';
import {
  BULK_PRICE_ROUNDING_LABELS,
  BULK_PRICE_TARGET_LABELS,
  type BulkPriceApplyResult,
  type BulkPriceBatchSummary,
  type BulkPriceDirection,
  type BulkPriceMode,
  type BulkPricePreviewResult,
  type BulkPriceRounding,
  type BulkPriceTarget,
  type BulkPriceUndoResult,
} from '../../../shared/bulkPrice.ts';
import type { Category } from '../../../shared/types.ts';

interface BulkPriceModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  categories: Category[];
  selectedProductIds: number[];
  onApplied: (clearSelection?: boolean) => void;
}

const ALL_TARGETS: BulkPriceTarget[] = ['retail', 'colleague', 'installer'];

export function BulkPriceModal({
  open,
  onOpenChange,
  categories,
  selectedProductIds,
  onApplied,
}: BulkPriceModalProps) {
  const { settings } = useAuth();
  const unitLabel = settings.displayCurrency === 'toman' ? 'تومان' : 'ریال';

  const [scope, setScope] = useState<'filtered' | 'selected'>('filtered');
  const [categoryId, setCategoryId] = useState('');
  const [brand, setBrand] = useState('');
  const [brands, setBrands] = useState<string[]>([]);

  const [mode, setMode] = useState<BulkPriceMode>('percent');
  const [direction, setDirection] = useState<BulkPriceDirection>('increase');
  const [valueInput, setValueInput] = useState('');
  const [rounding, setRounding] = useState<BulkPriceRounding>('toman_1000');
  const [targets, setTargets] = useState<BulkPriceTarget[]>([...ALL_TARGETS]);

  const [preview, setPreview] = useState<BulkPricePreviewResult | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [applying, setApplying] = useState(false);

  const [lastActiveBatch, setLastActiveBatch] = useState<BulkPriceBatchSummary | null>(null);
  const [loadingLast, setLoadingLast] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [lastUndoResult, setLastUndoResult] = useState<BulkPriceUndoResult | null>(null);

  const loadMetadata = useCallback(async () => {
    setLoadingLast(true);
    try {
      const [brandsRes, lastRes] = await Promise.all([
        apiGet('/api/products/brands'),
        apiGet('/api/products/bulk-price/last'),
      ]);
      setBrands(brandsRes.items);
      setLastActiveBatch(lastRes.lastActiveBatch);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت اطلاعات تغییر گروهی قیمت ناموفق بود.');
    } finally {
      setLoadingLast(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setScope(selectedProductIds.length > 0 ? 'selected' : 'filtered');
    setPreview(null);
    setLastUndoResult(null);
    void loadMetadata();
  }, [open, selectedProductIds.length, loadMetadata]);

  // Clear preview whenever the rule or filter changes so stale prices cannot be applied
  useEffect(() => {
    setPreview(null);
  }, [scope, categoryId, brand, mode, direction, valueInput, rounding, targets, selectedProductIds]);

  const toggleTarget = (t: BulkPriceTarget) => {
    setTargets((prev) =>
      prev.includes(t) ? prev.filter((x) => x !== t) : ALL_TARGETS.filter((x) => x === t || prev.includes(x))
    );
  };

  const buildPayload = () => {
    if (targets.length === 0) {
      toast.warning('حداقل یک سطح قیمت (مصرف‌کننده، همکار یا نصاب) را انتخاب کنید.');
      return null;
    }
    if (scope === 'selected' && selectedProductIds.length === 0) {
      toast.warning('هیچ کالایی در لیست انتخاب نشده است.');
      return null;
    }

    let numericValue: number;
    if (mode === 'percent') {
      numericValue = parseNumberInput(valueInput);
      if (!Number.isFinite(numericValue) || numericValue <= 0) {
        toast.warning('درصد تغییر معتبر و بزرگ‌تر از صفر وارد کنید.');
        return null;
      }
      if (direction === 'decrease' && numericValue > 100) {
        toast.warning('درصد کاهش نمی‌تواند بیش از ۱۰۰٪ باشد.');
        return null;
      }
      if (numericValue > 1000) {
        toast.warning('درصد تغییر نمی‌تواند بیش از ۱۰۰۰٪ باشد.');
        return null;
      }
    } else {
      numericValue = parseMoneyToRial(valueInput, settings.displayCurrency);
      if (!Number.isFinite(numericValue) || numericValue <= 0) {
        toast.warning(`مبلغ تغییر (${unitLabel}) معتبر و بزرگ‌تر از صفر وارد کنید.`);
        return null;
      }
    }

    return {
      mode,
      direction,
      value: numericValue,
      rounding,
      targets,
      categoryId: scope === 'filtered' && categoryId ? Number(categoryId) : null,
      brand: scope === 'filtered' && brand ? brand : '',
      productIds: scope === 'selected' ? selectedProductIds : [],
    };
  };

  const handlePreview = async () => {
    const payload = buildPayload();
    if (!payload) return;
    setPreviewLoading(true);
    try {
      const res = await apiRequest<BulkPricePreviewResult>('/api/products/bulk-price/preview', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setPreview(res);
      if (res.totalCount === 0) {
        toast.info('کالایی با این فیلتر پیدا نشد.');
      } else if (res.changedCount === 0) {
        toast.info('با این تنظیمات، قیمت هیچ کالایی تغییر نمی‌کند.');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'محاسبه پیش‌نمایش ناموفق بود.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleApply = async () => {
    const payload = buildPayload();
    if (!payload) return;
    setApplying(true);
    try {
      const res = await apiRequest<BulkPriceApplyResult>('/api/products/bulk-price/apply', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      toast.success(
        `قیمت ${toPersianDigits(res.affectedCount)} کالا با موفقیت به‌روزرسانی شد.` +
          (res.warningCount > 0
            ? ` (${toPersianDigits(res.warningCount)} کالا زیر میانگین خرید)`
            : '')
      );
      setLastActiveBatch(res.batch);
      setLastUndoResult(null);
      setPreview(null);
      setValueInput('');
      onApplied(scope === 'selected');
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'اعمال تغییر گروهی قیمت ناموفق بود.');
    } finally {
      setApplying(false);
    }
  };

  const handleUndoLast = async () => {
    if (!lastActiveBatch) return;
    setUndoing(true);
    try {
      const res = await apiRequest<BulkPriceUndoResult>('/api/products/bulk-price/undo', {
        method: 'POST',
        body: JSON.stringify({ batchId: lastActiveBatch.id }),
      });
      setLastUndoResult(res);
      setPreview(null);
      toast.success(
        res.skippedCount > 0
          ? `${toPersianDigits(res.restoredCount)} کالا بازگردانی شد و ${toPersianDigits(res.skippedCount)} کالا به دلیل تغییر بعدی رد شد.`
          : `تمام ${toPersianDigits(res.restoredCount)} کالا به قیمت قبلی بازگردانده شدند.`
      );
      onApplied(false);
      await loadMetadata();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'بازگردانی آخرین دسته ناموفق بود.');
      await loadMetadata();
    } finally {
      setUndoing(false);
    }
  };

  const formatBatchRule = (batch: BulkPriceBatchSummary) => {
    const sign = batch.direction === 'increase' ? '+' : '−';
    const val =
      batch.mode === 'percent'
        ? `${toPersianDigits(batch.value)}٪`
        : formatMoney(batch.value, settings.displayCurrency);
    const targetLabels = batch.targets.map((t) => BULK_PRICE_TARGET_LABELS[t]).join('، ');
    return `${sign}${val} روی ${targetLabels} (${BULK_PRICE_ROUNDING_LABELS[batch.rounding]})`;
  };

  const activeTargets = preview?.targets ?? targets;

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      className="[--lg-modal-width:860px]"
      title="تغییر گروهی قیمت کالاها"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <Button variant="glass" onClick={() => onOpenChange(false)}>
            بستن
          </Button>
          <div className="flex items-center gap-2">
            <Button
              variant="glass"
              loading={previewLoading}
              disabled={applying || undoing}
              icon={<Eye className="h-4 w-4" />}
              onClick={() => void handlePreview()}
            >
              پیش‌نمایش تغییرات
            </Button>
            <Button
              variant="filled"
              loading={applying}
              disabled={!preview || preview.changedCount === 0 || previewLoading || undoing}
              onClick={() => void handleApply()}
            >
              اعمال روی {preview ? toPersianDigits(preview.changedCount) : '۰'} کالا
            </Button>
          </div>
        </div>
      }
    >
      <div className="w-full space-y-5">
        <p className="text-[12.5px] text-[var(--app-text-muted)]">
          مخصوص مدیر سیستم — تمام تغییرات به صورت یک تراکنش ثبت می‌شود و فاکتورهای نهایی‌شده قبلی تغییر نمی‌کنند.
        </p>
        {/* Undo last batch panel */}
        {loadingLast ? (
          <div className="flex items-center gap-2 rounded-xl bg-[var(--app-surface-subtle)] px-4 py-3 text-[13px] text-[var(--app-text-muted)]">
            <Spinner size="sm" />
            <span>در حال بررسی آخرین تغییر گروهی قیمت...</span>
          </div>
        ) : (
          lastActiveBatch && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] px-4 py-3">
              <div className="min-w-0 space-y-0.5">
                <div className="text-[13px] font-semibold text-[var(--app-text)]">
                  آخرین دسته قابل بازگردانی (#{toPersianDigits(lastActiveBatch.id)})
                </div>
                <div className="text-[12px] text-[var(--app-text-muted)]">
                  {formatBatchRule(lastActiveBatch)} · {toPersianDigits(lastActiveBatch.affectedCount)} کالا ·{' '}
                  <span className="tabular-nums">{formatJalali(lastActiveBatch.createdAt, true)}</span>
                </div>
              </div>
              <Button
                variant="glass"
                size="sm"
                loading={undoing}
                disabled={applying || previewLoading}
                icon={<RotateCcw className="h-3.5 w-3.5" />}
                onClick={() => void handleUndoLast()}
              >
                بازگردانی آخرین دسته
              </Button>
            </div>
          )
        )}

        {/* Undo result summary (with skipped items list) */}
        {lastUndoResult && (
          <div
            className={`space-y-2 rounded-xl border px-4 py-3 text-[13px] ${
              lastUndoResult.skippedCount > 0
                ? 'border-amber-500/40 bg-amber-500/10 text-[var(--app-text)]'
                : 'border-emerald-500/40 bg-emerald-500/10 text-[var(--app-text)]'
            }`}
          >
            <div className="flex items-center gap-2 font-semibold">
              {lastUndoResult.skippedCount > 0 ? (
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              )}
              <span>
                بازگردانی دسته #{toPersianDigits(lastUndoResult.batch.id)} انجام شد:{' '}
                {toPersianDigits(lastUndoResult.restoredCount)} کالا بازگردانده شد
                {lastUndoResult.skippedCount > 0
                  ? ` و ${toPersianDigits(lastUndoResult.skippedCount)} کالا رد شد.`
                  : '.'}
              </span>
            </div>
            {lastUndoResult.skippedCount > 0 && (
              <div className="max-h-36 overflow-auto rounded-lg border border-[var(--app-border)] bg-[var(--app-surface)] p-2.5 text-[12px]">
                <div className="mb-1.5 font-semibold text-[var(--app-text-muted)]">
                  کالاهای ردشده (قیمت پس از دسته تغییر کرده یا حذف شده است):
                </div>
                <ul className="space-y-1">
                  {lastUndoResult.skipped.map((s) => (
                    <li key={s.productId} className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--app-divider)] pb-1 last:border-b-0 last:pb-0">
                      <span>
                        <span className="font-mono text-[11px] text-[var(--app-text-muted)]" dir="ltr">
                          {s.sku}
                        </span>{' '}
                        — {s.name}
                      </span>
                      <span className="text-amber-700 dark:text-amber-400">{s.reason}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {/* Scope selection */}
        <div className="space-y-3 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-[13px] font-semibold text-[var(--app-text)]">محدوده کالاها</span>
            <div className="shrink-0 overflow-x-auto max-w-full">
              <SegmentedControl
                size="sm"
                value={scope}
                onValueChange={(v) => setScope(v as 'filtered' | 'selected')}
                items={[
                  { value: 'filtered', label: 'فیلتر دسته و برند' },
                  {
                    value: 'selected',
                    label: `انتخاب‌شده در لیست (${toPersianDigits(selectedProductIds.length)})`,
                  },
                ]}
              />
            </div>
          </div>

          {scope === 'filtered' ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-[12px] font-medium text-[var(--app-text-muted)]">دسته‌بندی</label>
                <GlassSelect
                  value={categoryId}
                  onValueChange={setCategoryId}
                  items={[
                    { value: '', label: 'همه دسته‌بندی‌ها' },
                    ...categories.map((c) => ({ value: String(c.id), label: c.name })),
                  ]}
                />
              </div>
              <div className="space-y-1">
                <label className="text-[12px] font-medium text-[var(--app-text-muted)]">برند</label>
                <GlassSelect
                  value={brand}
                  onValueChange={setBrand}
                  items={[
                    { value: '', label: 'همه برندها' },
                    ...brands.map((b) => ({ value: b, label: b })),
                  ]}
                />
              </div>
            </div>
          ) : (
            <div className="text-[12.5px] text-[var(--app-text-muted)]">
              {selectedProductIds.length > 0
                ? `${toPersianDigits(selectedProductIds.length)} کالا از لیست کالاها انتخاب شده است.`
                : 'هیچ کالایی از لیست انتخاب نشده است. پنجره را ببندید و از جدول کالاها انتخاب کنید یا حالت فیلتر دسته و برند را برگزینید.'}
            </div>
          )}
        </div>

        {/* Price change rules */}
        <div className="space-y-4 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
          <div className="space-y-2">
            <div className="text-[13px] font-semibold text-[var(--app-text)]">سطوح قیمت مشمول تغییر</div>
            <div className="flex flex-wrap gap-5">
              {ALL_TARGETS.map((t) => (
                <label key={t} className="flex cursor-pointer items-center gap-2 text-[13px]">
                  <Checkbox checked={targets.includes(t)} onCheckedChange={() => toggleTarget(t)} />
                  <span>قیمت {BULK_PRICE_TARGET_LABELS[t]}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--app-text-muted)]">نوع تغییر</label>
              <div className="overflow-x-auto max-w-full">
                <SegmentedControl
                  size="sm"
                  value={mode}
                  onValueChange={(v) => setMode(v as BulkPriceMode)}
                  items={[
                    { value: 'percent', label: 'درصدی (٪)' },
                    { value: 'amount', label: `مبلغ (${unitLabel})` },
                  ]}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--app-text-muted)]">جهت</label>
              <div className="overflow-x-auto max-w-full">
                <SegmentedControl
                  size="sm"
                  value={direction}
                  onValueChange={(v) => setDirection(v as BulkPriceDirection)}
                  items={[
                    { value: 'increase', label: 'افزایش' },
                    { value: 'decrease', label: 'کاهش' },
                  ]}
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[12px] font-medium text-[var(--app-text-muted)]">
                {mode === 'percent' ? 'درصد تغییر (٪)' : `مبلغ تغییر (${unitLabel})`}
              </label>
              <PriceInput
                value={valueInput}
                onValueChange={setValueInput}
                delimited={mode === 'amount'}
                allowDecimal={mode === 'percent'}
                placeholder={mode === 'percent' ? 'مثلاً 10' : 'مثلاً 500,000'}
              />
            </div>

            <div className="space-y-1">
              <label className="text-[12px] font-medium text-[var(--app-text-muted)]">رند کردن</label>
              <GlassSelect
                value={rounding}
                onValueChange={(v) => setRounding(v as BulkPriceRounding)}
                items={[
                  { value: 'none', label: BULK_PRICE_ROUNDING_LABELS.none },
                  { value: 'toman_1000', label: BULK_PRICE_ROUNDING_LABELS.toman_1000 },
                  { value: 'toman_10000', label: BULK_PRICE_ROUNDING_LABELS.toman_10000 },
                ]}
              />
            </div>
          </div>
        </div>

        {/* Preview results */}
        {preview && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-[13px]">
              <Badge tone="neutral">کل کالاهای مشمول: {toPersianDigits(preview.totalCount)}</Badge>
              <Badge tone="accent">دارای تغییر قیمت: {toPersianDigits(preview.changedCount)}</Badge>
              {preview.warningCount > 0 && (
                <Badge tone="warning">
                  زیر میانگین خرید: {toPersianDigits(preview.warningCount)}
                </Badge>
              )}
              <span className="inline-flex items-center gap-1 text-[12px] text-[var(--app-text-muted)]">
                {direction === 'increase' ? (
                  <TrendingUp className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <TrendingDown className="h-3.5 w-3.5 text-rose-600" />
                )}
                {mode === 'percent'
                  ? `${toPersianDigits(valueInput)}٪`
                  : `${valueInput} ${unitLabel}`}
              </span>
            </div>

            {preview.warningCount > 0 && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-[12.5px] text-amber-800 dark:text-amber-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  هشدار: قیمت جدید در {toPersianDigits(preview.warningCount)} کالا کمتر از میانگین
                  قیمت خرید (بهای تمام‌شده) است. پیش از اعمال، ردیف‌های مشخص‌شده را بررسی کنید.
                </span>
              </div>
            )}

            <div className="max-h-72 overflow-auto rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)]">
              <table className="w-full min-w-[640px] border-separate border-spacing-0 text-[12.5px]">
                <thead>
                  <tr>
                    <th className="sticky top-0 z-10 border-b border-[var(--app-divider)] bg-[var(--app-surface-subtle)] px-3 py-2.5 text-right font-semibold text-[var(--app-text-muted)]">
                      کالا
                    </th>
                    <th className="sticky top-0 z-10 border-b border-[var(--app-divider)] bg-[var(--app-surface-subtle)] px-3 py-2.5 text-left font-semibold text-[var(--app-text-muted)] whitespace-nowrap">
                      میانگین خرید
                    </th>
                    {activeTargets.includes('retail') && (
                      <th className="sticky top-0 z-10 border-b border-[var(--app-divider)] bg-[var(--app-surface-subtle)] px-3 py-2.5 text-left font-semibold text-[var(--app-text-muted)] whitespace-nowrap">
                        مصرف‌کننده (قدیم ← جدید)
                      </th>
                    )}
                    {activeTargets.includes('colleague') && (
                      <th className="sticky top-0 z-10 border-b border-[var(--app-divider)] bg-[var(--app-surface-subtle)] px-3 py-2.5 text-left font-semibold text-[var(--app-text-muted)] whitespace-nowrap">
                        همکار (قدیم ← جدید)
                      </th>
                    )}
                    {activeTargets.includes('installer') && (
                      <th className="sticky top-0 z-10 border-b border-[var(--app-divider)] bg-[var(--app-surface-subtle)] px-3 py-2.5 text-left font-semibold text-[var(--app-text-muted)] whitespace-nowrap">
                        نصاب (قدیم ← جدید)
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {preview.items.map((item) => (
                    <tr
                      key={item.productId}
                      className={item.hasWarning ? 'bg-amber-500/10' : undefined}
                    >
                      <td className="border-b border-[var(--app-divider)] px-3 py-2">
                        <div className="font-medium text-[var(--app-text)]">{item.name}</div>
                        <div className="text-[11px] text-[var(--app-text-muted)]">
                          <span dir="ltr">{item.sku}</span>
                          {item.brand ? ` · ${item.brand}` : ''}
                        </div>
                      </td>
                      <td className="border-b border-[var(--app-divider)] px-3 py-2 text-left tabular-nums text-[var(--app-text-muted)] whitespace-nowrap">
                        {item.avgCostRial > 0
                          ? formatMoney(item.avgCostRial, settings.displayCurrency, { withUnit: false })
                          : '—'}
                      </td>
                      {activeTargets.includes('retail') && (
                        <td className="border-b border-[var(--app-divider)] px-3 py-2 text-left tabular-nums whitespace-nowrap">
                          <div className="text-[11px] text-[var(--app-text-muted)] line-through">
                            {formatMoney(item.oldRetailPriceRial, settings.displayCurrency, { withUnit: false })}
                          </div>
                          <div className={`font-semibold ${item.retailBelowCost ? 'text-amber-700 dark:text-amber-400' : 'text-[var(--app-text)]'}`}>
                            {formatMoney(item.newRetailPriceRial, settings.displayCurrency, { withUnit: false })}
                            {item.retailBelowCost && ' ⚠'}
                          </div>
                        </td>
                      )}
                      {activeTargets.includes('colleague') && (
                        <td className="border-b border-[var(--app-divider)] px-3 py-2 text-left tabular-nums whitespace-nowrap">
                          <div className="text-[11px] text-[var(--app-text-muted)] line-through">
                            {formatMoney(item.oldColleaguePriceRial, settings.displayCurrency, { withUnit: false })}
                          </div>
                          <div className={`font-semibold ${item.colleagueBelowCost ? 'text-amber-700 dark:text-amber-400' : 'text-[var(--app-text)]'}`}>
                            {formatMoney(item.newColleaguePriceRial, settings.displayCurrency, { withUnit: false })}
                            {item.colleagueBelowCost && ' ⚠'}
                          </div>
                        </td>
                      )}
                      {activeTargets.includes('installer') && (
                        <td className="border-b border-[var(--app-divider)] px-3 py-2 text-left tabular-nums whitespace-nowrap">
                          <div className="text-[11px] text-[var(--app-text-muted)] line-through">
                            {formatMoney(item.oldInstallerPriceRial, settings.displayCurrency, { withUnit: false })}
                          </div>
                          <div className={`font-semibold ${item.installerBelowCost ? 'text-amber-700 dark:text-amber-400' : 'text-[var(--app-text)]'}`}>
                            {formatMoney(item.newInstallerPriceRial, settings.displayCurrency, { withUnit: false })}
                            {item.installerBelowCost && ' ⚠'}
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                  {preview.items.length === 0 && (
                    <tr>
                      <td
                        colSpan={2 + activeTargets.length}
                        className="px-4 py-8 text-center text-[var(--app-text-muted)]"
                      >
                        هیچ کالایی با فیلتر انتخاب‌شده یافت نشد.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

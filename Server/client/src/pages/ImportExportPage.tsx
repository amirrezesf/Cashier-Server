import { useEffect, useState } from 'react';
import { Button, SegmentedControl } from 'glisse';
import { GlassSelect } from '../components/ui/GlassSelect.tsx';
import { CheckCircle2, Download, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { AppLayout } from '../components/layout/AppLayout.tsx';
import { Card, CardHeader } from '../components/ui/Card.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { apiRequest } from '../lib/api.ts';
import { formatMoney, formatNumber } from '../../../shared/normalize.ts';
import type { Warehouse } from '../../../shared/types.ts';

interface PreviewRow {
  rowNumber: number;
  sku: string;
  name: string;
  barcode: string;
  retailPriceRial: number;
  costRial: number;
  openingStock: number;
  errors: string[];
}

const MAPPING_FIELDS: Array<{ key: string; label: string; required?: boolean }> = [
  { key: 'sku', label: 'کد کالا (SKU)', required: true },
  { key: 'name', label: 'نام کالا', required: true },
  { key: 'category', label: 'دسته‌بندی' },
  { key: 'brand', label: 'برند' },
  { key: 'model', label: 'مدل' },
  { key: 'color', label: 'رنگ' },
  { key: 'unit', label: 'واحد' },
  { key: 'barcode', label: 'بارکد' },
  { key: 'retailPrice', label: 'قیمت مصرف‌کننده' },
  { key: 'colleaguePrice', label: 'قیمت همکار' },
  { key: 'installerPrice', label: 'قیمت نصاب' },
  { key: 'costPrice', label: 'قیمت خرید' },
  { key: 'openingStock', label: 'موجودی اول دوره' },
  { key: 'minStock', label: 'حداقل موجودی' },
  { key: 'warrantyMonths', label: 'گارانتی (ماه)' },
];

export function ImportExportPage() {
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [warehouseId, setWarehouseId] = useState('');
  const [priceUnit, setPriceUnit] = useState<'toman' | 'rial'>('toman');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<{
    validCount: number;
    errorCount: number;
    preview: PreviewRow[];
  } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [result, setResult] = useState<{
    created: number;
    updated: number;
    stockEntries: number;
    errors: Array<{ row: number; message: string }>;
  } | null>(null);

  useEffect(() => {
    apiRequest<{ items: Warehouse[] }>('/api/warehouses?activeOnly=true')
      .then((res) => {
        setWarehouses(res.items);
        if (res.items[0]) setWarehouseId(String(res.items[0].id));
      })
      .catch(() => {});
  }, []);

  const handleUpload = async (file: File) => {
    setUploading(true);
    setResult(null);
    setPreview(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const parsed = await apiRequest<{
        headers: string[];
        rows: Record<string, string>[];
        totalRows: number;
      }>('/api/excel/import/parse', { method: 'POST', body: fd });
      setHeaders(parsed.headers);
      setRows(parsed.rows);

      // Auto-match common Persian/English headers
      const autoMap: Record<string, string> = {};
      for (const h of parsed.headers) {
        const lower = h.toLowerCase();
        if (!autoMap.sku && /sku|کد کالا|کد/.test(lower)) autoMap.sku = h;
        else if (!autoMap.name && /name|نام|عنوان/.test(lower)) autoMap.name = h;
        else if (!autoMap.barcode && /barcode|بارکد/.test(lower)) autoMap.barcode = h;
        else if (!autoMap.brand && /brand|برند/.test(lower)) autoMap.brand = h;
        else if (!autoMap.category && /category|دسته/.test(lower)) autoMap.category = h;
        else if (!autoMap.retailPrice && /retail|فروش|مصرف/.test(lower)) autoMap.retailPrice = h;
        else if (!autoMap.costPrice && /cost|خرید/.test(lower)) autoMap.costPrice = h;
        else if (!autoMap.openingStock && /stock|موجودی/.test(lower)) autoMap.openingStock = h;
      }
      setMapping(autoMap);
      toast.success(`${formatNumber(parsed.totalRows)} ردیف از فایل خوانده شد.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خواندن فایل اکسل ناموفق بود.');
    } finally {
      setUploading(false);
    }
  };

  const handlePreview = async () => {
    if (!mapping.sku || !mapping.name) {
      toast.warning('لطفاً ستون‌های کد کالا (SKU) و نام کالا را مشخص کنید.');
      return;
    }
    setPreviewing(true);
    try {
      const res = await apiRequest<typeof preview>('/api/excel/import/preview', {
        method: 'POST',
        body: JSON.stringify({ rows, mapping, priceUnit }),
      });
      setPreview(res);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'پیش‌نمایش فایل ناموفق بود.');
    } finally {
      setPreviewing(false);
    }
  };

  const handleCommit = async () => {
    setCommitting(true);
    try {
      const res = await apiRequest<NonNullable<typeof result>>('/api/excel/import/commit', {
        method: 'POST',
        body: JSON.stringify({
          rows,
          mapping,
          warehouseId: warehouseId ? Number(warehouseId) : null,
          priceUnit,
        }),
      });
      setResult(res);
      toast.success(
        `ورود اطلاعات کامل شد: ${formatNumber(res.created)} جدید، ${formatNumber(res.updated)} به‌روزرسانی.`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ثبت اطلاعات اکسل ناموفق بود.');
    } finally {
      setCommitting(false);
    }
  };

  return (
    <AppLayout
      title="ورود و خروج اکسل / CSV"
      subtitle="دریافت خروجی اکسل یا ورود دسته‌جمعی کالاها و موجودی اول دوره با نگاشت ستون‌ها"
      toolbarActions={
        <Button
          variant="filled"
          size="sm"
          icon={<Download className="h-4 w-4" />}
          onClick={() => window.location.assign('/api/excel/export/products')}
        >
          دانلود خروجی اکسل کالاها
        </Button>
      }
    >
      <div className="space-y-6">
        <Card>
          <CardHeader
            title="۱. بارگذاری فایل Excel یا CSV"
            subtitle="فرمت‌های پشتیبانی‌شده: .xlsx و .csv (ردیف اول شامل نام ستون‌ها)"
          />
          <label className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] p-8 text-center cursor-pointer hover:border-[var(--lg-fill)] transition-colors">
            <Upload className="h-8 w-8 text-[var(--lg-muted)]" />
            <span className="text-sm font-medium text-[var(--lg-foreground)]">
              {uploading ? 'در حال خواندن فایل...' : 'برای انتخاب فایل کلیک کنید'}
            </span>
            <span className="text-xs text-[var(--lg-muted)]">حداکثر حجم ۱۰ مگابایت</span>
            <input
              type="file"
              accept=".xlsx,.csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleUpload(f);
                e.target.value = '';
              }}
            />
          </label>
        </Card>

        {headers.length > 0 && (
          <Card>
            <CardHeader
              title="۲. نگاشت ستون‌های فایل"
              subtitle={`${formatNumber(rows.length)} ردیف آماده بررسی`}
            />

            <div className="mb-4 flex flex-wrap items-center gap-4">
              <div className="space-y-1">
                <div className="text-xs text-[var(--lg-muted)]">واحد مبالغ در فایل</div>
                <SegmentedControl
                  value={priceUnit}
                  onValueChange={(v) => setPriceUnit(v as 'toman' | 'rial')}
                  items={[
                    { value: 'toman', label: 'تومان' },
                    { value: 'rial', label: 'ریال' },
                  ]}
                />
              </div>
              <div className="w-56 space-y-1">
                <div className="text-xs text-[var(--lg-muted)]">انبار مقصد برای موجودی اول دوره</div>
                <GlassSelect
                  value={warehouseId}
                  onValueChange={setWarehouseId}
                  items={[
                    { value: '', label: 'بدون ثبت موجودی اولیه' },
                    ...warehouses.map((w) => ({ value: String(w.id), label: w.name })),
                  ]}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {MAPPING_FIELDS.map((field) => (
                <div key={field.key} className="space-y-1">
                  <div className="text-xs font-medium text-[var(--lg-muted)]">
                    {field.label} {field.required ? '*' : ''}
                  </div>
                  <GlassSelect
                    value={mapping[field.key] || ''}
                    onValueChange={(v) => setMapping((prev) => ({ ...prev, [field.key]: v }))}
                    items={[
                      { value: '', label: '— انتخاب نشده —' },
                      ...headers.map((h) => ({ value: h, label: h })),
                    ]}
                  />
                </div>
              ))}
            </div>

            <div className="mt-4 flex items-center gap-2">
              <Button variant="filled" loading={previewing} onClick={handlePreview}>
                بررسی و پیش‌نمایش خطاها
              </Button>
            </div>
          </Card>
        )}

        {preview && (
          <Card>
            <CardHeader
              title="۳. پیش‌نمایش و تأیید نهایی"
              subtitle={`${formatNumber(preview.validCount)} ردیف معتبر · ${formatNumber(preview.errorCount)} ردیف دارای خطا`}
              action={
                <Button
                  variant="filled"
                  loading={committing}
                  disabled={preview.validCount === 0}
                  onClick={handleCommit}
                >
                  ثبت نهایی در دیتابیس
                </Button>
              }
            />

            <div className="max-h-[380px] overflow-auto rounded-xl border border-[var(--app-border)]">
              <table className="w-full min-w-[640px] border-collapse text-xs">
                <thead className="sticky top-0 bg-[var(--app-surface-subtle)] border-b border-[var(--lg-separator)]">
                  <tr>
                    <th className="px-3 py-2 text-right">ردیف</th>
                    <th className="px-3 py-2 text-right">SKU</th>
                    <th className="px-3 py-2 text-right">نام کالا</th>
                    <th className="px-3 py-2 text-left">قیمت فروش</th>
                    <th className="px-3 py-2 text-center">موجودی اولیه</th>
                    <th className="px-3 py-2 text-right">وضعیت / خطا</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--lg-separator)]">
                  {preview.preview.slice(0, 100).map((r) => (
                    <tr key={r.rowNumber}>
                      <td className="px-3 py-2 tabular-nums">{formatNumber(r.rowNumber)}</td>
                      <td className="px-3 py-2" dir="ltr">{r.sku || '—'}</td>
                      <td className="px-3 py-2">{r.name || '—'}</td>
                      <td className="px-3 py-2 text-left tabular-nums">
                        {formatMoney(r.retailPriceRial, priceUnit)}
                      </td>
                      <td className="px-3 py-2 text-center tabular-nums">{formatNumber(r.openingStock)}</td>
                      <td className="px-3 py-2">
                        {r.errors.length === 0 ? (
                          <Badge tone="success">معتبر</Badge>
                        ) : (
                          <span className="text-[var(--app-danger)]">{r.errors.join(' · ')}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {result && (
          <Card>
            <div className="flex items-start gap-3">
              <CheckCircle2 className="h-6 w-6 text-[var(--app-success)] shrink-0 mt-0.5" />
              <div className="space-y-1 text-sm">
                <div className="font-bold">عملیات ورود اطلاعات با موفقیت انجام شد</div>
                <div className="text-xs text-[var(--lg-muted)] tabular-nums">
                  {formatNumber(result.created)} کالای جدید ایجاد شد · {formatNumber(result.updated)} کالا به‌روزرسانی شد ·{' '}
                  {formatNumber(result.stockEntries)} سند موجودی اولیه ثبت گردید · {formatNumber(result.errors.length)} خطا
                </div>
              </div>
            </div>
          </Card>
        )}
      </div>
    </AppLayout>
  );
}

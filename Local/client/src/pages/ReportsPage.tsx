import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button, Input, Menu, Spinner } from 'glisse';
import { FileSpreadsheet, Printer, RefreshCw, ShoppingBag, TrendingUp } from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { AppLayout } from '../components/layout/AppLayout.tsx';
import { Card, CardHeader } from '../components/ui/Card.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { GlassSelect } from '../components/ui/GlassSelect.tsx';
import { PartySearchSelect, ProductSearchSelect } from '../components/ui/EntitySearchSelect.tsx';
import { JalaliDatePicker } from '../components/ui/JalaliDatePicker.tsx';
import { PrintDocument, triggerDocumentPrint } from '../components/ui/PrintDocument.tsx';
import { apiGet, apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { isReportFeatureEnabled } from '../../../shared/features.ts';
import { formatMoney, formatNumber, toPersianDigits } from '../../../shared/normalize.ts';
import { formatJalali, todayIsoDate } from '../../../shared/jalali.ts';
import type {
  AccountNode,
  DashboardSummary,
  ReportKey,
  ReportResponse,
  Warehouse,
} from '../../../shared/types.ts';

interface ReportMetaItem {
  key: ReportKey;
  label: string;
  group: 'accounting' | 'sales' | 'inventory' | 'treasury';
  accountingOnly?: boolean;
  filters?: Array<'dates' | 'account' | 'party' | 'product' | 'warehouse' | 'days' | 'direction' | 'search'>;
}

const REPORT_CATALOG: ReportMetaItem[] = [
  // Sales & Profit first for everyday users
  { key: 'sales-by-day', label: 'فروش به تفکیک روز', group: 'sales', filters: ['dates'] },
  { key: 'sales-by-product', label: 'فروش به تفکیک کالا', group: 'sales', filters: ['dates'] },
  { key: 'sales-by-brand', label: 'فروش به تفکیک برند', group: 'sales', filters: ['dates'] },
  { key: 'sales-by-user', label: 'فروش به تفکیک کاربر', group: 'sales', filters: ['dates'] },
  { key: 'profit-by-invoice', label: 'سود به تفکیک فاکتور', group: 'sales', accountingOnly: true, filters: ['dates'] },
  { key: 'profit-by-product', label: 'سود به تفکیک کالا', group: 'sales', accountingOnly: true, filters: ['dates'] },
  { key: 'party-statement', label: 'صورت‌حساب مشتریان', group: 'sales', filters: ['party', 'dates'] },
  { key: 'aging-receivables', label: 'گزارش سنی مطالبات', group: 'sales', filters: [] },
  // Inventory
  { key: 'inventory-value', label: 'ارزش موجودی انبار', group: 'inventory', accountingOnly: true, filters: ['warehouse'] },
  { key: 'stock-card', label: 'کاردکس کالا', group: 'inventory', filters: ['product', 'warehouse', 'dates'] },
  { key: 'slow-moving', label: 'کالاهای راکد / کم‌فروش', group: 'inventory', filters: ['days'] },
  { key: 'reorder-list', label: 'لیست سفارش خرید', group: 'inventory', filters: [] },
  // Treasury
  { key: 'checks-report', label: 'گزارش چک‌ها', group: 'treasury', filters: ['direction', 'dates'] },
  { key: 'installments-report', label: 'گزارش اقساط و معوقات', group: 'treasury', filters: ['dates'] },
  // Accounting
  { key: 'journal', label: 'دفتر روزنامه', group: 'accounting', accountingOnly: true, filters: ['dates', 'account', 'search'] },
  { key: 'ledger', label: 'دفتر کل / معین', group: 'accounting', accountingOnly: true, filters: ['dates', 'account'] },
  { key: 'trial-balance', label: 'تراز آزمایشی ۴ ستونی', group: 'accounting', accountingOnly: true, filters: ['dates'] },
  { key: 'profit-loss', label: 'صورت سود و زیان', group: 'accounting', accountingOnly: true, filters: ['dates'] },
  { key: 'balance-sheet', label: 'ترازنامه', group: 'accounting', accountingOnly: true, filters: ['dates'] },
  { key: 'vat-summary', label: 'خلاصه مالیات ارزش افزوده (VAT)', group: 'accounting', accountingOnly: true, filters: ['dates'] },
];

const GROUP_LABELS: Record<ReportMetaItem['group'], string> = {
  sales: 'فروش، سود و مشتریان',
  inventory: 'انبار و کالا',
  treasury: 'چک‌ها و اقساط',
  accounting: 'گزارش‌های حسابداری',
};

export function ReportsPage() {
  const { settings, canSeeCost, features } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const currency = settings.displayCurrency;

  const availableReports = useMemo(
    () =>
      REPORT_CATALOG.filter(
        (r) => (!r.accountingOnly || canSeeCost) && isReportFeatureEnabled(r.key, features)
      ),
    [canSeeCost, features]
  );

  const initialKey = (searchParams.get('report') as ReportKey) || availableReports[0]?.key || 'sales-by-day';
  const [selectedKey, setSelectedKey] = useState<ReportKey>(
    availableReports.some((r) => r.key === initialKey) ? initialKey : availableReports[0]?.key || 'sales-by-day'
  );

  // Filter values (initialized from URL query string for deep-linking e.g. from PartiesPage)
  const [fromDate, setFromDate] = useState(() => searchParams.get('fromDate') || '');
  const [toDate, setToDate] = useState(() => searchParams.get('toDate') || '');
  const [accountId, setAccountId] = useState('');
  const [partyId, setPartyId] = useState(() => searchParams.get('partyId') || '');
  const [productId, setProductId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [days, setDays] = useState('60');
  const [direction, setDirection] = useState('');
  const [search, setSearch] = useState('');

  // Reference options
  const [accounts, setAccounts] = useState<AccountNode[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);

  const [report, setReport] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    Promise.all([
      canSeeCost ? apiGet('/api/accounting/accounts').catch(() => []) : Promise.resolve([]),
      apiGet('/api/warehouses').then((r) => r.items).catch(() => []),
      apiGet('/api/dashboard/summary').catch(() => null),
    ]).then(([accs, whs, sum]) => {
      setAccounts(accs);
      setWarehouses(whs);
      setSummary(sum);
    });
  }, [canSeeCost]);

  const isToman = currency === 'toman';
  const unitLabel = isToman ? 'تومان' : 'ریال';

  const chartData = useMemo(() => {
    if (!summary) return [];
    const scale = isToman ? 10 : 1;
    return summary.salesSeries.map((pt) => ({
      label: formatJalali(pt.date).slice(5),
      sales: Math.round(pt.salesRial / scale),
      profit: canSeeCost ? Math.round((pt.profitRial ?? 0) / scale) : undefined,
    }));
  }, [summary, isToman, canSeeCost]);

  const hasSalesData = useMemo(() => chartData.some((d) => d.sales !== 0), [chartData]);
  const hasProfitData = useMemo(() => chartData.some((d) => (d.profit ?? 0) !== 0), [chartData]);

  const formatAxisMoney = (v: number) => {
    if (Math.abs(v) >= 1_000_000) return `${toPersianDigits((v / 1_000_000).toFixed(1))}M`;
    if (Math.abs(v) >= 1_000) return `${toPersianDigits(Math.round(v / 1_000))}K`;
    return toPersianDigits(v);
  };

  const activeMeta = useMemo(
    () => availableReports.find((r) => r.key === selectedKey) || availableReports[0],
    [availableReports, selectedKey]
  );

  const buildQueryString = useCallback(() => {
    const p = new URLSearchParams();
    if (fromDate) p.set('fromDate', fromDate);
    if (toDate) p.set('toDate', toDate);
    if (accountId) p.set('accountId', accountId);
    if (partyId) p.set('partyId', partyId);
    if (productId) p.set('productId', productId);
    if (warehouseId) p.set('warehouseId', warehouseId);
    if (days) p.set('days', days);
    if (direction) p.set('direction', direction);
    if (search.trim()) p.set('search', search.trim());
    return p.toString();
  }, [fromDate, toDate, accountId, partyId, productId, warehouseId, days, direction, search]);

  const loadReport = useCallback(async () => {
    if (!activeMeta) return;
    setLoading(true);
    try {
      const qs = buildQueryString();
      const res = await apiRequest<ReportResponse>(
        `/api/reports/${activeMeta.key}${qs ? `?${qs}` : ''}`
      );
      setReport(res);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در تولید گزارش.');
      setReport(null);
    } finally {
      setLoading(false);
    }
  }, [activeMeta, buildQueryString]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const handleSelectReport = (key: ReportKey) => {
    setSelectedKey(key);
    setSearchParams({ report: key });
  };

  const handleExportExcel = () => {
    if (!activeMeta) return;
    const qs = buildQueryString();
    window.location.href = `/api/reports/${activeMeta.key}/export${qs ? `?${qs}` : ''}`;
  };

  const handlePrint = () => {
    if (!report || report.rows.length === 0) {
      toast.warning('داده‌ای برای چاپ با فیلترهای فعلی وجود ندارد.');
      return;
    }
    triggerDocumentPrint();
  };

  const formatCell = (val: string | number | null | undefined, format?: string) => {
    if (val === null || val === undefined || val === '') return '—';
    if (format === 'money' && typeof val === 'number') {
      return formatMoney(val, currency, { withUnit: false });
    }
    if (format === 'number' && typeof val === 'number') {
      return formatNumber(val);
    }
    if (format === 'percent' && typeof val === 'number') {
      return `${toPersianDigits(val)}٪`;
    }
    if (format === 'date' && typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val)) {
      return formatJalali(val);
    }
    return String(val);
  };

  const filters = activeMeta?.filters || [];

  return (
    <AppLayout
      title="گزارش‌ها و نمودارها"
      subtitle="نمودارهای فروش و سود، گزارش‌های فروشگاه، انبار، چک و اقساط"
      toolbarActions={
        <div className="flex items-center gap-2">
          <Menu
            aria-label="سایر عملیات گزارش"
            align="end"
            items={[
              {
                label: 'به‌روزرسانی',
                icon: <RefreshCw className="h-4 w-4" />,
                onSelect: () => void loadReport(),
              },
            ]}
          />
          <Button variant="glass" size="sm" icon={<Printer className="h-4 w-4" />} onClick={handlePrint}>
            <span className="hidden sm:inline">چاپ</span>
          </Button>
          <Button variant="filled" size="sm" icon={<FileSpreadsheet className="h-4 w-4" />} onClick={handleExportExcel}>
            <span className="hidden sm:inline">خروجی اکسل</span>
          </Button>
        </div>
      }
    >
      <div className="space-y-8">
        {/* Charts moved from Home */}
        {summary && (
          <div className={`grid grid-cols-1 gap-6 ${canSeeCost ? 'lg:grid-cols-2' : ''}`}>
            <Card>
              <CardHeader
                title="روند فروش ۱۴ روز گذشته"
                subtitle={`فروش خالص ۳۰ روز اخیر: ${formatMoney(summary.monthSalesRial, currency)}`}
              />
              {!hasSalesData ? (
                <div className="flex h-[240px] flex-col items-center justify-center gap-2 text-center">
                  <ShoppingBag className="h-8 w-8 text-[var(--lg-muted)] opacity-50" strokeWidth={1.5} />
                  <p className="text-[14px] font-medium text-[var(--lg-foreground)]">داده‌ای برای نمایش وجود ندارد</p>
                  <p className="text-[13px] text-[var(--lg-muted)]">هنوز فروشی در ۱۴ روز گذشته ثبت نشده است.</p>
                </div>
              ) : (
                <div className="h-[240px] w-full mt-2" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chartData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="reportSalesFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#0f766e" stopOpacity={0.28} />
                          <stop offset="95%" stopColor="#0f766e" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(86,99,96,0.18)" />
                      <XAxis dataKey="label" tick={{ fontSize: 12, fill: 'var(--lg-muted)', fontFamily: 'Vazirmatn, sans-serif' }} />
                      <YAxis
                        tickFormatter={formatAxisMoney}
                        tick={{ fontSize: 12, fill: 'var(--lg-muted)', fontFamily: 'Vazirmatn, sans-serif' }}
                        width={56}
                      />
                      <Tooltip
                        formatter={(val) => [`${formatNumber(Number(val ?? 0))} ${unitLabel}`, 'فروش خالص']}
                        contentStyle={{
                          borderRadius: 12,
                          border: '1px solid rgba(20,29,27,0.12)',
                          background: 'var(--app-surface)',
                          color: 'var(--app-text)',
                          direction: 'rtl',
                          fontSize: 13,
                          fontFamily: 'Vazirmatn, sans-serif',
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="sales"
                        stroke="#0f766e"
                        strokeWidth={2.2}
                        fillOpacity={1}
                        fill="url(#reportSalesFill)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>

            {canSeeCost && (
              <Card>
                <CardHeader
                  title="سود ناخالص ۱۴ روز گذشته"
                  subtitle={`سود ناخالص ۳۰ روز اخیر: ${formatMoney(summary.monthProfitRial ?? 0, currency)}`}
                />
                {!hasProfitData ? (
                  <div className="flex h-[240px] flex-col items-center justify-center gap-2 text-center">
                    <TrendingUp className="h-8 w-8 text-[var(--lg-muted)] opacity-50" strokeWidth={1.5} />
                    <p className="text-[14px] font-medium text-[var(--lg-foreground)]">داده‌ای برای نمایش وجود ندارد</p>
                    <p className="text-[13px] text-[var(--lg-muted)]">هنوز سودی در ۱۴ روز گذشته ثبت نشده است.</p>
                  </div>
                ) : (
                  <div className="h-[240px] w-full mt-2" dir="ltr">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(86,99,96,0.18)" />
                        <XAxis dataKey="label" tick={{ fontSize: 12, fill: 'var(--lg-muted)', fontFamily: 'Vazirmatn, sans-serif' }} />
                        <YAxis
                          tickFormatter={formatAxisMoney}
                          tick={{ fontSize: 12, fill: 'var(--lg-muted)', fontFamily: 'Vazirmatn, sans-serif' }}
                          width={56}
                        />
                        <Tooltip
                          formatter={(val) => [`${formatNumber(Number(val ?? 0))} ${unitLabel}`, 'سود ناخالص']}
                          contentStyle={{
                            borderRadius: 12,
                            border: '1px solid rgba(20,29,27,0.12)',
                            background: 'var(--app-surface)',
                            color: 'var(--app-text)',
                            direction: 'rtl',
                            fontSize: 13,
                            fontFamily: 'Vazirmatn, sans-serif',
                          }}
                        />
                        <Bar dataKey="profit" fill="#15803d" radius={[6, 6, 0, 0]} maxBarSize={28} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </Card>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Sidebar Report Catalog */}
          <Card className="lg:col-span-3 h-fit space-y-5">
            {(['sales', 'inventory', 'treasury', 'accounting'] as const).map((groupKey) => {
            const list = availableReports.filter((r) => r.group === groupKey);
            if (list.length === 0) return null;
            return (
              <div key={groupKey}>
                <div className="mb-1.5 text-[12px] font-semibold text-[var(--lg-muted)] px-2">
                  {GROUP_LABELS[groupKey]}
                </div>
                <div className="space-y-0.5">
                  {list.map((item) => {
                    const active = item.key === selectedKey;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => handleSelectReport(item.key)}
                        className={`w-full text-right rounded-full px-3.5 py-2 text-[13px] transition-colors ${
                          active
                            ? 'bg-[var(--app-accent)] text-white font-semibold'
                            : 'hover:bg-[var(--app-surface-subtle)] text-[var(--app-text)]'
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </Card>

        {/* Main Report Viewer */}
        <div className="lg:col-span-9 space-y-4">
          {/* Dynamic Filters */}
          {filters.length > 0 && (
            <Card>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 items-end">
                {filters.includes('dates') && (
                  <>
                    <JalaliDatePicker label="از تاریخ" value={fromDate} onChange={setFromDate} />
                    <JalaliDatePicker label="تا تاریخ" value={toDate} onChange={setToDate} />
                  </>
                )}
                {filters.includes('account') && (
                  <div className="space-y-1">
                    <div className="text-xs text-[var(--lg-muted)]">حساب</div>
                    <GlassSelect
                      value={accountId}
                      onValueChange={setAccountId}
                      items={[
                        { value: '', label: 'همه حساب‌ها' },
                        ...accounts.map((a) => ({ value: String(a.id), label: `${a.code} — ${a.name}` })),
                      ]}
                    />
                  </div>
                )}
                {filters.includes('party') && (
                  <div className="space-y-1">
                    <div className="text-xs text-[var(--lg-muted)]">طرف حساب</div>
                    <PartySearchSelect
                      value={partyId}
                      emptyOptionLabel="همه طرف‌های حساب (خلاصه مانده)"
                      onValueChange={(v) => setPartyId(v)}
                    />
                  </div>
                )}
                {filters.includes('product') && (
                  <div className="space-y-1">
                    <div className="text-xs text-[var(--lg-muted)]">کالا</div>
                    <ProductSearchSelect
                      value={productId}
                      emptyOptionLabel="همه کالاها"
                      onValueChange={(v) => setProductId(v)}
                    />
                  </div>
                )}
                {filters.includes('warehouse') && (
                  <div className="space-y-1">
                    <div className="text-xs text-[var(--lg-muted)]">انبار</div>
                    <GlassSelect
                      value={warehouseId}
                      onValueChange={setWarehouseId}
                      items={[
                        { value: '', label: 'همه انبارها' },
                        ...warehouses.map((w) => ({ value: String(w.id), label: w.name })),
                      ]}
                    />
                  </div>
                )}
                {filters.includes('days') && (
                  <div className="space-y-1">
                    <div className="text-xs text-[var(--lg-muted)]">بازه راکد (روز)</div>
                    <GlassSelect
                      value={days}
                      onValueChange={setDays}
                      items={[
                        { value: '30', label: '۳۰ روز اخیر' },
                        { value: '60', label: '۶۰ روز اخیر' },
                        { value: '90', label: '۹۰ روز اخیر' },
                        { value: '180', label: '۶ ماه اخیر' },
                      ]}
                    />
                  </div>
                )}
                {filters.includes('direction') && (
                  <div className="space-y-1">
                    <div className="text-xs text-[var(--lg-muted)]">نوع چک</div>
                    <GlassSelect
                      value={direction}
                      onValueChange={setDirection}
                      items={[
                        { value: '', label: 'همه چک‌ها' },
                        { value: 'receivable', label: 'چک‌های دریافتی' },
                        { value: 'payable', label: 'چک‌های پرداختی' },
                      ]}
                    />
                  </div>
                )}
                {filters.includes('search') && (
                  <div className="space-y-1">
                    <div className="text-xs text-[var(--lg-muted)]">جستجو</div>
                    <Input value={search} onValueChange={setSearch} placeholder="کلمه کلیدی..." />
                  </div>
                )}
                <div className="flex gap-2">
                  <Button
                    variant="glass"
                    size="sm"
                    onClick={() => {
                      setFromDate('');
                      setToDate('');
                      setAccountId('');
                      setPartyId('');
                      setProductId('');
                      setWarehouseId('');
                      setDirection('');
                      setSearch('');
                    }}
                  >
                    پاک کردن فیلتر
                  </Button>
                </div>
              </div>
            </Card>
          )}

          {/* Printable Report Canvas */}
          <div id="report-print-area" className="space-y-4">
            <Card>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--lg-separator)] pb-3 mb-4">
                <div>
                  <h2 className="text-base font-bold text-[var(--lg-foreground)]">
                    {report?.title || activeMeta?.label}
                  </h2>
                  {report?.subtitle && (
                    <p className="text-xs text-[var(--lg-muted)] mt-0.5">{report.subtitle}</p>
                  )}
                </div>
                <div className="text-[12px] text-[var(--lg-muted)] tabular-nums text-left">
                  <div>{settings.shopName}</div>
                  <div>تاریخ چاپ: {formatJalali(todayIsoDate())} · واحد: {currency === 'toman' ? 'تومان' : 'ریال'}</div>
                </div>
              </div>

              {report?.summary && report.summary.length > 0 && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 mb-5">
                  {report.summary.map((s, idx) => (
                    <div key={idx} className="rounded-[12px] bg-[var(--app-surface-subtle)] p-4">
                      <div className="text-[12.5px] font-medium text-[var(--app-text-muted)]">{s.label}</div>
                      <div className="mt-1.5 flex items-center gap-2">
                        {s.format ? (
                          <span className="kpi-value text-[20px] font-bold text-[var(--app-text)]">
                            {s.format === 'money' && typeof s.value === 'number'
                              ? formatMoney(s.value, currency)
                              : formatCell(s.value, s.format)}
                          </span>
                        ) : (
                          <Badge tone={s.tone || 'neutral'}>{String(s.value)}</Badge>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {loading ? (
                <div className="py-14 flex items-center justify-center gap-2 text-[13px] text-[var(--app-text-muted)]">
                  <Spinner size="md" />
                  <span>در حال تهیه گزارش...</span>
                </div>
              ) : !report || report.rows.length === 0 ? (
                <div className="py-14 text-center text-[13px] text-[var(--app-text-muted)]">
                  داده‌ای برای نمایش با فیلترهای انتخاب‌شده یافت نشد.
                </div>
              ) : (
                <div className="max-h-[calc(100dvh-290px)] overflow-auto">
                  <table className="w-full text-[13.5px] border-separate border-spacing-0 bg-[var(--app-surface)]">
                    <thead>
                      <tr className="text-[var(--app-text-muted)]">
                        {report.columns.map((c) => (
                          <th
                            key={c.key}
                            className={`sticky top-0 z-10 border-b border-[var(--app-divider)] bg-[var(--app-surface-subtle)] py-3.5 px-4 text-[12.5px] font-semibold whitespace-nowrap ${
                              c.align === 'end' ? 'text-left' : c.align === 'center' ? 'text-center' : 'text-right'
                            }`}
                          >
                            {c.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--app-divider)]">
                      {report.rows.map((row, rIdx) => (
                        <tr key={rIdx} className="bg-[var(--app-surface)] hover:bg-[var(--app-table-hover)]">
                          {report.columns.map((c) => (
                            <td
                              key={c.key}
                              className={`py-3.5 px-4 ${
                                c.align === 'end' ? 'text-left tabular-nums' : c.align === 'center' ? 'text-center tabular-nums' : 'text-right'
                              }`}
                            >
                              {formatCell(row[c.key], c.format)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                    {report.totals && (
                      <tfoot>
                        <tr className="border-t-2 border-[var(--app-divider)] bg-[var(--app-surface-subtle)] font-bold">
                          {report.columns.map((c, idx) => (
                            <td
                              key={c.key}
                              className={`py-3.5 px-4 ${
                                c.align === 'end' ? 'text-left tabular-nums' : c.align === 'center' ? 'text-center tabular-nums' : 'text-right'
                              }`}
                            >
                              {idx === 0
                                ? 'جمع کل'
                                : report.totals?.[c.key] !== undefined
                                  ? formatCell(report.totals[c.key], c.format)
                                  : ''}
                            </td>
                          ))}
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              )}
            </Card>
          </div>
        </div>
      </div>
      </div>

      {report && report.rows.length > 0 && (
        <PrintDocument
          shopName={settings.shopName}
          shopLogoUrl={settings.shopLogoUrl}
          title={report.title}
          subtitle={report.subtitle}
          currencyUnit={unitLabel}
          summary={report.summary?.map((s) => ({
            label: s.label,
            value:
              s.format === 'money' && typeof s.value === 'number'
                ? formatMoney(s.value, currency)
                : formatCell(s.value, s.format),
          }))}
        >
          <table className="print-doc-table">
            <thead>
              <tr>
                {report.columns.map((c) => (
                  <th
                    key={c.key}
                    className={
                      c.align === 'end' ? 'num' : c.align === 'center' ? 'center' : undefined
                    }
                  >
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {report.columns.map((c) => (
                    <td
                      key={c.key}
                      className={
                        c.align === 'end' ? 'num' : c.align === 'center' ? 'center' : undefined
                      }
                    >
                      {formatCell(row[c.key], c.format)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            {report.totals && (
              <tfoot>
                <tr>
                  {report.columns.map((c, idx) => (
                    <td
                      key={c.key}
                      className={
                        c.align === 'end' ? 'num' : c.align === 'center' ? 'center' : undefined
                      }
                    >
                      {idx === 0
                        ? 'جمع کل'
                        : report.totals?.[c.key] !== undefined
                          ? formatCell(report.totals[c.key], c.format)
                          : ''}
                    </td>
                  ))}
                </tr>
              </tfoot>
            )}
          </table>
        </PrintDocument>
      )}
    </AppLayout>
  );
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Spinner } from 'glisse';
import {
  ArrowUpLeft,
  CalendarClock,
  Landmark,
  Package,
  PackagePlus,
  Plus,
  RefreshCw,
  Search,
  ShoppingCart,
  Wallet,
  WalletCards,
} from 'lucide-react';
import {
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AppLayout } from '../components/layout/AppLayout.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { formatMoney, formatNumber, toPersianDigits } from '../../../shared/normalize.ts';
import { formatJalali } from '../../../shared/jalali.ts';
import type {
  DashboardSummary,
  DueReminderSummary,
  PaginatedResult,
  Product,
} from '../../../shared/types.ts';

const RING_COLORS = ['#16A34A', '#EC4899', '#2563EB', '#F97316', '#0F766E'];

interface CategoryStockSlice {
  name: string;
  qty: number;
  color: string;
}

const WEEKDAY_SHORT = ['یک', 'دو', 'سه', 'چهار', 'پنج', 'جمعه', 'شنبه'];

function shortDayLabel(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return formatJalali(iso, false).slice(5);
  return WEEKDAY_SHORT[d.getUTCDay()] || formatJalali(iso, false).slice(5);
}

export function DashboardPage() {
  const { settings, user, hasFeature, canSeeCost } = useAuth();
  const navigate = useNavigate();
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [reminders, setReminders] = useState<DueReminderSummary | null>(null);
  const [categoryStock, setCategoryStock] = useState<CategoryStockSlice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const canSellOrCollect = Boolean(user && ['admin', 'cashier', 'accountant'].includes(user.role));
  const showChecks = canSellOrCollect && hasFeature('checks');
  const showInstallments = canSellOrCollect && hasFeature('installments');
  const currency = settings.displayCurrency;
  const isToman = currency === 'toman';
  const unitLabel = isToman ? 'تومان' : 'ریال';

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const fetchAllProducts = async (): Promise<Product[]> => {
        const first = await apiRequest<PaginatedResult<Product>>('/api/products?pageSize=100&page=1');
        const items = [...(first.items || [])];
        const totalPages = Math.min(first.totalPages || 1, 10);
        if (totalPages > 1) {
          const rest = await Promise.all(
            Array.from({ length: totalPages - 1 }, (_, i) =>
              apiRequest<PaginatedResult<Product>>(`/api/products?pageSize=100&page=${i + 2}`).catch(() => null)
            )
          );
          for (const res of rest) {
            if (res?.items) items.push(...res.items);
          }
        }
        return items;
      };

      const [sumRes, remRes, allProducts] = await Promise.all([
        apiRequest<DashboardSummary>('/api/dashboard/summary'),
        showChecks || showInstallments
          ? apiRequest<DueReminderSummary>('/api/reminders/summary?days=7').catch(() => null)
          : Promise.resolve(null),
        fetchAllProducts().catch(() => [] as Product[]),
      ]);

      setSummary(sumRes);
      setReminders(remRes);

      const totals = new Map<string, number>();
      for (const p of allProducts) {
        if (!p.isActive) continue;
        const qty = Math.max(0, Number(p.totalStock || 0));
        if (qty <= 0) continue;
        const key = (p.categoryName || '').trim() || 'بدون دسته‌بندی';
        totals.set(key, (totals.get(key) || 0) + qty);
      }

      const sorted = Array.from(totals.entries())
        .sort((a, b) => b[1] - a[1]);

      const slices: CategoryStockSlice[] = [];
      const topLimit = 3;
      const top = sorted.slice(0, topLimit);
      const overflow = sorted.slice(topLimit);
      top.forEach(([name, qty], idx) => {
        slices.push({
          name,
          qty: Math.round(qty * 100) / 100,
          color: RING_COLORS[idx % RING_COLORS.length],
        });
      });
      if (overflow.length > 0) {
        const restQty = overflow.reduce((s, [, q]) => s + q, 0);
        slices.push({
          name: 'سایر دسته‌ها',
          qty: Math.round(restQty * 100) / 100,
          color: '#2563EB',
        });
        // Ensure top 3 stay Green, Pink, Blue when overflow merges
        if (slices.length === 4) {
          slices[0].color = '#16A34A';
          slices[1].color = '#EC4899';
          slices[2].color = '#2563EB';
          slices[3].color = '#94A3B8';
        }
      }
      setCategoryStock(slices);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در دریافت اطلاعات صفحه اصلی.');
    } finally {
      setLoading(false);
    }
  }, [showChecks, showInstallments]);

  useEffect(() => {
    void load();
  }, [load]);

  // 7-day sales smooth line chart data
  const sevenDayData = useMemo(() => {
    if (!summary?.salesSeries) return [];
    const scale = isToman ? 10 : 1;
    return summary.salesSeries.slice(-7).map((pt) => ({
      day: shortDayLabel(pt.date),
      fullDate: formatJalali(pt.date, false),
      sales: Math.round(pt.salesRial / scale),
      profit: canSeeCost ? Math.round((pt.profitRial ?? 0) / scale) : undefined,
      salesRial: pt.salesRial,
      profitRial: pt.profitRial ?? 0,
    }));
  }, [summary, isToman, canSeeCost]);

  const sevenDaySalesTotalRial = useMemo(
    () => (summary?.salesSeries || []).slice(-7).reduce((s, p) => s + p.salesRial, 0),
    [summary]
  );
  const sevenDayProfitTotalRial = useMemo(
    () => (summary?.salesSeries || []).slice(-7).reduce((s, p) => s + (p.profitRial ?? 0), 0),
    [summary]
  );
  const hasChartData = useMemo(
    () => sevenDayData.some((d) => d.sales !== 0 || (d.profit ?? 0) !== 0),
    [sevenDayData]
  );

  const totalCategoryUnits = useMemo(
    () => Math.round(categoryStock.reduce((s, c) => s + c.qty, 0) * 100) / 100,
    [categoryStock]
  );

  const pieData = useMemo(() => {
    if (categoryStock.length > 0) return categoryStock;
    return [{ name: 'بدون موجودی', qty: 1, color: 'var(--app-pill-bg)' }];
  }, [categoryStock]);

  // Combined due checks & installments list
  const dueItems = useMemo(() => {
    const list: Array<{
      key: string;
      title: string;
      meta: string;
      badge: string;
      tone: 'danger' | 'warning';
      to: string;
      dueDate: string;
      overdue: boolean;
    }> = [];

    if (reminders) {
      const overdueCheckIds = new Set(reminders.overdueChecks.map((c) => c.id));
      for (const chk of [...reminders.overdueChecks, ...reminders.dueSoonChecks]) {
        const overdue = overdueCheckIds.has(chk.id);
        list.push({
          key: `chk-${chk.id}`,
          title: chk.partyName || chk.bankName || `چک ${chk.checkNumber}`,
          meta: `${formatMoney(chk.amountRial, currency)} · ${formatJalali(chk.dueDate, false)}`,
          badge: overdue ? 'سررسید گذشته' : 'نزدیک سررسید',
          tone: overdue ? 'danger' : 'warning',
          to: '/checks',
          dueDate: chk.dueDate,
          overdue,
        });
      }

      const overdueInstIds = new Set(reminders.overdueInstallments.map((i) => i.id));
      for (const inst of [...reminders.overdueInstallments, ...reminders.dueSoonInstallments]) {
        const overdue = overdueInstIds.has(inst.id);
        list.push({
          key: `inst-${inst.id}`,
          title: `${inst.partyName || 'مشتری'} · قسط ${formatNumber(inst.sequenceNo)}`,
          meta: `${formatMoney(inst.amountRial - inst.paidRial, currency)} · ${formatJalali(inst.dueDate, false)}`,
          badge: overdue ? 'معوق' : 'نزدیک سررسید',
          tone: overdue ? 'danger' : 'warning',
          to: '/installments',
          dueDate: inst.dueDate,
          overdue,
        });
      }
    }

    return list.sort((a, b) => {
      if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
      return a.dueDate.localeCompare(b.dueDate);
    });
  }, [reminders, currency]);

  const formatAxisMoney = (v: number) => {
    if (Math.abs(v) >= 1_000_000) return `${toPersianDigits((v / 1_000_000).toFixed(1))}M`;
    if (Math.abs(v) >= 1_000) return `${toPersianDigits(Math.round(v / 1_000))}K`;
    return toPersianDigits(v);
  };

  return (
    <AppLayout title="خانه" hideHeaderTitle>
      {/* Title row: 28px medium title + small quick action pills + near-black "فروش جدید" pill */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[28px] font-medium leading-tight tracking-[-0.01em] text-[var(--app-text)]">
          نمای کلی فروشگاه
        </h1>

        <div className="flex flex-wrap items-center gap-2">
          {canSellOrCollect && (
            <Link
              to="/treasury?action=receive"
              className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--app-surface)] px-3.5 text-[12.5px] font-medium text-[var(--app-text)] shadow-[var(--app-card-shadow)] transition-colors hover:bg-[var(--app-pill-hover)]"
            >
              <Wallet className="h-3.5 w-3.5 text-[var(--app-text-muted)]" />
              <span>دریافت پول</span>
            </Link>
          )}
          <Link
            to="/movements?action=in"
            className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--app-surface)] px-3.5 text-[12.5px] font-medium text-[var(--app-text)] shadow-[var(--app-card-shadow)] transition-colors hover:bg-[var(--app-pill-hover)]"
          >
            <PackagePlus className="h-3.5 w-3.5 text-[var(--app-text-muted)]" />
            <span>ورود کالا</span>
          </Link>
          <Link
            to="/products?focus=search"
            className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--app-surface)] px-3.5 text-[12.5px] font-medium text-[var(--app-text)] shadow-[var(--app-card-shadow)] transition-colors hover:bg-[var(--app-pill-hover)]"
          >
            <Search className="h-3.5 w-3.5 text-[var(--app-text-muted)]" />
            <span>جستجوی کالا</span>
          </Link>
          <button
            type="button"
            onClick={() => void load()}
            aria-label="به‌روزرسانی"
            title="به‌روزرسانی"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--app-surface)] text-[var(--app-text-muted)] shadow-[var(--app-card-shadow)] transition-colors hover:bg-[var(--app-pill-hover)] hover:text-[var(--app-text)] cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          {canSellOrCollect && (
            <button
              type="button"
              onClick={() => navigate('/pos')}
              className="inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--app-primary-pill)] px-5 text-[13.5px] font-medium text-[var(--app-primary-pill-text)] shadow-[0_4px_12px_rgba(0,0,0,0.14)] transition-colors hover:bg-[var(--app-primary-pill-hover)] cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>فروش جدید</span>
            </button>
          )}
        </div>
      </div>

      {loading && !summary ? (
        <div className="flex min-h-[340px] items-center justify-center gap-2 text-sm text-[var(--app-text-muted)]">
          <Spinner size="md" />
          <span>در حال بارگذاری...</span>
        </div>
      ) : error ? (
        <div className="rounded-[16px] bg-[var(--app-surface)] p-12 text-center shadow-[var(--app-card-shadow)]">
          <p className="mb-3 text-sm text-[var(--app-danger)]">{error}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex h-9 items-center rounded-full bg-[var(--app-pill-bg)] px-4 text-[13px] font-medium text-[var(--app-text)] hover:bg-[var(--app-pill-hover)] cursor-pointer"
          >
            تلاش مجدد
          </button>
        </div>
      ) : summary ? (
        <div className="space-y-4">
          {/* Row 1: Three white summary cards with glossy round icons (green, blue, pink) */}
          <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {/* Card 1: Today's Sales (Green glossy icon) */}
            <div className="flex flex-col justify-between gap-5 rounded-[16px] bg-[var(--app-surface)] p-5 shadow-[var(--app-card-shadow)]">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-white"
                    style={{
                      background: 'linear-gradient(145deg, #22c55e 0%, #16a34a 58%, #15803d 100%)',
                      boxShadow:
                        '0 6px 14px rgba(22, 163, 74, 0.28), inset 0 1px 2px rgba(255, 255, 255, 0.5), inset 0 -2px 4px rgba(0, 0, 0, 0.14)',
                    }}
                  >
                    <ShoppingCart className="h-5 w-5" strokeWidth={2} />
                  </div>
                  <div className="min-w-0 leading-snug">
                    <div className="text-[14px] font-semibold text-[var(--app-text)]">فروش</div>
                    <div className="text-[14px] font-medium text-[var(--app-text)]">امروز</div>
                  </div>
                </div>
                <Link
                  to="/invoices"
                  aria-label="مشاهده فاکتورها"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--app-canvas)] text-[var(--app-text-muted)] transition-colors hover:bg-[var(--app-pill-hover)] hover:text-[var(--app-text)]"
                >
                  <ArrowUpLeft className="h-4 w-4" />
                </Link>
              </div>

              <div className="flex items-baseline gap-2 min-w-0">
                <span className="kpi-value truncate text-[clamp(26px,2.4vw,36px)] font-semibold leading-none tracking-[-0.02em] text-[var(--app-text)]">
                  {formatMoney(summary.todaySalesRial, currency, { withUnit: false })}
                </span>
                <span className="shrink-0 text-[12.5px] font-medium text-[var(--app-text-muted)]">
                  {unitLabel}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 text-[12.5px] text-[var(--app-text-muted)]">
                <span>{formatNumber(summary.todayInvoiceCount)} فاکتور ثبت‌شده</span>
                <span className="rounded-full bg-[var(--app-canvas)] px-2.5 py-1 text-[12px] font-medium text-[var(--app-text)]">
                  امروز
                </span>
              </div>
            </div>

            {/* Card 2: Cash & Bank (Blue glossy icon) */}
            <div className="flex flex-col justify-between gap-5 rounded-[16px] bg-[var(--app-surface)] p-5 shadow-[var(--app-card-shadow)]">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-white"
                    style={{
                      background: 'linear-gradient(145deg, #3b82f6 0%, #2563eb 58%, #1d4ed8 100%)',
                      boxShadow:
                        '0 6px 14px rgba(37, 99, 235, 0.28), inset 0 1px 2px rgba(255, 255, 255, 0.5), inset 0 -2px 4px rgba(0, 0, 0, 0.14)',
                    }}
                  >
                    <Landmark className="h-5 w-5" strokeWidth={2} />
                  </div>
                  <div className="min-w-0 leading-snug">
                    <div className="text-[14px] font-semibold text-[var(--app-text)]">موجودی</div>
                    <div className="text-[14px] font-medium text-[var(--app-text)]">نقد و بانک</div>
                  </div>
                </div>
                <Link
                  to="/treasury"
                  aria-label="مشاهده صندوق و بانک"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--app-canvas)] text-[var(--app-text-muted)] transition-colors hover:bg-[var(--app-pill-hover)] hover:text-[var(--app-text)]"
                >
                  <ArrowUpLeft className="h-4 w-4" />
                </Link>
              </div>

              <div className="flex items-baseline gap-2 min-w-0">
                <span className="kpi-value truncate text-[clamp(26px,2.4vw,36px)] font-semibold leading-none tracking-[-0.02em] text-[var(--app-text)]">
                  {formatMoney(summary.totalCashAndBankRial, currency, { withUnit: false })}
                </span>
                <span className="shrink-0 text-[12.5px] font-medium text-[var(--app-text-muted)]">
                  {unitLabel}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 text-[12.5px] text-[var(--app-text-muted)]">
                <span className="truncate">
                  نقدی: {formatMoney(summary.totalCashBalanceRial, currency)}
                </span>
                <Link
                  to="/treasury"
                  className="shrink-0 rounded-full bg-[var(--app-canvas)] px-2.5 py-1 text-[12px] font-medium text-[var(--app-text)] hover:bg-[var(--app-pill-hover)]"
                >
                  صندوق و بانک
                </Link>
              </div>
            </div>

            {/* Card 3: Active Products (Pink glossy icon) */}
            <div className="flex flex-col justify-between gap-5 rounded-[16px] bg-[var(--app-surface)] p-5 shadow-[var(--app-card-shadow)]">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-white"
                    style={{
                      background: 'linear-gradient(145deg, #f472b6 0%, #ec4899 58%, #db2777 100%)',
                      boxShadow:
                        '0 6px 14px rgba(236, 72, 153, 0.28), inset 0 1px 2px rgba(255, 255, 255, 0.5), inset 0 -2px 4px rgba(0, 0, 0, 0.14)',
                    }}
                  >
                    <Package className="h-5 w-5" strokeWidth={2} />
                  </div>
                  <div className="min-w-0 leading-snug">
                    <div className="text-[14px] font-semibold text-[var(--app-text)]">کالاهای</div>
                    <div className="text-[14px] font-medium text-[var(--app-text)]">فعال</div>
                  </div>
                </div>
                <Link
                  to="/products"
                  aria-label="مشاهده کالاها"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--app-canvas)] text-[var(--app-text-muted)] transition-colors hover:bg-[var(--app-pill-hover)] hover:text-[var(--app-text)]"
                >
                  <ArrowUpLeft className="h-4 w-4" />
                </Link>
              </div>

              <div className="flex items-baseline gap-2 min-w-0">
                <span className="kpi-value text-[clamp(28px,2.5vw,36px)] font-semibold leading-none tracking-[-0.02em] text-[var(--app-text)]">
                  {formatNumber(summary.activeProducts)}
                </span>
                <span className="text-[12.5px] font-medium text-[var(--app-text-muted)]">
                  از {formatNumber(summary.totalProducts)} کالا
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 text-[12.5px] text-[var(--app-text-muted)]">
                <span>{formatNumber(summary.totalUnitsInStock)} عدد موجودی کل</span>
                {summary.lowStockCount > 0 ? (
                  <Badge tone="warning">{formatNumber(summary.lowStockCount)} کم‌موجود</Badge>
                ) : (
                  <Badge tone="success">موجودی کافی</Badge>
                )}
              </div>
            </div>
          </section>

          {/* Row 2: Three equal tall white cards */}
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-3 items-stretch">
            {/* Card 1: 7-day sales smooth line chart */}
            <div className="flex h-full flex-col justify-between gap-4 rounded-[16px] bg-[var(--app-surface)] p-5 shadow-[var(--app-card-shadow)]">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[16px] font-semibold text-[var(--app-text)]">
                  روند فروش ۷ روزه
                </h2>
                <Link
                  to="/reports"
                  className="inline-flex items-center rounded-full bg-[var(--app-canvas)] px-3 py-1 text-[12px] font-medium text-[var(--app-text-muted)] transition-colors hover:bg-[var(--app-pill-hover)] hover:text-[var(--app-text)]"
                >
                  ۷ روز اخیر
                </Link>
              </div>

              <div className="flex flex-1 flex-col rounded-[14px] bg-[var(--app-chart-bg)] p-3.5">
                <div className="mb-3 flex flex-wrap items-center justify-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--app-primary-pill)] px-3 py-1 text-[11.5px] font-medium text-[var(--app-primary-pill-text)]">
                    <span className="h-2 w-2 rounded-full bg-[#3b82f6]" />
                    <span>فروش خالص</span>
                  </span>
                  {canSeeCost && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--app-surface)] px-3 py-1 text-[11.5px] font-medium text-[var(--app-text)] shadow-sm">
                      <span className="h-2 w-2 rounded-full bg-[#ec4899]" />
                      <span>سود ناخالص</span>
                    </span>
                  )}
                </div>

                {!hasChartData ? (
                  <div className="flex min-h-[190px] flex-1 flex-col items-center justify-center gap-1.5 text-center text-[13px] text-[var(--app-text-muted)]">
                    <ShoppingCart className="h-7 w-7 opacity-40" strokeWidth={1.5} />
                    <span>هنوز فروشی در ۷ روز اخیر ثبت نشده است.</span>
                  </div>
                ) : (
                  <div className="h-[195px] w-full flex-1" dir="ltr">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={sevenDayData} margin={{ top: 8, right: 8, left: -12, bottom: 2 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(100,116,139,0.16)" />
                        <XAxis
                          dataKey="day"
                          axisLine={false}
                          tickLine={false}
                          tick={{ fontSize: 11.5, fill: 'var(--app-text-muted)', fontFamily: 'Vazirmatn, sans-serif' }}
                        />
                        <YAxis
                          axisLine={false}
                          tickLine={false}
                          tickFormatter={formatAxisMoney}
                          tick={{ fontSize: 11, fill: 'var(--app-text-muted)', fontFamily: 'Vazirmatn, sans-serif' }}
                          width={54}
                        />
                        <Tooltip
                          labelFormatter={(_, payload) => payload?.[0]?.payload?.fullDate || ''}
                          formatter={(val, name) => [
                            `${formatNumber(Number(val ?? 0))} ${unitLabel}`,
                            name === 'sales' ? 'فروش خالص' : 'سود ناخالص',
                          ]}
                          contentStyle={{
                            borderRadius: 12,
                            border: 'none',
                            boxShadow: '0 8px 24px rgba(15, 23, 42, 0.12)',
                            background: 'var(--app-surface)',
                            color: 'var(--app-text)',
                            direction: 'rtl',
                            fontSize: 12.5,
                            fontFamily: 'Vazirmatn, sans-serif',
                          }}
                        />
                        <Line
                          type="monotone"
                          dataKey="sales"
                          stroke="#2563eb"
                          strokeWidth={2.5}
                          dot={false}
                          activeDot={{ r: 5, fill: '#2563eb', stroke: '#ffffff', strokeWidth: 2 }}
                        />
                        {canSeeCost && (
                          <Line
                            type="monotone"
                            dataKey="profit"
                            stroke="#ec4899"
                            strokeWidth={2.2}
                            dot={false}
                            activeDot={{ r: 5, fill: '#ec4899', stroke: '#ffffff', strokeWidth: 2 }}
                          />
                        )}
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div className="min-w-0">
                  <div className="text-[12px] text-[var(--app-text-muted)]">جمع فروش ۷ روز</div>
                  <div className="kpi-value mt-0.5 truncate text-[17px] font-bold text-[var(--app-text)]">
                    {formatMoney(sevenDaySalesTotalRial, currency)}
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="text-[12px] text-[var(--app-text-muted)]">
                    {canSeeCost ? 'سود ناخالص ۷ روز' : 'فروش ۳۰ روز اخیر'}
                  </div>
                  <div className="kpi-value mt-0.5 truncate text-[17px] font-bold text-[var(--app-text)]">
                    {canSeeCost
                      ? formatMoney(sevenDayProfitTotalRial, currency)
                      : formatMoney(summary.monthSalesRial, currency)}
                  </div>
                </div>
              </div>
            </div>

            {/* Card 2: Stock by category ring with progress bars below */}
            <div className="flex h-full flex-col justify-between gap-4 rounded-[16px] bg-[var(--app-surface)] p-5 shadow-[var(--app-card-shadow)]">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[16px] font-semibold text-[var(--app-text)]">
                  موجودی دسته‌بندی‌ها
                </h2>
                <Link
                  to="/categories"
                  className="inline-flex items-center rounded-full bg-[var(--app-canvas)] px-3 py-1 text-[12px] font-medium text-[var(--app-text-muted)] transition-colors hover:bg-[var(--app-pill-hover)] hover:text-[var(--app-text)]"
                >
                  {formatNumber(categoryStock.length)} دسته
                </Link>
              </div>

              <div className="relative mx-auto flex h-[185px] w-full max-w-[230px] items-center justify-center">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={pieData}
                      dataKey="qty"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={62}
                      outerRadius={78}
                      paddingAngle={categoryStock.length > 1 ? 4 : 0}
                      cornerRadius={8}
                      stroke="none"
                    >
                      {pieData.map((entry, idx) => (
                        <Cell key={`cell-${idx}`} fill={entry.color} />
                      ))}
                    </Pie>
                    {categoryStock.length > 0 && (
                      <Tooltip
                        formatter={(val) => [`${formatNumber(Number(val ?? 0))} عدد`, 'موجودی']}
                        contentStyle={{
                          borderRadius: 12,
                          border: 'none',
                          boxShadow: '0 8px 24px rgba(15, 23, 42, 0.12)',
                          background: 'var(--app-surface)',
                          color: 'var(--app-text)',
                          direction: 'rtl',
                          fontSize: 12.5,
                          fontFamily: 'Vazirmatn, sans-serif',
                        }}
                      />
                    )}
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="kpi-value text-[30px] font-semibold leading-none text-[var(--app-text)]">
                    {formatNumber(totalCategoryUnits || summary.totalUnitsInStock)}
                  </span>
                  <span className="mt-1 text-[12px] text-[var(--app-text-muted)]">عدد موجودی</span>
                </div>
              </div>

              <div className="space-y-3 pt-1">
                {categoryStock.length === 0 ? (
                  <p className="py-4 text-center text-[13px] text-[var(--app-text-muted)]">
                    هنوز موجودی ثبت‌شده‌ای در دسته‌بندی‌ها وجود ندارد.
                  </p>
                ) : (
                  categoryStock.slice(0, 4).map((cat) => {
                    const pct = totalCategoryUnits > 0 ? Math.round((cat.qty / totalCategoryUnits) * 100) : 0;
                    return (
                      <div key={cat.name} className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[12.5px]">
                          <span className="truncate font-medium text-[var(--app-text)]">{cat.name}</span>
                          <span className="kpi-value shrink-0 text-[var(--app-text-muted)]">
                            {formatNumber(cat.qty)} / {formatNumber(totalCategoryUnits)}
                          </span>
                        </div>
                        <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--app-canvas)]">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{ width: `${Math.max(4, pct)}%`, backgroundColor: cat.color }}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Card 3: Due checks and installments list */}
            <div className="flex h-full flex-col justify-between gap-4 rounded-[16px] bg-[var(--app-surface)] p-5 shadow-[var(--app-card-shadow)]">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[16px] font-semibold text-[var(--app-text)]">
                  چک‌ها و اقساط سررسید
                </h2>
                <Link
                  to={showChecks || showInstallments ? '/reminders' : '/treasury'}
                  className="inline-flex items-center rounded-full bg-[var(--app-canvas)] px-3 py-1 text-[12px] font-medium text-[var(--app-text-muted)] transition-colors hover:bg-[var(--app-pill-hover)] hover:text-[var(--app-text)]"
                >
                  مشاهده همه
                </Link>
              </div>

              {dueItems.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-2.5 py-10 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--app-success-bg)] text-[var(--app-success)]">
                    {showChecks ? <WalletCards className="h-5 w-5" /> : <CalendarClock className="h-5 w-5" />}
                  </div>
                  <div className="text-[14px] font-semibold text-[var(--app-text)]">همه مرتب هستند</div>
                  <p className="max-w-[230px] text-[12.5px] text-[var(--app-text-muted)]">
                    چک یا قسط سررسیدشده و نزدیک سررسید برای امروز ثبت نشده است.
                  </p>
                </div>
              ) : (
                <div className="flex-1 divide-y divide-[var(--app-divider)]">
                  {dueItems.slice(0, 6).map((item) => (
                    <Link
                      key={item.key}
                      to={item.to}
                      className="flex items-center justify-between gap-3 py-3 text-[13.5px] rounded-xl px-2 -mx-2 transition-colors hover:bg-[var(--app-table-hover)]"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[var(--app-text)]">
                          {item.title}
                        </div>
                        <div className="mt-0.5 truncate text-[12px] text-[var(--app-text-muted)]">
                          {item.meta}
                        </div>
                      </div>
                      <Badge tone={item.tone}>{item.badge}</Badge>
                    </Link>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 border-t border-[var(--app-divider)] pt-3 text-[12.5px] text-[var(--app-text-muted)]">
                <span>
                  {formatNumber(summary.dueOverdueCount)} معوق · {formatNumber(summary.dueSoonCount)} نزدیک
                </span>
                <div className="flex items-center gap-1.5">
                  {showChecks && (
                    <Link
                      to="/checks"
                      className="rounded-full bg-[var(--app-canvas)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--app-text)] hover:bg-[var(--app-pill-hover)]"
                    >
                      چک‌ها
                    </Link>
                  )}
                  {showInstallments && (
                    <Link
                      to="/installments"
                      className="rounded-full bg-[var(--app-canvas)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--app-text)] hover:bg-[var(--app-pill-hover)]"
                    >
                      اقساط
                    </Link>
                  )}
                </div>
              </div>
            </div>
          </section>
        </div>
      ) : null}
    </AppLayout>
  );
}

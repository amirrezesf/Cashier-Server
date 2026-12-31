import { useCallback, useEffect, useState } from 'react';
import { Button, Modal, SearchField } from 'glisse';
import { GlassSelect } from '../components/ui/GlassSelect.tsx';
import { Eye } from 'lucide-react';
import { AppLayout } from '../components/layout/AppLayout.tsx';
import { DataTable, type ColumnDef } from '../components/ui/DataTable.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { apiRequest, buildQueryString } from '../lib/api.ts';
import { formatJalali } from '../../../shared/jalali.ts';
import type { AuditLogEntry, PaginatedResult } from '../../../shared/types.ts';

const ACTION_LABELS: Record<string, string> = {
  create: 'ایجاد',
  update: 'ویرایش',
  delete: 'حذف',
  login: 'ورود',
  logout: 'خروج',
  approve: 'تأیید',
  cancel: 'لغو',
  import: 'ورود اکسل',
  restore: 'بازیابی پشتیبان',
  bulk_price_update: 'تغییر گروهی قیمت',
  bulk_price_undo: 'بازگردانی تغییر قیمت',
};

const ENTITY_LABELS: Record<string, string> = {
  product: 'کالا',
  product_barcode: 'بارکد کالا',
  product_image: 'تصویر کالا',
  bulk_price_batch: 'دسته تغییر قیمت',
  category: 'دسته‌بندی',
  warehouse: 'انبار',
  stock_movement: 'گردش انبار',
  serial: 'شماره سریال',
  stock_count: 'انبارگردانی',
  stock_count_item: 'قلم انبارگردانی',
  user: 'کاربر',
  settings: 'تنظیمات',
  session: 'نشست کاربری',
  backup: 'پشتیبان',
};

export function AuditLogPage() {
  const [items, setItems] = useState<AuditLogEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [entityType, setEntityType] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<AuditLogEntry | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = buildQueryString({ page, pageSize: 25, search, entityType });
      const res = await apiRequest<PaginatedResult<AuditLogEntry>>(`/api/audit${qs}`);
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'دریافت گزارش تغییرات ناموفق بود.');
    } finally {
      setLoading(false);
    }
  }, [page, search, entityType]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 150);
    return () => clearTimeout(t);
  }, [load]);

  const formatJson = (raw: string | null) => {
    if (!raw) return '—';
    try {
      return JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
      return raw;
    }
  };

  const columns: ColumnDef<AuditLogEntry>[] = [
    {
      key: 'createdAt',
      header: 'زمان',
      render: (e) => <span className="tabular-nums text-xs">{formatJalali(e.createdAt, true)}</span>,
    },
    {
      key: 'user',
      header: 'کاربر',
      render: (e) => (
        <div>
          <div className="font-medium text-xs">{e.fullName || 'سیستم'}</div>
          <div className="text-[12px] text-[var(--lg-muted)]" dir="ltr">{e.username || '—'}</div>
        </div>
      ),
    },
    {
      key: 'action',
      header: 'عملیات',
      align: 'center',
      render: (e) => (
        <Badge tone={e.action === 'delete' ? 'danger' : e.action === 'create' ? 'success' : 'accent'}>
          {ACTION_LABELS[e.action] || e.action}
        </Badge>
      ),
    },
    {
      key: 'entityType',
      header: 'بخش',
      render: (e) => (
        <span className="text-xs">
          {ENTITY_LABELS[e.entityType] || e.entityType}
          {e.entityId ? <span className="mr-1 text-[var(--lg-muted)]" dir="ltr">#{e.entityId}</span> : null}
        </span>
      ),
    },
    {
      key: 'details',
      header: 'جزئیات',
      align: 'center',
      width: '80px',
      render: (e) => (
        <Button
          variant="glass"
          size="sm"
          icon={<Eye className="h-3.5 w-3.5" />}
          aria-label="مشاهده قبل و بعد"
          onClick={() => setSelected(e)}
        />
      ),
    },
  ];

  return (
    <AppLayout
      title="گزارش تغییرات (Audit Log)"
      subtitle="ثبت کامل تمام ایجادها، ویرایش‌ها و حذف‌ها با وضعیت قبل و بعد"
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-[220px] max-w-md">
            <SearchField
              value={search}
              onValueChange={(v) => {
                setSearch(v);
                setPage(1);
              }}
              placeholder="جستجوی کاربر، بخش یا شناسه..."
            />
          </div>
          <div className="w-48">
            <GlassSelect
              value={entityType}
              onValueChange={(v) => {
                setEntityType(v);
                setPage(1);
              }}
              items={[
                { value: '', label: 'همه بخش‌ها' },
                ...Object.entries(ENTITY_LABELS).map(([k, l]) => ({ value: k, label: l })),
              ]}
            />
          </div>
        </div>

        <DataTable
          columns={columns}
          rows={items}
          rowKey={(r) => r.id}
          loading={loading}
          error={error}
          onRetry={load}
          page={page}
          pageSize={25}
          total={total}
          totalPages={totalPages}
          onPageChange={setPage}
          onRowClick={(e) => setSelected(e)}
          emptyTitle="گزارشی یافت نشد"
          emptyDescription="رویدادهای ثبت‌شده توسط کاربران در این لیست نمایش داده می‌شوند."
        />
      </div>

      <Modal
        open={Boolean(selected)}
        onOpenChange={(o) => {
          if (!o) setSelected(null);
        }}
        title="جزئیات تغییر (قبل و بعد)"
        footer={
          <Button variant="glass" onClick={() => setSelected(null)}>
            بستن
          </Button>
        }
      >
        {selected && (
          <div className="w-full max-w-2xl space-y-4">
            <div className="text-xs text-[var(--lg-muted)]">
              کاربر: <strong className="text-[var(--lg-foreground)]">{selected.fullName || selected.username}</strong> ·{' '}
              زمان: <strong className="text-[var(--lg-foreground)] tabular-nums">{formatJalali(selected.createdAt, true)}</strong>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <div className="text-xs font-semibold text-[var(--lg-muted)]">مقدار قبلی (Before)</div>
                <pre
                  dir="ltr"
                  className="max-h-72 overflow-auto rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-3 text-[12px]"
                >
                  {formatJson(selected.beforeJson)}
                </pre>
              </div>
              <div className="space-y-1">
                <div className="text-xs font-semibold text-[var(--lg-muted)]">مقدار جدید (After)</div>
                <pre
                  dir="ltr"
                  className="max-h-72 overflow-auto rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-3 text-[12px]"
                >
                  {formatJson(selected.afterJson)}
                </pre>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </AppLayout>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { Button, Dialog, Menu, SearchField, Sheet } from 'glisse';
import {
  ArrowLeftRight,
  CheckCircle2,
  Edit,
  Plus,
  Printer,
  RotateCcw,
  Trash2,
  Undo2,
} from 'lucide-react';
import { toast } from 'sonner';
import { AppLayout } from '../components/layout/AppLayout.tsx';
import { DataTable, type ColumnDef } from '../components/ui/DataTable.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { GlassSelect } from '../components/ui/GlassSelect.tsx';
import { Textarea } from '../components/ui/Textarea.tsx';
import { InvoiceFormModal } from './InvoiceFormModal.tsx';
import { InvoicePrintModal } from './InvoicePrintView.tsx';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { formatMoney } from '../../../shared/normalize.ts';
import { formatJalali } from '../../../shared/jalali.ts';
import {
  INVOICE_STATUS_LABELS,
  INVOICE_TYPE_LABELS,
  type Invoice,
  type InvoiceType,
} from '../../../shared/types.ts';

export function InvoicesPage() {
  const { settings, user, hasFeature } = useAuth();
  const proformaOn = hasFeature('proforma');
  const consignmentOn = hasFeature('consignment');
  const currency = settings.displayCurrency;
  const canCreate = user && ['admin', 'cashier', 'accountant'].includes(user.role);
  const canReverse = user && ['admin', 'accountant'].includes(user.role);

  const [items, setItems] = useState<Invoice[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Invoice | null>(null);
  const [initialType, setInitialType] = useState<InvoiceType>('sale');
  const [returnSource, setReturnSource] = useState<Invoice | null>(null);

  const [printId, setPrintId] = useState<number | null>(null);
  const [detailInvoice, setDetailInvoice] = useState<Invoice | null>(null);
  const [reverseTarget, setReverseTarget] = useState<Invoice | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reversing, setReversing] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Invoice | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ page: String(page), pageSize: '20' });
      if (search.trim()) qs.set('search', search.trim());
      if (typeFilter) qs.set('type', typeFilter);
      if (statusFilter) qs.set('status', statusFilter);
      const res = await apiRequest<{
        items: Invoice[];
        total: number;
        totalPages: number;
      }>(`/api/invoices?${qs.toString()}`);
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در دریافت فاکتورها.');
    } finally {
      setLoading(false);
    }
  }, [page, search, typeFilter, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const openEdit = async (inv: Invoice) => {
    try {
      const full = await apiRequest<Invoice>(`/api/invoices/${inv.id}`);
      setEditing(full);
      setReturnSource(null);
      setFormOpen(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت جزئیات فاکتور ناموفق بود.');
    }
  };

  const openReturn = async (inv: Invoice) => {
    try {
      const full = await apiRequest<Invoice>(`/api/invoices/${inv.id}`);
      setEditing(null);
      setReturnSource(full);
      setFormOpen(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت فاکتور مرجع ناموفق بود.');
    }
  };

  const handleFinalizeQuick = async (inv: Invoice) => {
    try {
      await apiRequest(`/api/invoices/${inv.id}/finalize`, { method: 'POST', body: JSON.stringify({}) });
      toast.success(`فاکتور ${inv.invoiceNumber} نهایی شد.`);
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'نهایی‌سازی فاکتور ناموفق بود.');
    }
  };

  const handleConvertProforma = async (inv: Invoice) => {
    try {
      const sale = await apiRequest<Invoice>(`/api/invoices/${inv.id}/convert-to-sale`, {
        method: 'POST',
      });
      toast.success(`پیش‌فاکتور به فاکتور فروش ${sale.invoiceNumber} تبدیل شد.`);
      void load();
      void openEdit(sale);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'تبدیل پیش‌فاکتور ناموفق بود.');
    }
  };

  const confirmReverse = async () => {
    if (!reverseTarget) return;
    setReversing(true);
    try {
      const rev = await apiRequest<Invoice>(`/api/invoices/${reverseTarget.id}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reason: reverseReason }),
      });
      toast.success(`سند معکوس ${rev.invoiceNumber} ثبت و موجودی انبار اصلاح شد.`);
      setReverseTarget(null);
      setReverseReason('');
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'برگشت زدن فاکتور ناموفق بود.');
    } finally {
      setReversing(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/api/invoices/${deleteTarget.id}`, { method: 'DELETE' });
      toast.success('پیش‌نویس حذف شد.');
      setDeleteTarget(null);
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'حذف پیش‌نویس ناموفق بود.');
    }
  };

  const statusTone = (inv: Invoice) => {
    if (inv.isReversal) return 'warning' as const;
    if (inv.status === 'finalized') return 'success' as const;
    if (inv.status === 'reversed') return 'danger' as const;
    return 'neutral' as const;
  };

  // At most 5 columns by default; full details open in the side Sheet on row click.
  const columns: ColumnDef<Invoice>[] = [
    {
      key: 'invoiceNumber',
      header: 'شماره فاکتور',
      sortable: true,
      render: (inv) => (
        <div>
          <div className="font-semibold text-[var(--lg-foreground)]">{inv.invoiceNumber}</div>
          <div className="text-[12px] text-[var(--lg-muted)]">
            {inv.isReversal ? `برگشت ${INVOICE_TYPE_LABELS[inv.type]}` : INVOICE_TYPE_LABELS[inv.type]}
          </div>
        </div>
      ),
    },
    {
      key: 'partyName',
      header: 'مشتری / فروشنده',
      render: (inv) => <span className="font-medium">{inv.partyName || 'مشتری حضوری'}</span>,
    },
    {
      key: 'invoiceDate',
      header: 'تاریخ',
      sortable: true,
      render: (inv) => <span className="tabular-nums text-[var(--lg-muted)]">{formatJalali(inv.invoiceDate)}</span>,
    },
    {
      key: 'totalRial',
      header: 'مبلغ کل',
      sortable: true,
      align: 'left',
      render: (inv) => (
        <div className="space-y-1 text-left">
          <div className="font-bold tabular-nums">{formatMoney(inv.totalRial, currency)}</div>
          <div className="flex justify-end gap-1.5">
            {inv.onAccountRial > 0 ? (
              <Badge tone="warning">مانده: {formatMoney(inv.onAccountRial, currency)}</Badge>
            ) : (
              <Badge tone={statusTone(inv)}>{inv.status === 'finalized' ? 'پرداخت‌شده' : INVOICE_STATUS_LABELS[inv.status]}</Badge>
            )}
          </div>
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'عملیات',
      align: 'center',
      width: '72px',
      render: (inv) => (
        <div className="flex justify-center" onClick={(e) => e.stopPropagation()}>
          <Menu
            aria-label="عملیات فاکتور"
            align="end"
            items={[
              {
                label: 'مشاهده و چاپ',
                icon: <Printer className="h-4 w-4" />,
                onSelect: () => setPrintId(inv.id),
              },
              ...(inv.status === 'draft' && canCreate
                ? [
                    {
                      label: 'ویرایش پیش‌نویس',
                      icon: <Edit className="h-4 w-4" />,
                      onSelect: () => void openEdit(inv),
                    },
                    {
                      label: 'نهایی‌سازی فاکتور',
                      icon: <CheckCircle2 className="h-4 w-4" />,
                      onSelect: () => void handleFinalizeQuick(inv),
                    },
                  ]
                : []),
              ...(proformaOn && inv.type === 'proforma' && canCreate && !inv.isReversal
                ? [
                    {
                      label: 'تبدیل به فاکتور فروش',
                      icon: <ArrowLeftRight className="h-4 w-4" />,
                      onSelect: () => void handleConvertProforma(inv),
                    },
                  ]
                : []),
              ...(inv.status === 'finalized' &&
              !inv.isReversal &&
              (inv.type === 'sale' || inv.type === 'purchase') &&
              canCreate
                ? [
                    {
                      label: inv.type === 'sale' ? 'ثبت برگشت از فروش' : 'ثبت برگشت از خرید',
                      icon: <Undo2 className="h-4 w-4" />,
                      onSelect: () => void openReturn(inv),
                    },
                  ]
                : []),
              ...(inv.status === 'finalized' && !inv.isReversal && canReverse
                ? [
                    'separator' as const,
                    {
                      label: 'برگشت کامل (سند معکوس)',
                      icon: <RotateCcw className="h-4 w-4" />,
                      destructive: true,
                      onSelect: () => {
                        setReverseReason('');
                        setReverseTarget(inv);
                      },
                    },
                  ]
                : []),
              ...(inv.status === 'draft' && canCreate
                ? [
                    'separator' as const,
                    {
                      label: 'حذف پیش‌نویس',
                      icon: <Trash2 className="h-4 w-4" />,
                      destructive: true,
                      onSelect: () => setDeleteTarget(inv),
                    },
                  ]
                : []),
            ]}
          />
        </div>
      ),
    },
  ];

  return (
    <AppLayout
      title="فاکتورها"
      subtitle="فروش، خرید، پیش‌فاکتور و برگشت کالا — برای دیدن جزئیات روی هر ردیف بزنید"
      toolbarActions={
        canCreate ? (
          <div className="flex items-center gap-2">
            {canReverse && (
              <Menu
                aria-label="سایر فاکتورها"
                align="end"
                items={[
                  {
                    label: 'ثبت فاکتور خرید',
                    icon: <Plus className="h-4 w-4" />,
                    onSelect: () => {
                      setEditing(null);
                      setReturnSource(null);
                      setInitialType('purchase');
                      setFormOpen(true);
                    },
                  },
                ]}
              />
            )}
            <Button
              variant="filled"
              size="sm"
              icon={<Plus className="h-4 w-4" />}
              onClick={() => {
                setEditing(null);
                setReturnSource(null);
                setInitialType('sale');
                setFormOpen(true);
              }}
            >
              فاکتور جدید
            </Button>
          </div>
        ) : undefined
      }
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
              placeholder="جستجوی شماره فاکتور، مشتری یا یادداشت..."
            />
          </div>
          <div className="w-44">
            <GlassSelect
              value={typeFilter}
              onValueChange={(v) => {
                setTypeFilter(v);
                setPage(1);
              }}
              items={[
                { value: '', label: 'همه نوع‌ها' },
                ...(Object.entries(INVOICE_TYPE_LABELS) as Array<[InvoiceType, string]>)
                  .filter(([k]) => (k === 'proforma' ? proformaOn : k === 'consignment' ? consignmentOn : true))
                  .map(([k, l]) => ({ value: k, label: l })),
              ]}
            />
          </div>
          <div className="w-44">
            <GlassSelect
              value={statusFilter}
              onValueChange={(v) => {
                setStatusFilter(v);
                setPage(1);
              }}
              items={[
                { value: '', label: 'همه وضعیت‌ها' },
                { value: 'draft', label: 'پیش‌نویس' },
                { value: 'finalized', label: 'نهایی‌شده' },
                { value: 'reversed', label: 'برگشت‌خورده' },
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
          pageSize={20}
          total={total}
          totalPages={totalPages}
          onPageChange={setPage}
          onRowClick={(inv) => setDetailInvoice(inv)}
          emptyTitle="فاکتوری ثبت نشده است"
          emptyDescription="از دکمه فاکتور جدید یا صفحه فروش (صندوق) اولین فاکتور خود را صادر کنید."
        />
      </div>

      {/* Invoice detail side Sheet opened on row click */}
      <Sheet
        open={Boolean(detailInvoice)}
        onOpenChange={(o) => {
          if (!o) setDetailInvoice(null);
        }}
        title={detailInvoice ? `فاکتور ${detailInvoice.invoiceNumber}` : 'جزئیات فاکتور'}
        closeButton
      >
        {detailInvoice && (
          <div className="p-4 sm:p-6 space-y-5 text-[14px]">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={detailInvoice.isReversal ? 'warning' : 'accent'}>
                {detailInvoice.isReversal
                  ? `برگشت ${INVOICE_TYPE_LABELS[detailInvoice.type]}`
                  : INVOICE_TYPE_LABELS[detailInvoice.type]}
              </Badge>
              <Badge tone={statusTone(detailInvoice)}>
                {INVOICE_STATUS_LABELS[detailInvoice.status]}
              </Badge>
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-4">
              <div>
                <div className="text-[12px] text-[var(--lg-muted)]">مشتری / فروشنده</div>
                <div className="mt-0.5 font-semibold">{detailInvoice.partyName || 'مشتری حضوری'}</div>
              </div>
              <div>
                <div className="text-[12px] text-[var(--lg-muted)]">تاریخ</div>
                <div className="mt-0.5 font-medium">{formatJalali(detailInvoice.invoiceDate)}</div>
              </div>
              <div>
                <div className="text-[12px] text-[var(--lg-muted)]">مبلغ کل</div>
                <div className="mt-0.5 font-bold">{formatMoney(detailInvoice.totalRial, currency)}</div>
              </div>
              <div>
                <div className="text-[12px] text-[var(--lg-muted)]">مانده حساب</div>
                <div className="mt-0.5 font-bold">
                  {detailInvoice.onAccountRial > 0
                    ? formatMoney(detailInvoice.onAccountRial, currency)
                    : 'پرداخت‌شده'}
                </div>
              </div>
              {detailInvoice.referenceInvoiceNumber && (
                <div className="col-span-2">
                  <div className="text-[12px] text-[var(--lg-muted)]">فاکتور مرجع</div>
                  <div className="mt-0.5 font-medium">{detailInvoice.referenceInvoiceNumber}</div>
                </div>
              )}
              {detailInvoice.note && (
                <div className="col-span-2">
                  <div className="text-[12px] text-[var(--lg-muted)]">یادداشت</div>
                  <div className="mt-0.5 text-[13px]">{detailInvoice.note}</div>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <Button
                variant="filled"
                icon={<Printer className="h-4 w-4" />}
                onClick={() => {
                  const id = detailInvoice.id;
                  setDetailInvoice(null);
                  setPrintId(id);
                }}
              >
                مشاهده و چاپ فاکتور
              </Button>
              {detailInvoice.status === 'draft' && canCreate && (
                <>
                  <Button
                    variant="glass"
                    icon={<Edit className="h-4 w-4" />}
                    onClick={() => {
                      const inv = detailInvoice;
                      setDetailInvoice(null);
                      void openEdit(inv);
                    }}
                  >
                    ویرایش پیش‌نویس
                  </Button>
                  <Button
                    variant="glass"
                    icon={<CheckCircle2 className="h-4 w-4" />}
                    onClick={() => {
                      const inv = detailInvoice;
                      setDetailInvoice(null);
                      void handleFinalizeQuick(inv);
                    }}
                  >
                    نهایی کردن فاکتور
                  </Button>
                </>
              )}
              {detailInvoice.type === 'proforma' && canCreate && !detailInvoice.isReversal && (
                <Button
                  variant="glass"
                  icon={<ArrowLeftRight className="h-4 w-4" />}
                  onClick={() => {
                    const inv = detailInvoice;
                    setDetailInvoice(null);
                    void handleConvertProforma(inv);
                  }}
                >
                  تبدیل به فاکتور فروش
                </Button>
              )}
              {detailInvoice.status === 'finalized' &&
                !detailInvoice.isReversal &&
                (detailInvoice.type === 'sale' || detailInvoice.type === 'purchase') &&
                canCreate && (
                  <Button
                    variant="glass"
                    icon={<Undo2 className="h-4 w-4" />}
                    onClick={() => {
                      const inv = detailInvoice;
                      setDetailInvoice(null);
                      void openReturn(inv);
                    }}
                  >
                    {detailInvoice.type === 'sale' ? 'ثبت برگشت از فروش' : 'ثبت برگشت از خرید'}
                  </Button>
                )}
              {detailInvoice.status === 'finalized' && !detailInvoice.isReversal && canReverse && (
                <Button
                  variant="glass"
                  destructive
                  icon={<RotateCcw className="h-4 w-4" />}
                  onClick={() => {
                    const inv = detailInvoice;
                    setDetailInvoice(null);
                    setReverseReason('');
                    setReverseTarget(inv);
                  }}
                >
                  برگشت کامل فاکتور
                </Button>
              )}
            </div>
          </div>
        )}
      </Sheet>

      <InvoiceFormModal
        open={formOpen}
        onOpenChange={setFormOpen}
        editingInvoice={editing}
        initialType={initialType}
        referenceInvoice={returnSource}
        onSaved={(inv, finalized) => {
          void load();
          if (finalized) setPrintId(inv.id);
        }}
      />

      <InvoicePrintModal invoiceId={printId} onClose={() => setPrintId(null)} />

      <Dialog
        open={Boolean(reverseTarget)}
        onOpenChange={(o) => {
          if (!o) setReverseTarget(null);
        }}
        title="ثبت سند معکوس (برگشت کامل)"
        description={`فاکتور ${reverseTarget?.invoiceNumber || ''} ویرایش یا حذف نمی‌شود؛ یک سند معکوس ثبت شده و موجودی انبار به صورت خودکار اصلاح می‌شود.`}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setReverseTarget(null)}>
              انصراف
            </Button>
            <Button variant="filled" destructive loading={reversing} onClick={confirmReverse}>
              ثبت سند معکوس
            </Button>
          </div>
        }
      >
        <div className="mt-2">
          <Textarea
            label="دلیل برگشت / معکوس کردن"
            rows={2}
            value={reverseReason}
            onChange={(e) => setReverseReason(e.target.value)}
            placeholder="مثلاً انصراف مشتری یا اصلاح فاکتور..."
          />
        </div>
      </Dialog>

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(o) => {
          if (!o) setDeleteTarget(null);
        }}
        title="حذف پیش‌نویس"
        description={`آیا از حذف پیش‌نویس «${deleteTarget?.invoiceNumber || ''}» مطمئن هستید؟`}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setDeleteTarget(null)}>
              انصراف
            </Button>
            <Button variant="filled" destructive onClick={confirmDelete}>
              حذف پیش‌نویس
            </Button>
          </div>
        }
      />
    </AppLayout>
  );
}

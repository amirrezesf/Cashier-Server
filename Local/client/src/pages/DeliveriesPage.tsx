import { useCallback, useEffect, useState } from 'react';
import { Button, Input, Modal, SearchField, Sheet, Switch } from 'glisse';
import { Edit, Printer } from 'lucide-react';
import { toast } from 'sonner';
import { AppLayout } from '../components/layout/AppLayout.tsx';
import { CollapsibleDetails } from '../components/ui/CollapsibleDetails.tsx';
import { DataTable, type ColumnDef } from '../components/ui/DataTable.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { GlassSelect } from '../components/ui/GlassSelect.tsx';
import { PartySearchSelect } from '../components/ui/EntitySearchSelect.tsx';
import { JalaliDatePicker } from '../components/ui/JalaliDatePicker.tsx';
import { Textarea } from '../components/ui/Textarea.tsx';
import { InvoicePrintModal } from './InvoicePrintView.tsx';
import { apiRequest } from '../lib/api.ts';
import { formatJalali, todayIsoDate } from '../../../shared/jalali.ts';
import { toPersianDigits } from '../../../shared/normalize.ts';
import {
  DELIVERY_STATUS_LABELS,
  type Delivery,
  type DeliveryStatus,
} from '../../../shared/types.ts';

export function DeliveriesPage() {
  const [items, setItems] = useState<Delivery[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [detailDelivery, setDetailDelivery] = useState<Delivery | null>(null);
  const [editing, setEditing] = useState<Delivery | null>(null);
  const [technicianId, setTechnicianId] = useState('');
  const [technicianName, setTechnicianName] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [scheduledDate, setScheduledDate] = useState(todayIsoDate());
  const [status, setStatus] = useState<DeliveryStatus>('pending');
  const [needsInstallation, setNeedsInstallation] = useState(false);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [printInvoiceId, setPrintInvoiceId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ page: String(page), pageSize: '20' });
      if (search.trim()) qs.set('search', search.trim());
      if (statusFilter) qs.set('status', statusFilter);
      const res = await apiRequest<{
        items: Delivery[];
        total: number;
        totalPages: number;
      }>(`/api/deliveries?${qs.toString()}`);
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در دریافت لیست ارسال و نصب.');
    } finally {
      setLoading(false);
    }
  }, [page, search, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const openEdit = (d: Delivery) => {
    setEditing(d);
    setTechnicianId(d.technicianId ? String(d.technicianId) : '');
    setTechnicianName(d.technicianName);
    setAddress(d.address);
    setPhone(d.phone);
    setScheduledDate(d.scheduledDate || todayIsoDate());
    setStatus(d.status);
    setNeedsInstallation(d.needsInstallation);
    setNote(d.note);
  };

  const handleSave = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      await apiRequest(`/api/deliveries/${editing.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          technicianId: technicianId ? Number(technicianId) : null,
          technicianName,
          address,
          phone,
          scheduledDate,
          status,
          needsInstallation,
          note,
        }),
      });
      toast.success('وضعیت ارسال و نصب به‌روزرسانی شد.');
      setEditing(null);
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'به‌روزرسانی ناموفق بود.');
    } finally {
      setSaving(false);
    }
  };

  const toneForStatus = (st: DeliveryStatus) => {
    if (st === 'installed' || st === 'delivered') return 'success' as const;
    if (st === 'cancelled') return 'danger' as const;
    if (st === 'in_transit' || st === 'scheduled') return 'accent' as const;
    return 'warning' as const;
  };

  const columns: ColumnDef<Delivery>[] = [
    {
      key: 'invoiceNumber',
      header: 'فاکتور',
      render: (d) => <span className="text-[14px] font-semibold">{d.invoiceNumber}</span>,
    },
    {
      key: 'partyName',
      header: 'مشتری',
      render: (d) => <div className="text-[14px] font-semibold">{d.partyName || 'مشتری حضوری'}</div>,
    },
    {
      key: 'scheduledDate',
      header: 'تاریخ',
      render: (d) => (
        <span className="text-[13px] tabular-nums">
          {d.scheduledDate ? formatJalali(d.scheduledDate) : 'تعیین نشده'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'وضعیت',
      render: (d) => <Badge tone={toneForStatus(d.status)}>{DELIVERY_STATUS_LABELS[d.status]}</Badge>,
    },
    {
      key: 'actions',
      header: '',
      align: 'center',
      width: '96px',
      render: (d) => (
        <div className="flex items-center justify-center gap-1" onClick={(e) => e.stopPropagation()}>
          <Button
            variant="glass"
            size="sm"
            aria-label="چاپ حواله تحویل"
            icon={<Printer className="h-3.5 w-3.5" />}
            onClick={() => setPrintInvoiceId(d.invoiceId)}
          />
          <Button
            variant="glass"
            size="sm"
            aria-label="ویرایش وضعیت"
            icon={<Edit className="h-3.5 w-3.5" />}
            onClick={() => openEdit(d)}
          />
        </div>
      ),
    },
  ];

  return (
    <AppLayout
      title="ارسال و نصب"
      subtitle="پیگیری آدرس، زمان تحویل، نصاب و وضعیت نصب کالاها"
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
              placeholder="جستجوی شماره فاکتور، مشتری، نشانی یا نصاب..."
            />
          </div>
          <div className="w-48">
            <GlassSelect
              value={statusFilter}
              onValueChange={(v) => {
                setStatusFilter(v);
                setPage(1);
              }}
              items={[
                { value: '', label: 'همه وضعیت‌ها' },
                ...(Object.entries(DELIVERY_STATUS_LABELS) as Array<[DeliveryStatus, string]>).map(
                  ([k, l]) => ({ value: k, label: l })
                ),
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
          onRowClick={(d) => setDetailDelivery(d)}
          emptyTitle="مورد ارسالی ثبت نشده است"
          emptyDescription="با ثبت هزینه ارسال یا نصب در فاکتور فروش، سفارش تحویل خودکار اینجا قرار می‌گیرد."
        />
      </div>

      {/* Delivery Detail Sheet */}
      <Sheet
        open={Boolean(detailDelivery)}
        onOpenChange={(o) => {
          if (!o) setDetailDelivery(null);
        }}
        title={detailDelivery ? `ارسال فاکتور ${detailDelivery.invoiceNumber}` : 'جزئیات ارسال'}
        closeButton
      >
        {detailDelivery && (
          <div className="p-4 sm:p-6 space-y-5 text-[14px]">
            <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-4 space-y-2.5">
              <div className="flex justify-between gap-2 items-center">
                <span className="text-[var(--lg-muted)]">وضعیت:</span>
                <Badge tone={toneForStatus(detailDelivery.status)}>
                  {DELIVERY_STATUS_LABELS[detailDelivery.status]}
                </Badge>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">مشتری:</span>
                <span className="font-semibold">{detailDelivery.partyName || 'مشتری حضوری'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">تلفن تماس:</span>
                <span dir="ltr">{detailDelivery.phone ? toPersianDigits(detailDelivery.phone) : '—'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">تاریخ تحویل / نصب:</span>
                <span>{detailDelivery.scheduledDate ? formatJalali(detailDelivery.scheduledDate) : 'تعیین نشده'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">نصاب / مأمور:</span>
                <span>{detailDelivery.technicianName || '—'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">نیاز به نصب تخصصی:</span>
                <span>{detailDelivery.needsInstallation ? 'بله' : 'خیر'}</span>
              </div>
              {detailDelivery.address && (
                <div className="border-t border-[var(--lg-separator)] pt-2.5">
                  <div className="text-[12px] text-[var(--lg-muted)] mb-1">نشانی تحویل</div>
                  <div className="text-[13px]">{detailDelivery.address}</div>
                </div>
              )}
              {detailDelivery.note && (
                <div className="border-t border-[var(--lg-separator)] pt-2.5">
                  <div className="text-[12px] text-[var(--lg-muted)] mb-1">یادداشت</div>
                  <div className="text-[13px]">{detailDelivery.note}</div>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <Button
                variant="filled"
                icon={<Edit className="h-4 w-4" />}
                onClick={() => {
                  const target = detailDelivery;
                  setDetailDelivery(null);
                  openEdit(target);
                }}
              >
                ویرایش وضعیت ارسال
              </Button>
              <Button
                variant="glass"
                icon={<Printer className="h-4 w-4" />}
                onClick={() => {
                  const invId = detailDelivery.invoiceId;
                  setDetailDelivery(null);
                  setPrintInvoiceId(invId);
                }}
              >
                چاپ حواله تحویل
              </Button>
            </div>
          </div>
        )}
      </Sheet>

      <Modal
        open={Boolean(editing)}
        onOpenChange={(o) => {
          if (!o) setEditing(null);
        }}
        title={`به‌روزرسانی ارسال فاکتور ${editing?.invoiceNumber || ''}`}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setEditing(null)}>
              انصراف
            </Button>
            <Button variant="filled" loading={saving} onClick={handleSave}>
              ذخیره تغییرات
            </Button>
          </div>
        }
      >
        <div className="w-full max-w-lg space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">وضعیت</div>
              <GlassSelect
                value={status}
                onValueChange={(v) => setStatus(v as DeliveryStatus)}
                items={(Object.entries(DELIVERY_STATUS_LABELS) as Array<[DeliveryStatus, string]>).map(
                  ([k, l]) => ({ value: k, label: l })
                )}
              />
            </div>
            <JalaliDatePicker label="تاریخ تحویل / نصب" value={scheduledDate} onChange={setScheduledDate} />
          </div>

          <Textarea label="نشانی تحویل" rows={2} value={address} onChange={(e) => setAddress(e.target.value)} />

          <CollapsibleDetails>
            <div className="space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <div className="text-[13px] font-medium text-[var(--lg-muted)]">انتخاب نصاب از لیست</div>
                  <PartySearchSelect
                    value={technicianId}
                    partyType="installer"
                    emptyOptionLabel="انتخاب دستی / ندارد"
                    onValueChange={(v, found) => {
                      setTechnicianId(v);
                      if (found) setTechnicianName(found.fullName);
                    }}
                  />
                </div>
                <div className="space-y-1">
                  <div className="text-[13px] font-medium text-[var(--lg-muted)]">نام نصاب / پیک</div>
                  <Input value={technicianName} onValueChange={setTechnicianName} />
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">تلفن تماس</div>
                <Input value={phone} onValueChange={setPhone} dir="ltr" className="text-right tabular-nums" />
              </div>
              <label className="flex items-center justify-between rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] px-3.5 py-2.5 text-[13px]">
                <span>نیاز به نصب تخصصی دارد</span>
                <Switch checked={needsInstallation} onCheckedChange={setNeedsInstallation} />
              </label>
              <Textarea label="یادداشت" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </CollapsibleDetails>
        </div>
      </Modal>

      <InvoicePrintModal
        invoiceId={printInvoiceId}
        initialTemplate="delivery"
        onClose={() => setPrintInvoiceId(null)}
      />
    </AppLayout>
  );
}

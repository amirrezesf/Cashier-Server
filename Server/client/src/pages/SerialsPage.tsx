import { useCallback, useEffect, useState } from 'react';
import { Button, Combobox, Input, Modal, SearchField, Sheet } from 'glisse';
import { GlassSelect } from '../components/ui/GlassSelect.tsx';
import { CollapsibleDetails } from '../components/ui/CollapsibleDetails.tsx';
import { AlertTriangle, Edit, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { AppLayout } from '../components/layout/AppLayout.tsx';
import { DataTable, type ColumnDef } from '../components/ui/DataTable.tsx';
import { Badge, type BadgeTone } from '../components/ui/Badge.tsx';
import { Textarea } from '../components/ui/Textarea.tsx';
import { MissingSerialsModal } from '../components/serials/MissingSerialsModal.tsx';
import { apiRequest, buildQueryString } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { formatJalali } from '../../../shared/jalali.ts';
import { formatNumber, toPersianDigits } from '../../../shared/normalize.ts';
import type { MissingSerialProduct } from '../../../shared/features.ts';
import {
  SERIAL_STATUS_LABELS,
  type PaginatedResult,
  type Product,
  type ProductSerial,
  type SerialStatus,
  type Warehouse,
} from '../../../shared/types.ts';

const STATUS_TONE: Record<SerialStatus, BadgeTone> = {
  in_stock: 'success',
  sold: 'accent',
  returned: 'warning',
  at_service: 'danger',
};

export function SerialsPage() {
  const { user } = useAuth();
  const canCreate = Boolean(user && ['admin', 'warehouse'].includes(user.role));

  const [items, setItems] = useState<ProductSerial[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [missingSerials, setMissingSerials] = useState<MissingSerialProduct[]>([]);
  const [missingOpen, setMissingOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [detailSerial, setDetailSerial] = useState<ProductSerial | null>(null);
  const [editing, setEditing] = useState<ProductSerial | null>(null);
  const [saving, setSaving] = useState(false);

  const [prodQuery, setProdQuery] = useState('');
  const [prodOptions, setProdOptions] = useState<Product[]>([]);
  const [productId, setProductId] = useState<string | null>(null);
  const [warehouseId, setWarehouseId] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [status, setStatus] = useState<SerialStatus>('in_stock');
  const [note, setNote] = useState('');

  const loadWarehouses = useCallback(async () => {
    try {
      const res = await apiRequest<{ items: Warehouse[] }>('/api/warehouses?activeOnly=true');
      setWarehouses(res.items);
    } catch {
      // ignore
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = buildQueryString({
        page,
        pageSize: 25,
        search,
        status: statusFilter,
      });
      const res = await apiRequest<PaginatedResult<ProductSerial>>(`/api/serials${qs}`);
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'دریافت شماره سریال‌ها ناموفق بود.');
    } finally {
      setLoading(false);
    }
  }, [page, search, statusFilter]);

  useEffect(() => {
    void loadWarehouses();
  }, [loadWarehouses]);

  useEffect(() => {
    if (!canCreate) return;
    let active = true;
    apiRequest<{ items: MissingSerialProduct[] }>('/api/serials/missing')
      .then((res) => {
        if (active) setMissingSerials(res.items || []);
      })
      .catch(() => {
        // ignore
      });
    return () => {
      active = false;
    };
  }, [canCreate]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 150);
    return () => clearTimeout(t);
  }, [load]);

  useEffect(() => {
    if (!createOpen) return;
    let active = true;
    const t = setTimeout(async () => {
      try {
        const res = await apiRequest<PaginatedResult<Product>>(
          `/api/products${buildQueryString({ search: prodQuery, pageSize: 20 })}`
        );
        if (active) setProdOptions(res.items);
      } catch {
        // ignore
      }
    }, 150);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [createOpen, prodQuery]);

  const handleCreate = async () => {
    if (!productId || !serialNumber.trim()) {
      toast.warning('کالا و شماره سریال را وارد کنید.');
      return;
    }
    setSaving(true);
    try {
      await apiRequest('/api/serials', {
        method: 'POST',
        body: JSON.stringify({
          productId: Number(productId),
          warehouseId: warehouseId ? Number(warehouseId) : null,
          serialNumber: serialNumber.trim(),
          status,
          note: note.trim(),
        }),
      });
      toast.success('شماره سریال ثبت شد.');
      setCreateOpen(false);
      setSerialNumber('');
      setNote('');
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ثبت سریال ناموفق بود.');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdate = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      await apiRequest(`/api/serials/${editing.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          warehouseId: warehouseId ? Number(warehouseId) : null,
          status,
          note: note.trim(),
        }),
      });
      toast.success('وضعیت سریال به‌روزرسانی شد.');
      setEditing(null);
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ویرایش سریال ناموفق بود.');
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (s: ProductSerial) => {
    setEditing(s);
    setWarehouseId(s.warehouseId ? String(s.warehouseId) : '');
    setStatus(s.status);
    setNote(s.note);
  };

  const columns: ColumnDef<ProductSerial>[] = [
    {
      key: 'serialNumber',
      header: 'شماره سریال',
      render: (s) => <span className="font-semibold text-[13px] tabular-nums" dir="ltr">{s.serialNumber}</span>,
    },
    {
      key: 'productName',
      header: 'کالا',
      render: (s) => <div className="font-medium text-[14px]">{s.productName}</div>,
    },
    {
      key: 'warehouseName',
      header: 'انبار',
      render: (s) => <span className="text-[13px]">{s.warehouseName || '—'}</span>,
    },
    {
      key: 'status',
      header: 'وضعیت',
      align: 'center',
      render: (s) => <Badge tone={STATUS_TONE[s.status]}>{SERIAL_STATUS_LABELS[s.status]}</Badge>,
    },
    {
      key: 'actions',
      header: '',
      align: 'center',
      width: '64px',
      render: (s) => (
        <div onClick={(e) => e.stopPropagation()}>
          <Button
            variant="glass"
            size="sm"
            aria-label="ویرایش وضعیت سریال"
            icon={<Edit className="h-3.5 w-3.5" />}
            onClick={() => openEdit(s)}
          />
        </div>
      ),
    },
  ];

  return (
    <AppLayout
      title="شماره سریال‌ها و گارانتی"
      subtitle="رهگیری تک‌تک دستگاه‌های سریال‌دار"
      toolbarActions={
        canCreate ? (
          <Button variant="filled" size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setCreateOpen(true)}>
            ثبت سریال جدید
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-6">
        {canCreate && missingSerials.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4">
            <div className="flex items-start gap-2.5 text-[14px] text-amber-900 dark:text-amber-200">
              <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
              <span>
                {formatNumber(missingSerials.reduce((s, m) => s + m.missingQty, 0))} عدد کالا در انبار هنوز شماره سریال ثبت‌شده ندارند.
              </span>
            </div>
            <Button variant="glass" size="sm" onClick={() => setMissingOpen(true)}>
              ثبت سریال موجودی انبار
            </Button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-[220px] max-w-md">
            <SearchField
              value={search}
              onValueChange={(v) => {
                setSearch(v);
                setPage(1);
              }}
              placeholder="جستجوی شماره سریال، نام کالا یا SKU..."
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
                ...(Object.entries(SERIAL_STATUS_LABELS) as Array<[SerialStatus, string]>).map(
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
          pageSize={25}
          total={total}
          totalPages={totalPages}
          onPageChange={setPage}
          onRowClick={(s) => setDetailSerial(s)}
          emptyTitle="شماره سریالی ثبت نشده است"
          emptyDescription="برای کالاهای سریال‌دار می‌توانید شماره سریال هر دستگاه را ثبت و پیگیری کنید."
        />
      </div>

      {/* Serial Detail Sheet */}
      <Sheet
        open={Boolean(detailSerial)}
        onOpenChange={(o) => {
          if (!o) setDetailSerial(null);
        }}
        title={detailSerial ? `سریال ${detailSerial.serialNumber}` : 'جزئیات سریال'}
        closeButton
      >
        {detailSerial && (
          <div className="p-4 sm:p-6 space-y-5 text-[14px]">
            <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-4 space-y-2.5">
              <div className="flex justify-between gap-2 items-center">
                <span className="text-[var(--lg-muted)]">وضعیت:</span>
                <Badge tone={STATUS_TONE[detailSerial.status]}>
                  {SERIAL_STATUS_LABELS[detailSerial.status]}
                </Badge>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">کالا:</span>
                <span className="font-semibold">{detailSerial.productName}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">کد کالا:</span>
                <span dir="ltr">{detailSerial.productSku}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">انبار فعلی:</span>
                <span>{detailSerial.warehouseName || '—'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">گارانتی:</span>
                <span>
                  {detailSerial.warrantyExpiresAt
                    ? `تا ${formatJalali(detailSerial.warrantyExpiresAt)}`
                    : detailSerial.warrantyMonths > 0
                      ? `${toPersianDigits(detailSerial.warrantyMonths)} ماه`
                      : 'ندارد'}
                </span>
              </div>
              {detailSerial.note && (
                <div className="border-t border-[var(--lg-separator)] pt-2.5">
                  <div className="text-[12px] text-[var(--lg-muted)] mb-1">یادداشت</div>
                  <div className="text-[13px]">{detailSerial.note}</div>
                </div>
              )}
            </div>
            <Button
              variant="filled"
              icon={<Edit className="h-4 w-4" />}
              className="w-full"
              onClick={() => {
                const target = detailSerial;
                setDetailSerial(null);
                openEdit(target);
              }}
            >
              تغییر وضعیت سریال
            </Button>
          </div>
        )}
      </Sheet>

      <Modal
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="ثبت شماره سریال جدید"
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setCreateOpen(false)}>انصراف</Button>
            <Button variant="filled" loading={saving} onClick={handleCreate}>ثبت</Button>
          </div>
        }
      >
        <div className="w-full max-w-md space-y-4">
          <div className="space-y-1">
            <div className="text-[13px] font-medium text-[var(--lg-muted)]">کالا *</div>
            <Combobox
              items={prodOptions.map((p) => ({ value: String(p.id), label: `${p.name} (${p.sku})` }))}
              value={productId}
              onValueChange={setProductId}
              onInputValueChange={setProdQuery}
              placeholder="جستجوی کالا..."
            />
          </div>
          <div className="space-y-1">
            <div className="text-[13px] font-medium text-[var(--lg-muted)]">شماره سریال *</div>
            <Input value={serialNumber} onValueChange={setSerialNumber} dir="ltr" className="text-right" />
          </div>
          <CollapsibleDetails>
            <div className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <div className="text-[13px] font-medium text-[var(--lg-muted)]">انبار</div>
                  <GlassSelect
                    value={warehouseId}
                    onValueChange={setWarehouseId}
                    items={[
                      { value: '', label: 'بدون انبار' },
                      ...warehouses.map((w) => ({ value: String(w.id), label: w.name })),
                    ]}
                  />
                </div>
                <div className="space-y-1">
                  <div className="text-[13px] font-medium text-[var(--lg-muted)]">وضعیت</div>
                  <GlassSelect
                    value={status}
                    onValueChange={(v) => setStatus(v as SerialStatus)}
                    items={(Object.entries(SERIAL_STATUS_LABELS) as Array<[SerialStatus, string]>).map(
                      ([k, l]) => ({ value: k, label: l })
                    )}
                  />
                </div>
              </div>
              <Textarea label="یادداشت" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </CollapsibleDetails>
        </div>
      </Modal>

      <Modal
        open={Boolean(editing)}
        onOpenChange={(o) => { if (!o) setEditing(null); }}
        title={`تغییر وضعیت سریال ${editing?.serialNumber || ''}`}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setEditing(null)}>انصراف</Button>
            <Button variant="filled" loading={saving} onClick={handleUpdate}>ذخیره</Button>
          </div>
        }
      >
        <div className="w-full max-w-md space-y-3.5">
          <div className="space-y-1">
            <div className="text-xs font-medium text-[var(--lg-muted)]">وضعیت</div>
            <GlassSelect
              value={status}
              onValueChange={(v) => setStatus(v as SerialStatus)}
              items={(Object.entries(SERIAL_STATUS_LABELS) as Array<[SerialStatus, string]>).map(
                ([k, l]) => ({ value: k, label: l })
              )}
            />
          </div>
          <div className="space-y-1">
            <div className="text-xs font-medium text-[var(--lg-muted)]">انبار فعلی</div>
            <GlassSelect
              value={warehouseId}
              onValueChange={setWarehouseId}
              items={[
                { value: '', label: 'خارج از انبار' },
                ...warehouses.map((w) => ({ value: String(w.id), label: w.name })),
              ]}
            />
          </div>
          <Textarea label="یادداشت" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </Modal>
      <MissingSerialsModal
        open={missingOpen}
        onClose={() => setMissingOpen(false)}
        items={missingSerials}
        onSaved={() => {
          void apiRequest<{ items: MissingSerialProduct[] }>('/api/serials/missing')
            .then((r) => setMissingSerials(r.items || []))
            .catch(() => {});
        }}
      />
    </AppLayout>
  );
}

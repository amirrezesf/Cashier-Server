import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button, Combobox, Input, Modal, SearchField, Sheet } from 'glisse';
import { GlassSelect } from '../components/ui/GlassSelect.tsx';
import { CollapsibleDetails } from '../components/ui/CollapsibleDetails.tsx';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { AppLayout } from '../components/layout/AppLayout.tsx';
import { DataTable, type ColumnDef } from '../components/ui/DataTable.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { JalaliDatePicker } from '../components/ui/JalaliDatePicker.tsx';
import { Textarea } from '../components/ui/Textarea.tsx';
import { apiRequest, buildQueryString } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { formatMoney, formatNumber, parseMoneyToRial, parseNumberInput } from '../../../shared/normalize.ts';
import { formatJalali, todayIsoDate } from '../../../shared/jalali.ts';
import {
  MOVEMENT_TYPE_LABELS,
  type MovementType,
  type PaginatedResult,
  type Product,
  type StockMovement,
  type Warehouse,
} from '../../../shared/types.ts';

export function MovementsPage() {
  const { settings, canSeeCost, user, hasFeature } = useAuth();
  const warehousesOn = hasFeature('warehouses');
  const consignmentOn = hasFeature('consignment');
  const serialsOn = hasFeature('serials');
  const canCreate = Boolean(user && ['admin', 'warehouse', 'accountant'].includes(user.role));
  const unitLabel = settings.displayCurrency === 'toman' ? 'تومان' : 'ریال';

  const [items, setItems] = useState<StockMovement[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [searchParams, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [warehouseId, setWarehouseId] = useState(searchParams.get('warehouseId') || '');
  const [movementTypeFilter, setMovementTypeFilter] = useState('');
  const [sortBy, setSortBy] = useState('id');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('DESC');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [detailMovement, setDetailMovement] = useState<StockMovement | null>(null);
  const [saving, setSaving] = useState(false);

  // Modal state
  const [prodQuery, setProdQuery] = useState('');
  const [prodOptions, setProdOptions] = useState<Product[]>([]);
  const [formProductId, setFormProductId] = useState<string | null>(null);
  const [formType, setFormType] = useState<string>('receipt');
  const [formWhId, setFormWhId] = useState('');
  const [formTargetWhId, setFormTargetWhId] = useState('');
  const [formQty, setFormQty] = useState('1');
  const [formCost, setFormCost] = useState('');
  const [formDate, setFormDate] = useState(todayIsoDate());
  const [formNote, setFormNote] = useState('');
  const [formSerials, setFormSerials] = useState('');

  useEffect(() => {
    if (searchParams.get('action') === 'in' && canCreate) {
      setFormType('receipt');
      setModalOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('action');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, canCreate]);

  const loadWarehouses = useCallback(async () => {
    try {
      const res = await apiRequest<{ items: Warehouse[] }>('/api/warehouses?activeOnly=true');
      setWarehouses(res.items);
      if (!formWhId && res.items[0]) setFormWhId(String(res.items[0].id));
    } catch {
      // ignore
    }
  }, [formWhId]);

  const loadMovements = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = buildQueryString({
        page,
        pageSize: 25,
        search,
        warehouseId,
        movementType: movementTypeFilter,
        sortBy,
        sortDir,
      });
      const res = await apiRequest<PaginatedResult<StockMovement>>(`/api/movements${qs}`);
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'دریافت گردش انبار ناموفق بود.');
    } finally {
      setLoading(false);
    }
  }, [page, search, warehouseId, movementTypeFilter, sortBy, sortDir]);

  useEffect(() => {
    void loadWarehouses();
  }, [loadWarehouses]);

  useEffect(() => {
    const t = setTimeout(() => void loadMovements(), 150);
    return () => clearTimeout(t);
  }, [loadMovements]);

  useEffect(() => {
    if (!modalOpen) return;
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
  }, [modalOpen, prodQuery]);

  const handleSave = async () => {
    if (!formProductId || !formWhId) {
      toast.warning('کالا و انبار را انتخاب کنید.');
      return;
    }
    const qty = parseNumberInput(formQty);
    if (!Number.isFinite(qty) || qty === 0) {
      toast.error('مقدار تعداد معتبر نیست.');
      return;
    }
    const costRial =
      canSeeCost && formCost.trim()
        ? parseMoneyToRial(formCost, settings.displayCurrency)
        : null;
    if (costRial !== null && Number.isNaN(costRial)) {
      toast.error('قیمت خرید واحد نامعتبر است.');
      return;
    }

    const serialList = formSerials
      .split(/[\n,،]/)
      .map((s) => s.trim())
      .filter(Boolean);

    setSaving(true);
    try {
      await apiRequest('/api/movements', {
        method: 'POST',
        body: JSON.stringify({
          movementType: formType,
          productId: Number(formProductId),
          warehouseId: Number(formWhId),
          targetWarehouseId: formType === 'transfer' && formTargetWhId ? Number(formTargetWhId) : null,
          quantity: qty,
          unitCostRial: costRial,
          movementDate: formDate,
          note: formNote.trim(),
          serialNumbers: serialList.length ? serialList : undefined,
        }),
      });
      toast.success('گردش انبار با موفقیت در دفتر کل ثبت شد.');
      setModalOpen(false);
      setFormQty('1');
      setFormCost('');
      setFormNote('');
      setFormSerials('');
      void loadMovements();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ثبت گردش انبار ناموفق بود.');
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnDef<StockMovement>[] = [
    {
      key: 'movementDate',
      header: 'تاریخ',
      sortable: true,
      render: (m) => <span className="tabular-nums text-[13px]">{formatJalali(m.movementDate)}</span>,
    },
    {
      key: 'movementType',
      header: 'نوع',
      sortable: true,
      render: (m) => (
        <Badge tone={m.quantity > 0 ? 'success' : 'warning'}>
          {MOVEMENT_TYPE_LABELS[m.movementType]}
        </Badge>
      ),
    },
    {
      key: 'productName',
      header: 'کالا',
      sortable: true,
      render: (m) => <div className="font-medium text-[var(--lg-foreground)]">{m.productName}</div>,
    },
    {
      key: 'warehouseName',
      header: 'انبار',
      sortable: true,
      render: (m) => <span className="text-[13px]">{m.warehouseName}</span>,
    },
    {
      key: 'quantity',
      header: 'تعداد',
      sortable: true,
      align: 'center',
      render: (m) => (
        <span
          className={`font-bold tabular-nums ${m.quantity > 0 ? 'text-[var(--app-success)]' : 'text-[var(--app-danger)]'}`}
          dir="ltr"
        >
          {m.quantity > 0 ? `+${formatNumber(m.quantity)}` : formatNumber(m.quantity)}
        </span>
      ),
    },
  ];

  const handleSort = (key: string) => {
    if (sortBy === key) setSortDir((d) => (d === 'ASC' ? 'DESC' : 'ASC'));
    else {
      setSortBy(key);
      setSortDir('DESC');
    }
    setPage(1);
  };

  return (
    <AppLayout
      title="ورود و خروج کالا"
      subtitle="ثبت ورود، خروج و انتقال کالا بین انبارها"
      toolbarActions={
        canCreate ? (
          <Button variant="filled" size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setModalOpen(true)}>
            ثبت ورود یا خروج
          </Button>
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
              placeholder="جستجوی کالا، SKU یا توضیح..."
            />
          </div>
          <div className="w-48">
            <GlassSelect
              value={warehouseId}
              onValueChange={(v) => {
                setWarehouseId(v);
                setPage(1);
                const next = new URLSearchParams(searchParams);
                if (v) next.set('warehouseId', v);
                else next.delete('warehouseId');
                setSearchParams(next, { replace: true });
              }}
              items={[
                { value: '', label: 'همه انبارها' },
                ...warehouses.map((w) => ({ value: String(w.id), label: w.name })),
              ]}
            />
          </div>
          <div className="w-48">
            <GlassSelect
              value={movementTypeFilter}
              onValueChange={(v) => {
                setMovementTypeFilter(v);
                setPage(1);
              }}
              items={[
                { value: '', label: 'همه نوع گردش‌ها' },
                ...(Object.entries(MOVEMENT_TYPE_LABELS) as Array<[MovementType, string]>)
                  .filter(([k]) =>
                    k === 'transfer_out' || k === 'transfer_in'
                      ? warehousesOn
                      : k === 'consignment_out' || k === 'consignment_in'
                        ? consignmentOn
                        : true
                  )
                  .map(([k, label]) => ({ value: k, label })),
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
          onRetry={loadMovements}
          page={page}
          pageSize={25}
          total={total}
          totalPages={totalPages}
          onPageChange={setPage}
          sortBy={sortBy}
          sortDir={sortDir}
          onSortChange={handleSort}
          onRowClick={(m) => setDetailMovement(m)}
          emptyTitle="گردش انباری ثبت نشده است"
          emptyDescription="با ثبت ورود کالا یا انتقال بین انبار، تاریخچه اینجا نمایش داده می‌شود."
        />
      </div>

      {/* Movement detail side Sheet */}
      <Sheet
        open={Boolean(detailMovement)}
        onOpenChange={(o) => {
          if (!o) setDetailMovement(null);
        }}
        title={detailMovement ? detailMovement.productName : 'جزئیات ورود و خروج'}
        closeButton
      >
        {detailMovement && (
          <div className="p-4 sm:p-6 space-y-4 text-[14px]">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={detailMovement.quantity > 0 ? 'success' : 'warning'}>
                {MOVEMENT_TYPE_LABELS[detailMovement.movementType]}
              </Badge>
            </div>
            <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-4 space-y-2.5">
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">کد کالا:</span>
                <span dir="ltr">{detailMovement.productSku}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">انبار:</span>
                <span>{detailMovement.warehouseName}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">تاریخ:</span>
                <span>{formatJalali(detailMovement.movementDate)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">تعداد:</span>
                <span
                  dir="ltr"
                  className={`font-bold ${detailMovement.quantity > 0 ? 'text-[var(--app-success)]' : 'text-[var(--app-danger)]'}`}
                >
                  {detailMovement.quantity > 0
                    ? `+${formatNumber(detailMovement.quantity)}`
                    : formatNumber(detailMovement.quantity)}
                </span>
              </div>
              {canSeeCost && detailMovement.unitCostRial ? (
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--lg-muted)]">قیمت خرید واحد:</span>
                  <span className="font-medium">
                    {formatMoney(detailMovement.unitCostRial, settings.displayCurrency)}
                  </span>
                </div>
              ) : null}
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">ثبت‌کننده:</span>
                <span>{detailMovement.createdByName || 'سیستم'}</span>
              </div>
              {detailMovement.note && (
                <div className="border-t border-[var(--lg-separator)] pt-2.5">
                  <div className="text-[12px] text-[var(--lg-muted)] mb-1">توضیح</div>
                  <div className="text-[13px]">{detailMovement.note}</div>
                </div>
              )}
            </div>
          </div>
        )}
      </Sheet>

      <Modal
        open={modalOpen}
        onOpenChange={setModalOpen}
        title="ثبت ورود یا خروج کالا"
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setModalOpen(false)}>
              انصراف
            </Button>
            <Button variant="filled" loading={saving} onClick={handleSave}>
              ثبت
            </Button>
          </div>
        }
      >
        <div className="w-full max-w-lg space-y-4">
          <div className="space-y-1">
            <div className="text-[13px] font-medium text-[var(--lg-muted)]">نوع ثبت</div>
            <GlassSelect
              value={formType}
              onValueChange={setFormType}
              items={[
                { value: 'receipt', label: 'ورود کالا (+)' },
                { value: 'opening', label: 'موجودی اول دوره (+)' },
                { value: 'issue', label: 'خروج کالا (-)' },
                ...(warehousesOn ? [{ value: 'transfer', label: 'انتقال بین انبار' }] : []),
                { value: 'adjustment', label: 'اصلاح موجودی (+/-)' },
                { value: 'waste', label: 'ضایعات / آسیب‌دیدگی (-)' },
                ...(consignmentOn
                  ? [
                      { value: 'consignment_out', label: 'امانی خروج (-)' },
                      { value: 'consignment_in', label: 'امانی بازگشت (+)' },
                    ]
                  : []),
              ]}
            />
          </div>

          <div className="space-y-1">
            <div className="text-[13px] font-medium text-[var(--lg-muted)]">انتخاب کالا *</div>
            <Combobox
              items={prodOptions.map((p) => ({
                value: String(p.id),
                label: `${p.name} (${p.sku})`,
              }))}
              value={formProductId}
              onValueChange={setFormProductId}
              onInputValueChange={setProdQuery}
              placeholder="نام یا کد کالا را جستجو کنید..."
              empty="کالایی یافت نشد."
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">
                {formType === 'transfer' ? 'انبار مبدأ' : 'انبار'}
              </div>
              <GlassSelect
                value={formWhId}
                onValueChange={setFormWhId}
                items={warehouses.map((w) => ({ value: String(w.id), label: w.name }))}
              />
            </div>
            {formType === 'transfer' ? (
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">انبار مقصد</div>
                <GlassSelect
                  value={formTargetWhId}
                  onValueChange={setFormTargetWhId}
                  items={[
                    { value: '', label: 'انتخاب کنید...' },
                    ...warehouses
                      .filter((w) => String(w.id) !== formWhId)
                      .map((w) => ({ value: String(w.id), label: w.name })),
                  ]}
                />
              </div>
            ) : (
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">تعداد</div>
                <Input
                  value={formQty}
                  onValueChange={setFormQty}
                  dir="ltr"
                  className="text-right tabular-nums"
                  placeholder={formType === 'adjustment' ? 'مثلاً -2 یا 3' : '1'}
                />
              </div>
            )}
          </div>

          {formType === 'transfer' && (
            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">تعداد انتقال</div>
              <Input
                value={formQty}
                onValueChange={setFormQty}
                dir="ltr"
                className="text-right tabular-nums"
              />
            </div>
          )}

          <CollapsibleDetails>
            <div className="space-y-3.5">
              <JalaliDatePicker label="تاریخ" value={formDate} onChange={setFormDate} />

              {canSeeCost && (formType === 'opening' || formType === 'receipt') && (
                <div className="space-y-1">
                  <div className="text-[13px] font-medium text-[var(--lg-muted)]">
                    قیمت خرید واحد ({unitLabel})
                  </div>
                  <Input
                    value={formCost}
                    onValueChange={setFormCost}
                    dir="ltr"
                    className="text-right tabular-nums"
                    placeholder="اختیاری"
                  />
                </div>
              )}

              {serialsOn && (
                <Textarea
                  label="شماره سریال‌ها (اختیاری — با کاما یا خط جدید جدا کنید)"
                  rows={2}
                  value={formSerials}
                  onChange={(e) => setFormSerials(e.target.value)}
                  dir="ltr"
                  className="text-right text-[13px]"
                  placeholder="AXH900-0101, AXH900-0102"
                />
              )}

              <Textarea
                label="توضیح / شماره رسید"
                rows={2}
                value={formNote}
                onChange={(e) => setFormNote(e.target.value)}
                placeholder="مثلاً خرید از نماینده رسمی با شماره فاکتور ۴۲۱"
              />
            </div>
          </CollapsibleDetails>
        </div>
      </Modal>
    </AppLayout>
  );
}

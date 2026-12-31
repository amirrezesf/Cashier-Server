import { useCallback, useEffect, useState } from 'react';
import { Button, Checkbox, Dialog, Input, Modal, SearchField, Spinner } from 'glisse';
import { GlassSelect } from '../components/ui/GlassSelect.tsx';
import { ArrowRight, CheckCircle2, Plus, ScanLine, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { AppLayout } from '../components/layout/AppLayout.tsx';
import { CollapsibleDetails } from '../components/ui/CollapsibleDetails.tsx';
import { DataTable, type ColumnDef } from '../components/ui/DataTable.tsx';
import { Card, CardHeader } from '../components/ui/Card.tsx';
import { Badge, type BadgeTone } from '../components/ui/Badge.tsx';
import { JalaliDatePicker } from '../components/ui/JalaliDatePicker.tsx';
import { Textarea } from '../components/ui/Textarea.tsx';
import { apiRequest, buildQueryString } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useScanner } from '../context/ScannerContext.tsx';
import { formatJalali, todayIsoDate } from '../../../shared/jalali.ts';
import { formatNumber, parseNumberInput } from '../../../shared/normalize.ts';
import {
  STOCK_COUNT_STATUS_LABELS,
  type PaginatedResult,
  type StockCountItem,
  type StockCountSession,
  type StockCountStatus,
  type Warehouse,
} from '../../../shared/types.ts';

const STATUS_TONE: Record<StockCountStatus, BadgeTone> = {
  draft: 'warning',
  approved: 'success',
  cancelled: 'neutral',
};

export function StockCountsPage() {
  const { user } = useAuth();
  const { registerCustomHandler, openCameraScanner } = useScanner();
  const canEdit = Boolean(user && ['admin', 'warehouse'].includes(user.role));
  const canApprove = Boolean(user && ['admin', 'warehouse', 'accountant'].includes(user.role));

  const [sessions, setSessions] = useState<StockCountSession[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [whId, setWhId] = useState('');
  const [countDate, setCountDate] = useState(todayIsoDate());
  const [note, setNote] = useState('');
  const [includeAll, setIncludeAll] = useState(true);
  const [creating, setCreating] = useState(false);

  // Active session detail
  const [activeSession, setActiveSession] = useState<StockCountSession | null>(null);
  const [sessionItems, setSessionItems] = useState<StockCountItem[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [scanInput, setScanInput] = useState('');
  const [approveDialogOpen, setApproveDialogOpen] = useState(false);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [acting, setActing] = useState(false);

  const loadWarehouses = useCallback(async () => {
    try {
      const res = await apiRequest<{ items: Warehouse[] }>('/api/warehouses?activeOnly=true');
      setWarehouses(res.items);
      if (!whId && res.items[0]) setWhId(String(res.items[0].id));
    } catch {
      // ignore
    }
  }, [whId]);

  const loadSessions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<PaginatedResult<StockCountSession>>(
        `/api/stock-counts${buildQueryString({ page, pageSize: 20, search })}`
      );
      setSessions(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'دریافت جلسات انبارگردانی ناموفق بود.');
    } finally {
      setLoading(false);
    }
  }, [page, search]);

  const openSession = useCallback(async (id: number) => {
    setLoadingDetail(true);
    try {
      const res = await apiRequest<{ session: StockCountSession; items: StockCountItem[] }>(
        `/api/stock-counts/${id}`
      );
      setActiveSession(res.session);
      setSessionItems(res.items);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'بارگذاری جلسه انبارگردانی ناموفق بود.');
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  const handleScanBarcode = useCallback(
    async (barcode: string) => {
      if (!activeSession || activeSession.status !== 'draft' || !canEdit) return;
      try {
        const updatedItem = await apiRequest<StockCountItem>(
          `/api/stock-counts/${activeSession.id}/items`,
          {
            method: 'POST',
            body: JSON.stringify({ barcode, mode: 'increment', quantity: 1 }),
          }
        );
        setSessionItems((prev) => {
          const exists = prev.some((i) => i.productId === updatedItem.productId);
          return exists
            ? prev.map((i) => (i.productId === updatedItem.productId ? updatedItem : i))
            : [updatedItem, ...prev];
        });
        toast.success(`ثبت شمارش: ${updatedItem.productName} (${formatNumber(updatedItem.countedQty)})`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'بارکد در شمارش ثبت نشد.');
      }
    },
    [activeSession, canEdit]
  );

  // Route global USB/camera barcode scans into the active stock-count session
  useEffect(() => {
    if (activeSession && activeSession.status === 'draft' && canEdit) {
      registerCustomHandler((code) => void handleScanBarcode(code));
      return () => registerCustomHandler(null);
    }
    registerCustomHandler(null);
  }, [activeSession, canEdit, handleScanBarcode, registerCustomHandler]);

  useEffect(() => {
    void loadWarehouses();
  }, [loadWarehouses]);

  useEffect(() => {
    const t = setTimeout(() => void loadSessions(), 150);
    return () => clearTimeout(t);
  }, [loadSessions]);

  const handleCreateSession = async () => {
    if (!whId) {
      toast.warning('انبار را انتخاب کنید.');
      return;
    }
    setCreating(true);
    try {
      const created = await apiRequest<StockCountSession>('/api/stock-counts', {
        method: 'POST',
        body: JSON.stringify({
          warehouseId: Number(whId),
          countDate,
          note: note.trim(),
          includeAllProducts: includeAll,
        }),
      });
      toast.success('جلسه انبارگردانی جدید ایجاد شد.');
      setCreateOpen(false);
      setNote('');
      await openSession(created.id);
      void loadSessions();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ایجاد جلسه ناموفق بود.');
    } finally {
      setCreating(false);
    }
  };

  const handleSetCount = async (item: StockCountItem, rawValue: string) => {
    if (!activeSession || activeSession.status !== 'draft') return;
    const val = parseNumberInput(rawValue);
    if (!Number.isFinite(val) || val < 0) return;
    try {
      const updated = await apiRequest<StockCountItem>(
        `/api/stock-counts/${activeSession.id}/items`,
        {
          method: 'POST',
          body: JSON.stringify({ productId: item.productId, mode: 'set', quantity: val }),
        }
      );
      setSessionItems((prev) =>
        prev.map((i) => (i.productId === updated.productId ? updated : i))
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ثبت تعداد ناموفق بود.');
    }
  };

  const handleApprove = async () => {
    if (!activeSession) return;
    setActing(true);
    try {
      const res = await apiRequest<{ session: StockCountSession; adjustedCount: number }>(
        `/api/stock-counts/${activeSession.id}/approve`,
        { method: 'POST' }
      );
      toast.success(`انبارگردانی تأیید شد و ${formatNumber(res.adjustedCount)} سند تعدیل ثبت گردید.`);
      setApproveDialogOpen(false);
      setActiveSession(res.session);
      void loadSessions();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'تأیید انبارگردانی ناموفق بود.');
    } finally {
      setActing(false);
    }
  };

  const handleCancel = async () => {
    if (!activeSession) return;
    setActing(true);
    try {
      const updated = await apiRequest<StockCountSession>(
        `/api/stock-counts/${activeSession.id}/cancel`,
        { method: 'POST' }
      );
      toast.success('جلسه انبارگردانی لغو شد.');
      setCancelDialogOpen(false);
      setActiveSession(updated);
      void loadSessions();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'لغو جلسه ناموفق بود.');
    } finally {
      setActing(false);
    }
  };

  const columns: ColumnDef<StockCountSession>[] = [
    {
      key: 'code',
      header: 'کد جلسه',
      render: (s) => <span className="font-semibold text-xs" dir="ltr">{s.code}</span>,
    },
    {
      key: 'warehouseName',
      header: 'انبار',
      render: (s) => <span className="font-medium">{s.warehouseName}</span>,
    },
    {
      key: 'countDate',
      header: 'تاریخ',
      render: (s) => <span className="tabular-nums text-xs">{formatJalali(s.countDate)}</span>,
    },
    {
      key: 'items',
      header: 'اقلام / مغایرت',
      align: 'center',
      render: (s) => (
        <span className="text-xs tabular-nums">
          {formatNumber(s.itemCount ?? 0)} قلم
          {(s.discrepancyCount ?? 0) > 0 && (
            <span className="mr-1.5 text-[var(--app-warning)] font-semibold">
              ({formatNumber(s.discrepancyCount ?? 0)} مغایرت)
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'وضعیت',
      align: 'center',
      render: (s) => <Badge tone={STATUS_TONE[s.status]}>{STOCK_COUNT_STATUS_LABELS[s.status]}</Badge>,
    },
  ];

  if (activeSession) {
    const isDraft = activeSession.status === 'draft';
    const discrepancies = sessionItems.filter((i) => Math.abs(i.differenceQty) > 0.0001).length;

    return (
      <AppLayout
        title={`انبارگردانی ${activeSession.code}`}
        subtitle={`${activeSession.warehouseName} · ${formatJalali(activeSession.countDate)}`}
        toolbarActions={
          <Button
            variant="glass"
            size="sm"
            icon={<ArrowRight className="h-4 w-4" />}
            onClick={() => setActiveSession(null)}
          >
            بازگشت به لیست
          </Button>
        }
      >
        <div className="space-y-6">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-3">
                <Badge tone={STATUS_TONE[activeSession.status]}>
                  {STOCK_COUNT_STATUS_LABELS[activeSession.status]}
                </Badge>
                <span className="text-xs text-[var(--lg-muted)] tabular-nums">
                  {formatNumber(sessionItems.length)} کالا · {formatNumber(discrepancies)} مورد دارای مغایرت
                </span>
              </div>

              {isDraft && canApprove && (
                <div className="flex items-center gap-2">
                  <Button
                    variant="glass"
                    destructive
                    size="sm"
                    icon={<XCircle className="h-4 w-4" />}
                    onClick={() => setCancelDialogOpen(true)}
                  >
                    لغو جلسه
                  </Button>
                  <Button
                    variant="filled"
                    size="sm"
                    icon={<CheckCircle2 className="h-4 w-4" />}
                    onClick={() => setApproveDialogOpen(true)}
                  >
                    تأیید و ثبت تعدیلات
                  </Button>
                </div>
              )}
            </div>

            {isDraft && canEdit && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const v = scanInput.trim();
                  if (v) {
                    setScanInput('');
                    void handleScanBarcode(v);
                  }
                }}
                className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--lg-separator)] pt-4"
              >
                <div className="flex-1 min-w-[220px]">
                  <Input
                    value={scanInput}
                    onValueChange={setScanInput}
                    dir="ltr"
                    className="text-right"
                    placeholder="بارکد یا SKU را اسکن یا وارد کرده و Enter بزنید..."
                    icon={<ScanLine className="h-4 w-4" />}
                  />
                </div>
                <Button type="submit" variant="glass" size="sm">
                  ثبت شمارش (+۱)
                </Button>
                <Button variant="glass" size="sm" onClick={openCameraScanner} icon={<ScanLine className="h-4 w-4" />}>
                  اسکن با دوربین
                </Button>
              </form>
            )}
          </Card>

          <Card padding="none">
            {loadingDetail ? (
              <div className="flex items-center justify-center py-12 gap-2 text-sm text-[var(--lg-muted)]">
                <Spinner />
                <span>در حال بارگذاری اقلام...</span>
              </div>
            ) : (
              <div className="max-h-[calc(100dvh-280px)] overflow-auto">
                <table className="w-full min-w-[600px] border-separate border-spacing-0 bg-[var(--app-surface)] text-[13.5px]">
                  <thead>
                    <tr className="text-[12.5px] font-semibold text-[var(--app-text-muted)]">
                      <th className="sticky top-0 z-10 border-b border-[var(--app-divider)] bg-[var(--app-surface-subtle)] px-5 py-3.5 text-right">کالا</th>
                      <th className="sticky top-0 z-10 border-b border-[var(--app-divider)] bg-[var(--app-surface-subtle)] px-5 py-3.5 text-center">موجودی سیستم</th>
                      <th className="sticky top-0 z-10 border-b border-[var(--app-divider)] bg-[var(--app-surface-subtle)] px-5 py-3.5 text-center">شمارش‌شده</th>
                      <th className="sticky top-0 z-10 border-b border-[var(--app-divider)] bg-[var(--app-surface-subtle)] px-5 py-3.5 text-center">مغایرت</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--app-divider)]">
                    {sessionItems.map((item) => (
                      <tr key={item.id} className="bg-[var(--app-surface)] hover:bg-[var(--app-table-hover)]">
                        <td className="px-5 py-3.5">
                          <div className="font-medium text-[var(--app-text)]">{item.productName}</div>
                          <div className="text-[12px] text-[var(--app-text-muted)]" dir="ltr">
                            {item.productSku}
                          </div>
                        </td>
                        <td className="px-5 py-3.5 text-center tabular-nums">
                          {formatNumber(item.expectedQty)} {item.unit}
                        </td>
                        <td className="px-5 py-3.5 text-center">
                          {isDraft && canEdit ? (
                            <div className="w-24 mx-auto">
                              <Input
                                defaultValue={String(item.countedQty)}
                                key={`${item.id}-${item.countedQty}`}
                                dir="ltr"
                                className="text-center tabular-nums"
                                size="sm"
                                onBlur={(e) => void handleSetCount(item, e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    void handleSetCount(item, (e.target as HTMLInputElement).value);
                                  }
                                }}
                              />
                            </div>
                          ) : (
                            <span className="font-semibold tabular-nums">
                              {formatNumber(item.countedQty)}
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-center tabular-nums font-bold">
                          <span
                            dir="ltr"
                            className={
                              Math.abs(item.differenceQty) < 0.001
                                ? 'text-[var(--lg-muted)]'
                                : item.differenceQty > 0
                                  ? 'text-[var(--app-success)]'
                                  : 'text-[var(--app-danger)]'
                            }
                          >
                            {item.differenceQty > 0
                              ? `+${formatNumber(item.differenceQty)}`
                              : formatNumber(item.differenceQty)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>

        <Dialog
          open={approveDialogOpen}
          onOpenChange={setApproveDialogOpen}
          title="تأیید نهایی انبارگردانی"
          description={`با تأیید این جلسه، برای ${formatNumber(discrepancies)} کالای دارای مغایرت، سند تعدیل خودکار در دفتر کل انبار ثبت می‌شود. این عملیات قابل بازگشت نیست.`}
          actions={
            <div className="flex items-center gap-2">
              <Button variant="glass" onClick={() => setApproveDialogOpen(false)}>انصراف</Button>
              <Button variant="filled" loading={acting} onClick={handleApprove}>تأیید و ثبت تعدیلات</Button>
            </div>
          }
        />

        <Dialog
          open={cancelDialogOpen}
          onOpenChange={setCancelDialogOpen}
          title="لغو جلسه انبارگردانی"
          description="آیا از لغو این جلسه مطمئن هستید؟ هیچ تغییری در موجودی انبار ثبت نخواهد شد."
          actions={
            <div className="flex items-center gap-2">
              <Button variant="glass" onClick={() => setCancelDialogOpen(false)}>انصراف</Button>
              <Button variant="filled" destructive loading={acting} onClick={handleCancel}>لغو جلسه</Button>
            </div>
          }
        />
      </AppLayout>
    );
  }

  return (
    <AppLayout
      title="انبارگردانی"
      subtitle="شروع جلسه شمارش با بارکدخوان، مقایسه موجودی سیستم و ثبت تعدیل"
      toolbarActions={
        canEdit ? (
          <Button variant="filled" size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setCreateOpen(true)}>
            جلسه جدید
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-6">
        <div className="max-w-md">
          <SearchField
            value={search}
            onValueChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            placeholder="جستجوی کد جلسه یا انبار..."
          />
        </div>

        <DataTable
          columns={columns}
          rows={sessions}
          rowKey={(r) => r.id}
          loading={loading}
          error={error}
          onRetry={loadSessions}
          page={page}
          pageSize={20}
          total={total}
          totalPages={totalPages}
          onPageChange={setPage}
          onRowClick={(r) => void openSession(r.id)}
          emptyTitle="جلسه انبارگردانی ثبت نشده است"
          emptyDescription="برای تطبیق موجودی فیزیکی با سیستم یک جلسه جدید شروع کنید."
        />
      </div>

      <Modal
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="شروع جلسه انبارگردانی جدید"
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setCreateOpen(false)}>انصراف</Button>
            <Button variant="filled" loading={creating} onClick={handleCreateSession}>شروع شمارش</Button>
          </div>
        }
      >
        <div className="w-full max-w-md space-y-4">
          <div className="space-y-1">
            <div className="text-[13px] font-medium text-[var(--lg-muted)]">انبار *</div>
            <GlassSelect
              value={whId}
              onValueChange={setWhId}
              items={warehouses.map((w) => ({ value: String(w.id), label: w.name }))}
            />
          </div>
          <CollapsibleDetails>
            <div className="space-y-3.5">
              <JalaliDatePicker label="تاریخ شمارش" value={countDate} onChange={setCountDate} />
              <label className="flex items-center gap-2.5 text-[13px]">
                <Checkbox checked={includeAll} onCheckedChange={setIncludeAll} />
                <span>درج خودکار تمام کالاهای فعال با موجودی سیستم</span>
              </label>
              <Textarea label="یادداشت" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </CollapsibleDetails>
        </div>
      </Modal>
    </AppLayout>
  );
}

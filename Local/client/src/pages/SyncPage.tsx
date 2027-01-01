import { useCallback, useEffect, useState } from 'react';
import { Button, Input, Modal, SegmentedControl } from 'glisse';
import { PriceInput } from '../components/ui/PriceInput.tsx';
import {
  AlertTriangle,
  ArchiveRestore,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileText,
  History,
  Layers,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Undo2,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { AppLayout } from '../components/layout/AppLayout.tsx';
import { Badge, type BadgeTone } from '../components/ui/Badge.tsx';
import { Card, CardHeader } from '../components/ui/Card.tsx';
import { DataTable, type ColumnDef } from '../components/ui/DataTable.tsx';
import { GlassSelect } from '../components/ui/GlassSelect.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { apiGet, apiRequest, buildQueryString } from '../lib/api.ts';
import { formatJalali } from '../../../shared/jalali.ts';
import { parseNumberInput, toPersianDigits } from '../../../shared/normalize.ts';
import {
  SYNC_BATCH_STATUS_LABELS,
  SYNC_HEALTH_LABELS,
  SYNC_OPERATION_LABELS,
  SYNC_STATUS_LABELS,
  type SyncBatchDetailResponse,
  type SyncBatchRecord,
  type SyncBatchStatus,
  type SyncChangeHistoryRecord,
  type SyncEnqueueResult,
  type SyncHealthStatus,
  type SyncLogLevel,
  type SyncLogRecord,
  type SyncRequestRecord,
  type SyncRequestStatus,
  type SyncRestorePointRecord,
  type SyncStatusSummary,
} from '../../../shared/sync.ts';
import type { PaginatedResult } from '../../../shared/types.ts';
import type { EventSyncStatus } from '../../../shared/eventSync.ts';

type AdvancedTab = 'requests' | 'batches' | 'history' | 'restorePoints' | 'logs';

const REQUEST_STATUS_TONE: Record<SyncRequestStatus, BadgeTone> = {
  PENDING: 'accent',
  PROCESSING: 'accent',
  SYNCED: 'success',
  CONFLICT: 'warning',
  FAILED: 'danger',
};

const BATCH_STATUS_TONE: Record<SyncBatchStatus, BadgeTone> = {
  PENDING: 'accent',
  PROCESSING: 'accent',
  COMPLETED: 'success',
  COMPLETED_WITH_ERRORS: 'warning',
  FAILED: 'danger',
};

const HEALTH_TONE: Record<SyncHealthStatus, BadgeTone> = {
  healthy: 'success',
  processing: 'accent',
  attention: 'warning',
  error: 'danger',
};

const BACKUP_KIND_LABELS: Record<SyncRestorePointRecord['kind'], string> = {
  'restore-point': 'نقطه بازیابی دسته',
  manual: 'پشتیبان دستی',
  daily: 'پشتیبان روزانه',
  'pre-restore': 'ایمنی پیش از بازیابی',
};

const LOG_LEVEL_TONE: Record<SyncLogLevel, BadgeTone> = {
  info: 'neutral',
  warn: 'warning',
  error: 'danger',
};

const LOG_LEVEL_LABELS: Record<SyncLogLevel, string> = {
  info: 'اطلاع',
  warn: 'هشدار',
  error: 'خطا',
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${toPersianDigits(bytes)} بایت`;
  if (bytes < 1024 * 1024) return `${toPersianDigits((bytes / 1024).toFixed(1))} کیلوبایت`;
  return `${toPersianDigits((bytes / (1024 * 1024)).toFixed(2))} مگابایت`;
}

function prettyJson(raw: string | null): string {
  if (!raw) return '—';
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function shortId(id: string | null): string {
  if (!id) return '—';
  return id.length > 12 ? `${id.slice(0, 8)}…` : id;
}

function LiveEventSyncCard() {
  const [live, setLive] = useState<EventSyncStatus | null>(null);
  const [busy, setBusy] = useState(false);

  const loadLive = useCallback(async () => {
    try {
      const res = await apiRequest<EventSyncStatus>('/api/sync/events/status');
      setLive(res);
    } catch {
      // Silent refresh failure — status card shows offline state gracefully
    }
  }, []);

  useEffect(() => {
    void loadLive();
    const timer = window.setInterval(() => void loadLive(), 10_000);
    return () => window.clearInterval(timer);
  }, [loadLive]);

  const handleSyncNow = async () => {
    setBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        pushed: number;
        applied: number;
        duplicates: number;
        failed: number;
        error?: string;
        status: EventSyncStatus;
      }>('/api/sync/events/sync-now', { method: 'POST' });
      setLive(res.status);
      if (res.ok) {
        toast.success(
          res.pushed + res.applied > 0
            ? `همگام‌سازی انجام شد (${toPersianDigits(res.pushed)} ارسال، ${toPersianDigits(res.applied)} دریافت).`
            : 'تمام تغییرات کالا و انبار همگام است.'
        );
      } else if (res.error) {
        toast.error(res.error);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'همگام‌سازی زنده ناموفق بود.');
    } finally {
      setBusy(false);
    }
  };

  const handleRetryFailed = async () => {
    setBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        queued: number;
        pushed: number;
        applied: number;
        error?: string;
        status: EventSyncStatus;
      }>('/api/sync/events/retry-failed', { method: 'POST' });
      setLive(res.status);
      if (res.ok) {
        toast.success(`${toPersianDigits(res.queued)} رویداد ناموفق دوباره ارسال شد.`);
      } else if (res.error) {
        toast.error(res.error);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'تلاش مجدد ناموفق بود.');
    } finally {
      setBusy(false);
    }
  };

  const ready = Boolean(live?.configured && live?.hasDeviceToken);

  return (
    <Card>
      <CardHeader
        title="همگام‌سازی زنده دوطرفه (انبار و کالا)"
        subtitle="فروش، گردش موجودی، انتقال بین انبارها، کالاها و دسته‌بندی‌ها به‌صورت خودکار و بدون بازنویسی فایل کامل با سرور مرکزی تبادل می‌شوند."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {!live ? null : !live.configured ? (
              <Badge tone="warning">آدرس سرور مرکزی تنظیم نشده</Badge>
            ) : !live.hasDeviceToken ? (
              <Badge tone="warning">دستگاه ثبت/فعال نشده</Badge>
            ) : live.failed > 0 ? (
              <Badge tone="danger">نیاز به بررسی</Badge>
            ) : live.pending > 0 ? (
              <Badge tone="warning">در صف ارسال</Badge>
            ) : (
              <Badge tone="success">متصل و همگام</Badge>
            )}
            {ready && live && live.failed > 0 && (
              <Button
                variant="glass"
                size="sm"
                loading={busy}
                icon={<RotateCcw className="h-4 w-4" />}
                onClick={() => void handleRetryFailed()}
              >
                تلاش مجدد خطاها
              </Button>
            )}
            {ready && (
              <Button
                variant="filled"
                size="sm"
                loading={busy || Boolean(live?.isSyncing)}
                icon={<RefreshCw className="h-4 w-4" />}
                onClick={() => void handleSyncNow()}
              >
                همگام‌سازی الان
              </Button>
            )}
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-[14px] border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-3.5">
          <div className="text-[12px] text-[var(--app-text-muted)]">در صف ارسال</div>
          <div className="mt-1 text-[22px] font-semibold tabular-nums text-[var(--app-accent)]">
            {toPersianDigits(live?.pending ?? 0)}
          </div>
        </div>
        <div className="rounded-[14px] border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-3.5">
          <div className="text-[12px] text-[var(--app-text-muted)]">ارسال‌شده به سرور</div>
          <div className="mt-1 text-[22px] font-semibold tabular-nums text-[var(--app-success)]">
            {toPersianDigits(live?.synced ?? 0)}
          </div>
        </div>
        <div className="rounded-[14px] border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-3.5">
          <div className="text-[12px] text-[var(--app-text-muted)]">دریافت‌شده از سرور</div>
          <div className="mt-1 text-[22px] font-semibold tabular-nums text-[var(--app-text)]">
            {toPersianDigits(live?.applied ?? 0)}
          </div>
        </div>
        <div className="rounded-[14px] border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-3.5">
          <div className="text-[12px] text-[var(--app-text-muted)]">خطا در ارسال</div>
          <div className="mt-1 text-[22px] font-semibold tabular-nums text-[var(--app-danger)]">
            {toPersianDigits(live?.failed ?? 0)}
          </div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--app-text-muted)]">
        <span>
          آخرین همگام‌سازی موفق:{' '}
          {live?.lastSyncOkAt ? formatJalali(live.lastSyncOkAt, true) : 'هنوز انجام نشده'}
        </span>
        {live?.lastError && (
          <span className="text-[var(--app-danger)]">{live.lastError}</span>
        )}
      </div>
    </Card>
  );
}

export function SyncManagementPanel() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';

  // Simple Sync Status (all users)
  const [status, setStatus] = useState<SyncStatusSummary | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [processing, setProcessing] = useState(false);

  // Advanced Sync Management (admin only)
  const [tab, setTab] = useState<AdvancedTab>('requests');

  // Requests state
  const [requests, setRequests] = useState<SyncRequestRecord[]>([]);
  const [reqTotal, setReqTotal] = useState(0);
  const [reqTotalPages, setReqTotalPages] = useState(1);
  const [reqPage, setReqPage] = useState(1);
  const [reqStatusFilter, setReqStatusFilter] = useState<string>('');
  const [reqSearch, setReqSearch] = useState('');
  const [reqLoading, setReqLoading] = useState(false);
  const [selectedReq, setSelectedReq] = useState<SyncRequestRecord | null>(null);

  // Batches state
  const [batches, setBatches] = useState<SyncBatchRecord[]>([]);
  const [batchTotal, setBatchTotal] = useState(0);
  const [batchTotalPages, setBatchTotalPages] = useState(1);
  const [batchPage, setBatchPage] = useState(1);
  const [batchLoading, setBatchLoading] = useState(false);
  const [selectedBatchDetail, setSelectedBatchDetail] = useState<SyncBatchDetailResponse | null>(null);

  // Change History state
  const [history, setHistory] = useState<SyncChangeHistoryRecord[]>([]);
  const [histTotal, setHistTotal] = useState(0);
  const [histTotalPages, setHistTotalPages] = useState(1);
  const [histPage, setHistPage] = useState(1);
  const [histLoading, setHistLoading] = useState(false);
  const [selectedHistory, setSelectedHistory] = useState<SyncChangeHistoryRecord | null>(null);
  const [undoConfirm, setUndoConfirm] = useState<SyncChangeHistoryRecord | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);

  // Restore Points state
  const [restorePoints, setRestorePoints] = useState<SyncRestorePointRecord[]>([]);
  const [rpLoading, setRpLoading] = useState(false);
  const [rpBusyId, setRpBusyId] = useState<string | null>(null);
  const [createRpOpen, setCreateRpOpen] = useState(false);
  const [rpNote, setRpNote] = useState('');
  const [restoreConfirm, setRestoreConfirm] = useState<SyncRestorePointRecord | null>(null);
  const [restoring, setRestoring] = useState(false);

  // Logs state
  const [logs, setLogs] = useState<SyncLogRecord[]>([]);
  const [logTotal, setLogTotal] = useState(0);
  const [logTotalPages, setLogTotalPages] = useState(1);
  const [logPage, setLogPage] = useState(1);
  const [logLevel, setLogLevel] = useState<string>('');
  const [logSearch, setLogSearch] = useState('');
  const [logLoading, setLogLoading] = useState(false);
  const [selectedLog, setSelectedLog] = useState<SyncLogRecord | null>(null);

  // Real Enqueue CREATE_PRODUCT Modal (admin)
  const [enqueueOpen, setEnqueueOpen] = useState(false);
  const [enqueueSku, setEnqueueSku] = useState('');
  const [enqueueName, setEnqueueName] = useState('');
  const [enqueueBarcode, setEnqueueBarcode] = useState('');
  const [enqueuePrice, setEnqueuePrice] = useState('0');
  const [enqueueUuid, setEnqueueUuid] = useState('');
  const [enqueueBusy, setEnqueueBusy] = useState(false);

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const res = await apiGet('/api/sync/status');
      setStatus(res);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت وضعیت همگام‌سازی ناموفق بود.');
    } finally {
      setStatusLoading(false);
    }
  }, []);

  const loadRequests = useCallback(async () => {
    if (!isAdmin) return;
    setReqLoading(true);
    try {
      const qs = buildQueryString({
        page: reqPage,
        pageSize: 20,
        status: reqStatusFilter,
        search: reqSearch,
      });
      const res = await apiRequest<PaginatedResult<SyncRequestRecord>>(`/api/sync/requests${qs}`);
      setRequests(res.items);
      setReqTotal(res.total);
      setReqTotalPages(res.totalPages);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت فهرست درخواست‌ها ناموفق بود.');
    } finally {
      setReqLoading(false);
    }
  }, [isAdmin, reqPage, reqStatusFilter, reqSearch]);

  const loadBatches = useCallback(async () => {
    if (!isAdmin) return;
    setBatchLoading(true);
    try {
      const qs = buildQueryString({ page: batchPage, pageSize: 20 });
      const res = await apiRequest<PaginatedResult<SyncBatchRecord>>(`/api/sync/batches${qs}`);
      setBatches(res.items);
      setBatchTotal(res.total);
      setBatchTotalPages(res.totalPages);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت دسته‌های همگام‌سازی ناموفق بود.');
    } finally {
      setBatchLoading(false);
    }
  }, [isAdmin, batchPage]);

  const loadHistory = useCallback(async () => {
    if (!isAdmin) return;
    setHistLoading(true);
    try {
      const qs = buildQueryString({ page: histPage, pageSize: 20 });
      const res = await apiRequest<PaginatedResult<SyncChangeHistoryRecord>>(`/api/sync/history${qs}`);
      setHistory(res.items);
      setHistTotal(res.total);
      setHistTotalPages(res.totalPages);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت تاریخچه تغییرات ناموفق بود.');
    } finally {
      setHistLoading(false);
    }
  }, [isAdmin, histPage]);

  const loadRestorePoints = useCallback(async () => {
    if (!isAdmin) return;
    setRpLoading(true);
    try {
      const res = await apiGet('/api/sync/restore-points');
      setRestorePoints(res.items);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت فهرست نقاط بازیابی ناموفق بود.');
    } finally {
      setRpLoading(false);
    }
  }, [isAdmin]);

  const loadLogs = useCallback(async () => {
    if (!isAdmin) return;
    setLogLoading(true);
    try {
      const qs = buildQueryString({
        page: logPage,
        pageSize: 30,
        level: logLevel,
        search: logSearch,
      });
      const res = await apiRequest<PaginatedResult<SyncLogRecord>>(`/api/sync/logs${qs}`);
      setLogs(res.items);
      setLogTotal(res.total);
      setLogTotalPages(res.totalPages);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت گزارش‌های سیستم ناموفق بود.');
    } finally {
      setLogLoading(false);
    }
  }, [isAdmin, logPage, logLevel, logSearch]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (!isAdmin) return;
    if (tab === 'requests') void loadRequests();
    else if (tab === 'batches') void loadBatches();
    else if (tab === 'history') void loadHistory();
    else if (tab === 'restorePoints') void loadRestorePoints();
    else if (tab === 'logs') void loadLogs();
  }, [isAdmin, tab, loadRequests, loadBatches, loadHistory, loadRestorePoints, loadLogs]);

  const refreshActiveTab = useCallback(() => {
    void loadStatus();
    if (!isAdmin) return;
    if (tab === 'requests') void loadRequests();
    else if (tab === 'batches') void loadBatches();
    else if (tab === 'history') void loadHistory();
    else if (tab === 'restorePoints') void loadRestorePoints();
    else if (tab === 'logs') void loadLogs();
  }, [isAdmin, tab, loadStatus, loadRequests, loadBatches, loadHistory, loadRestorePoints, loadLogs]);

  const handleProcessPending = async () => {
    setProcessing(true);
    try {
      const res = await apiRequest<{
        processedCount: number;
        syncedCount: number;
        conflictCount: number;
        failedCount: number;
      }>('/api/sync/process', { method: 'POST', body: JSON.stringify({}) });
      if (res.processedCount === 0) {
        toast.info('درخواستی در صف انتظار وجود ندارد.');
      } else {
        toast.success(
          `پردازش انجام شد: ${toPersianDigits(res.syncedCount)} موفق، ${toPersianDigits(res.conflictCount)} تعارض، ${toPersianDigits(res.failedCount)} ناموفق.`
        );
      }
      refreshActiveTab();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'اجرای پردازش صف ناموفق بود.');
    } finally {
      setProcessing(false);
    }
  };

  const handleRetryRequest = async (id: string) => {
    try {
      const res = await apiRequest<{ request: SyncRequestRecord }>(`/api/sync/requests/${id}/retry`, {
        method: 'POST',
      });
      if (res.request.status === 'SYNCED') {
        toast.success('درخواست با موفقیت مجدداً اعمال شد.');
      } else if (res.request.status === 'CONFLICT') {
        toast.warning(res.request.errorMessage || 'درخواست مجدداً به تعارض خورد.');
      } else {
        toast.error(res.request.errorMessage || 'تلاش مجدد ناموفق بود.');
      }
      setSelectedReq(res.request);
      refreshActiveTab();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'تلاش مجدد ناموفق بود.');
    }
  };

  const handleOpenBatchDetail = async (id: string) => {
    try {
      const res = await apiRequest<SyncBatchDetailResponse>(`/api/sync/batches/${id}`);
      setSelectedBatchDetail(res);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت جزئیات دسته ناموفق بود.');
    }
  };

  const handleUndoChange = async () => {
    if (!undoConfirm) return;
    setUndoBusy(true);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>(
        `/api/sync/history/${undoConfirm.id}/undo`,
        { method: 'POST' }
      );
      toast.success(res.message);
      setUndoConfirm(null);
      refreshActiveTab();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'بازگردانی این تغییر امکان‌پذیر نیست.');
    } finally {
      setUndoBusy(false);
    }
  };

  const handleCreateRestorePoint = async () => {
    setRpBusyId('create');
    try {
      await apiRequest<SyncRestorePointRecord>('/api/sync/restore-points', {
        method: 'POST',
        body: JSON.stringify({ note: rpNote.trim() || 'نقطه بازیابی دستی توسط مدیر' }),
      });
      toast.success('نقطه بازیابی جدید با موفقیت ایجاد و سلامت آن تأیید شد.');
      setCreateRpOpen(false);
      setRpNote('');
      void loadRestorePoints();
      void loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ایجاد نقطه بازیابی ناموفق بود.');
    } finally {
      setRpBusyId(null);
    }
  };

  const handleVerifyRestorePoint = async (rp: SyncRestorePointRecord) => {
    setRpBusyId(rp.id);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>(
        `/api/sync/restore-points/${encodeURIComponent(rp.id)}/verify`,
        { method: 'POST' }
      );
      if (res.ok) toast.success(`فایل «${rp.filename}» سالم و قابل بازیابی است.`);
      else toast.error(res.message);
      void loadRestorePoints();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'بررسی سلامت فایل ناموفق بود.');
    } finally {
      setRpBusyId(null);
    }
  };

  const handleConfirmRestore = async () => {
    if (!restoreConfirm) return;
    setRestoring(true);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>(
        `/api/sync/restore-points/${encodeURIComponent(restoreConfirm.id)}/restore`,
        { method: 'POST' }
      );
      toast.success(res.message);
      setRestoreConfirm(null);
      refreshActiveTab();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'بازیابی دیتابیس ناموفق بود.');
    } finally {
      setRestoring(false);
    }
  };

  const handleEnqueueSubmit = async () => {
    setEnqueueBusy(true);
    try {
      const payload: Record<string, unknown> = {
        sku: enqueueSku.trim(),
        name: enqueueName.trim(),
        retailPriceRial: Math.max(0, Math.round(parseNumberInput(enqueuePrice) || 0)),
      };
      if (enqueueBarcode.trim()) {
        payload.barcodes = [{ barcode: enqueueBarcode.trim(), isPrimary: true, label: '' }];
      }
      const body: Record<string, unknown> = {
        operationType: 'CREATE_PRODUCT',
        source: 'admin-ui',
        payload,
      };
      if (enqueueUuid.trim()) {
        body.id = enqueueUuid.trim();
      }
      const res = await apiRequest<SyncEnqueueResult>('/api/sync/requests', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      if (res.duplicates > 0 && res.accepted === 0) {
        toast.info(res.items[0]?.message || 'درخواست تکراری بود و دوباره اجرا نشد.');
      } else {
        const p = res.processed;
        if (p && p.syncedCount > 0) toast.success('درخواست CREATE_PRODUCT با موفقیت ثبت و اعمال شد.');
        else if (p && p.conflictCount > 0) toast.warning('درخواست ثبت شد اما با تعارض (بارکد/SKU تکراری) مواجه شد.');
        else if (p && p.failedCount > 0) toast.error('درخواست ثبت شد اما به دلیل خطای اعتبارسنجی ناموفق بود.');
        else toast.success('درخواست در صف همگام‌سازی ثبت شد.');
      }
      setEnqueueOpen(false);
      setEnqueueSku('');
      setEnqueueName('');
      setEnqueueBarcode('');
      setEnqueuePrice('0');
      setEnqueueUuid('');
      refreshActiveTab();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ارسال درخواست ناموفق بود.');
    } finally {
      setEnqueueBusy(false);
    }
  };

  const requestColumns: ColumnDef<SyncRequestRecord>[] = [
    {
      key: 'id',
      header: 'شناسه (UUID)',
      render: (r) => (
        <span className="font-mono text-[12px] text-[var(--app-text-muted)]" dir="ltr" title={r.id}>
          {shortId(r.id)}
        </span>
      ),
    },
    {
      key: 'operationType',
      header: 'نوع عملیات',
      render: (r) => (
        <div>
          <div className="text-[13px] font-medium">
            {SYNC_OPERATION_LABELS[r.operationType] || r.operationType}
          </div>
          <div className="text-[11px] text-[var(--app-text-muted)]" dir="ltr">
            {r.operationType}
          </div>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'وضعیت',
      render: (r) => <Badge tone={REQUEST_STATUS_TONE[r.status]}>{SYNC_STATUS_LABELS[r.status]}</Badge>,
    },
    {
      key: 'attempts',
      header: 'تلاش',
      align: 'center',
      render: (r) => (
        <span className="tabular-nums text-[12px]">
          {toPersianDigits(r.attemptCount)} / {toPersianDigits(r.maxAttempts)}
        </span>
      ),
    },
    {
      key: 'createdAt',
      header: 'زمان ایجاد',
      render: (r) => <span className="tabular-nums text-[12px]">{formatJalali(r.createdAt, true)}</span>,
    },
    {
      key: 'errorMessage',
      header: 'پیام / نتیجه',
      render: (r) => (
        <div className="max-w-[240px] truncate text-[12px] text-[var(--app-text-muted)]" title={r.errorMessage || ''}>
          {r.errorMessage || (r.entityId ? `شناسه رکورد: ${r.entityId}` : '—')}
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'عملیات',
      align: 'left',
      render: (r) => (
        <div className="flex items-center justify-end gap-1.5">
          <Button
            size="sm"
            variant="glass"
            icon={<Eye className="h-3.5 w-3.5" />}
            onClick={() => setSelectedReq(r)}
            aria-label="جزئیات درخواست"
          />
          {(r.status === 'FAILED' || r.status === 'CONFLICT' || r.status === 'PENDING') && (
            <Button
              size="sm"
              variant="glass"
              icon={<RotateCcw className="h-3.5 w-3.5" />}
              onClick={() => void handleRetryRequest(r.id)}
            >
              تلاش مجدد
            </Button>
          )}
        </div>
      ),
    },
  ];

  const batchColumns: ColumnDef<SyncBatchRecord>[] = [
    {
      key: 'id',
      header: 'شناسه دسته',
      render: (b) => (
        <span className="font-mono text-[12px]" dir="ltr" title={b.id}>
          {shortId(b.id)}
        </span>
      ),
    },
    {
      key: 'source',
      header: 'منبع',
      render: (b) => <span className="text-[12px]">{b.source}</span>,
    },
    {
      key: 'status',
      header: 'وضعیت',
      render: (b) => <Badge tone={BATCH_STATUS_TONE[b.status]}>{SYNC_BATCH_STATUS_LABELS[b.status]}</Badge>,
    },
    {
      key: 'counts',
      header: 'آمار',
      render: (b) => (
        <div className="flex flex-wrap items-center gap-2 text-[12px] tabular-nums">
          <span>کل: {toPersianDigits(b.totalCount)}</span>
          <span className="text-[var(--app-success)]">موفق: {toPersianDigits(b.syncedCount)}</span>
          {b.conflictCount > 0 && (
            <span className="text-[var(--app-warning)]">تعارض: {toPersianDigits(b.conflictCount)}</span>
          )}
          {b.failedCount > 0 && (
            <span className="text-[var(--app-danger)]">خطا: {toPersianDigits(b.failedCount)}</span>
          )}
        </div>
      ),
    },
    {
      key: 'restorePoint',
      header: 'نقطه بازیابی',
      render: (b) =>
        b.restorePointId ? (
          <Badge tone="success">دارای Restore Point</Badge>
        ) : (
          <span className="text-[12px] text-[var(--app-text-muted)]">—</span>
        ),
    },
    {
      key: 'createdAt',
      header: 'تاریخ ایجاد',
      render: (b) => <span className="tabular-nums text-[12px]">{formatJalali(b.createdAt, true)}</span>,
    },
    {
      key: 'actions',
      header: 'جزئیات',
      align: 'left',
      render: (b) => (
        <Button size="sm" variant="glass" onClick={() => void handleOpenBatchDetail(b.id)}>
          مشاهده دسته
        </Button>
      ),
    },
  ];

  const historyColumns: ColumnDef<SyncChangeHistoryRecord>[] = [
    {
      key: 'id',
      header: '#',
      render: (h) => <span className="tabular-nums text-[12px]">{toPersianDigits(h.id)}</span>,
    },
    {
      key: 'operationType',
      header: 'عملیات',
      render: (h) => (
        <div>
          <div className="text-[13px] font-medium">
            {SYNC_OPERATION_LABELS[h.operationType] || h.operationType}
          </div>
          <div className="text-[11px] text-[var(--app-text-muted)]">
            {h.entityType} #{h.entityId || '—'}
          </div>
        </div>
      ),
    },
    {
      key: 'requestUuid',
      header: 'شناسه درخواست',
      render: (h) => (
        <span className="font-mono text-[12px] text-[var(--app-text-muted)]" dir="ltr">
          {shortId(h.requestUuid)}
        </span>
      ),
    },
    {
      key: 'state',
      header: 'وضعیت تغییر',
      render: (h) =>
        h.undoneAt ? (
          <Badge tone="neutral">بازگردانی شده</Badge>
        ) : (
          <Badge tone="success">اعمال شده</Badge>
        ),
    },
    {
      key: 'createdAt',
      header: 'زمان',
      render: (h) => <span className="tabular-nums text-[12px]">{formatJalali(h.createdAt, true)}</span>,
    },
    {
      key: 'actions',
      header: 'عملیات',
      align: 'left',
      render: (h) => (
        <div className="flex items-center justify-end gap-1.5">
          <Button
            size="sm"
            variant="glass"
            icon={<Eye className="h-3.5 w-3.5" />}
            onClick={() => setSelectedHistory(h)}
            aria-label="جزئیات تغییر"
          />
          {h.undoable && !h.undoneAt && (
            <Button
              size="sm"
              variant="glass"
              icon={<Undo2 className="h-3.5 w-3.5" />}
              onClick={() => setUndoConfirm(h)}
            >
              بازگردانی
            </Button>
          )}
        </div>
      ),
    },
  ];

  const restorePointColumns: ColumnDef<SyncRestorePointRecord>[] = [
    {
      key: 'filename',
      header: 'نام فایل پشتیبان',
      render: (rp) => (
        <div>
          <div className="font-mono text-[12px]" dir="ltr">{rp.filename}</div>
          {rp.note && <div className="text-[11px] text-[var(--app-text-muted)] mt-0.5">{rp.note}</div>}
        </div>
      ),
    },
    {
      key: 'kind',
      header: 'نوع',
      render: (rp) => (
        <Badge tone={rp.kind === 'restore-point' ? 'accent' : rp.kind === 'pre-restore' ? 'warning' : 'neutral'}>
          {BACKUP_KIND_LABELS[rp.kind]}
        </Badge>
      ),
    },
    {
      key: 'batchId',
      header: 'دسته',
      render: (rp) => (
        <span className="font-mono text-[12px] text-[var(--app-text-muted)]" dir="ltr">
          {shortId(rp.batchId)}
        </span>
      ),
    },
    {
      key: 'integrity',
      header: 'سلامت فایل',
      render: (rp) => {
        if (!rp.fileExists) return <Badge tone="neutral">پاک‌شده (نگهداری)</Badge>;
        if (rp.integrityStatus === 'ok') return <Badge tone="success">سالم</Badge>;
        if (rp.integrityStatus === 'failed') return <Badge tone="danger">نامعتبر</Badge>;
        return <Badge tone="neutral">بررسی‌نشده</Badge>;
      },
    },
    {
      key: 'size',
      header: 'حجم',
      render: (rp) => <span className="tabular-nums text-[12px]">{formatBytes(rp.sizeBytes)}</span>,
    },
    {
      key: 'createdAt',
      header: 'تاریخ ایجاد',
      render: (rp) => <span className="tabular-nums text-[12px]">{formatJalali(rp.createdAt, true)}</span>,
    },
    {
      key: 'actions',
      header: 'عملیات',
      align: 'left',
      render: (rp) =>
        rp.fileExists ? (
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <Button
              size="sm"
              variant="glass"
              icon={<ShieldCheck className="h-3.5 w-3.5" />}
              disabled={rpBusyId === rp.id}
              onClick={() => void handleVerifyRestorePoint(rp)}
            >
              بررسی سلامت
            </Button>
            <a
              href={`/api/sync/restore-points/${encodeURIComponent(rp.id)}/download`}
              aria-label="دانلود فایل پشتیبان"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[var(--app-border)] text-[var(--app-text)] hover:bg-[var(--app-pill-hover)]"
            >
              <Download className="h-3.5 w-3.5" />
            </a>
            <Button
              size="sm"
              variant="filled"
              destructive
              icon={<ArchiveRestore className="h-3.5 w-3.5" />}
              onClick={() => setRestoreConfirm(rp)}
            >
              بازیابی
            </Button>
          </div>
        ) : (
          <span className="text-[11px] text-[var(--app-text-muted)]">فایل حذف شده</span>
        ),
    },
  ];

  const logColumns: ColumnDef<SyncLogRecord>[] = [
    {
      key: 'createdAt',
      header: 'زمان',
      render: (l) => <span className="tabular-nums text-[12px]">{formatJalali(l.createdAt, true)}</span>,
    },
    {
      key: 'level',
      header: 'سطح',
      render: (l) => <Badge tone={LOG_LEVEL_TONE[l.level]}>{LOG_LEVEL_LABELS[l.level]}</Badge>,
    },
    {
      key: 'event',
      header: 'رویداد',
      render: (l) => <span className="font-mono text-[12px]" dir="ltr">{l.event}</span>,
    },
    {
      key: 'message',
      header: 'پیام',
      render: (l) => <span className="text-[12.5px]">{l.message}</span>,
    },
    {
      key: 'details',
      header: 'جزئیات',
      align: 'left',
      render: (l) =>
        l.detailsJson ? (
          <Button
            size="sm"
            variant="glass"
            icon={<Eye className="h-3.5 w-3.5" />}
            onClick={() => setSelectedLog(l)}
            aria-label="جزئیات گزارش"
          />
        ) : (
          <span className="text-[12px] text-[var(--app-text-muted)]">—</span>
        ),
    },
  ];

  return (
    <div className="space-y-6">
      {isAdmin && <LiveEventSyncCard />}
      {/* SECTION 1: Sync Status */}
      <Card>
        <CardHeader
          title="وضعیت کلی همگام‌سازی (Sync Status)"
          subtitle="نرم‌افزار فروشگاه به‌صورت مستقل و آفلاین کار می‌کند؛ خطا یا قطع ارتباط در همگام‌سازی، فروش و اطلاعات محلی را متوقف نمی‌کند."
          action={
            <div className="flex flex-wrap items-center gap-2">
              {status && (
                <Badge tone={HEALTH_TONE[status.health]}>
                  {SYNC_HEALTH_LABELS[status.health]}
                </Badge>
              )}
              <Button
                variant="glass"
                size="sm"
                icon={<RefreshCw className="h-4 w-4" />}
                onClick={refreshActiveTab}
                disabled={statusLoading}
              >
                بروزرسانی
              </Button>
              {isAdmin && (
                <Button
                  variant="filled"
                  size="sm"
                  loading={processing}
                  icon={<RefreshCw className="h-4 w-4" />}
                  onClick={() => void handleProcessPending()}
                >
                  پردازش صف انتظار
                </Button>
              )}
            </div>
          }
        />

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-[14px] border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-4">
            <div className="flex items-center gap-2 text-[12px] text-[var(--app-text-muted)]">
              <Clock className="h-4 w-4 text-[var(--app-accent)]" />
              <span>در انتظار پردازش</span>
            </div>
            <div className="mt-2 text-[26px] font-semibold tabular-nums">
              {toPersianDigits(status?.pendingCount ?? 0)}
            </div>
          </div>

          <div className="rounded-[14px] border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-4">
            <div className="flex items-center gap-2 text-[12px] text-[var(--app-text-muted)]">
              <CheckCircle2 className="h-4 w-4 text-[var(--app-success)]" />
              <span>عملیات موفق</span>
            </div>
            <div className="mt-2 text-[26px] font-semibold tabular-nums text-[var(--app-success)]">
              {toPersianDigits(status?.syncedCount ?? 0)}
            </div>
          </div>

          <div className="rounded-[14px] border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-4">
            <div className="flex items-center gap-2 text-[12px] text-[var(--app-text-muted)]">
              <AlertTriangle className="h-4 w-4 text-[var(--app-warning)]" />
              <span>دارای تعارض</span>
            </div>
            <div className="mt-2 text-[26px] font-semibold tabular-nums text-[var(--app-warning)]">
              {toPersianDigits(status?.conflictCount ?? 0)}
            </div>
          </div>

          <div className="rounded-[14px] border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-4">
            <div className="flex items-center gap-2 text-[12px] text-[var(--app-text-muted)]">
              <XCircle className="h-4 w-4 text-[var(--app-danger)]" />
              <span>عملیات ناموفق</span>
            </div>
            <div className="mt-2 text-[26px] font-semibold tabular-nums text-[var(--app-danger)]">
              {toPersianDigits(status?.failedCount ?? 0)}
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--app-divider)] pt-4 text-[13px] text-[var(--app-text-muted)]">
          <div>
            <span>آخرین همگام‌سازی موفق: </span>
            <strong className="text-[var(--app-text)] tabular-nums">
              {status?.lastSuccessfulSyncAt
                ? formatJalali(status.lastSuccessfulSyncAt, true)
                : 'هنوز ثبت نشده'}
            </strong>
          </div>
          <div>
            <span>وضعیت آخرین عملیات: </span>
            {status?.lastOperation ? (
              <Badge tone={REQUEST_STATUS_TONE[status.lastOperation.status]}>
                {SYNC_OPERATION_LABELS[status.lastOperation.operationType] ||
                  status.lastOperation.operationType}{' '}
                — {SYNC_STATUS_LABELS[status.lastOperation.status]}
              </Badge>
            ) : (
              <strong className="text-[var(--app-text)]">بدون عملیات</strong>
            )}
          </div>
        </div>
      </Card>

      {/* SECTION 2: Advanced Sync Management (ADMIN ONLY) */}
      {isAdmin && (
        <Card>
          <CardHeader
            title="مدیریت پیشرفته همگام‌سازی (Advanced Sync Management)"
            subtitle="این بخش مخصوص مدیر سامانه است. تاریخچه تغییرات، تعارض‌ها، دسته‌ها، نقاط بازیابی و گزارش‌ها در این قسمت قرار دارند."
            action={
              <Button
                variant="glass"
                size="sm"
                icon={<Plus className="h-4 w-4" />}
                onClick={() => setEnqueueOpen(true)}
              >
                ثبت درخواست ایجاد کالا
              </Button>
            }
          />

          <div className="mb-5 overflow-x-auto pb-1">
            <SegmentedControl
              value={tab}
              onValueChange={(v) => setTab(v as AdvancedTab)}
              items={[
                { value: 'requests', label: 'درخواست‌ها' },
                { value: 'batches', label: 'دسته‌ها (Batch)' },
                { value: 'history', label: 'تاریخچه تغییرات / Undo' },
                { value: 'restorePoints', label: 'نقاط بازیابی و پشتیبان' },
                { value: 'logs', label: 'گزارش‌ها و لاگ‌ها' },
              ]}
            />
          </div>

          {tab === 'requests' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <div className="w-full sm:w-56">
                  <GlassSelect
                    value={reqStatusFilter}
                    onValueChange={(val) => {
                      setReqStatusFilter(val);
                      setReqPage(1);
                    }}
                    placeholder="همه وضعیت‌ها"
                    items={[
                      { value: '', label: 'همه وضعیت‌ها' },
                      { value: 'PENDING', label: 'در انتظار پردازش' },
                      { value: 'PROCESSING', label: 'در حال پردازش' },
                      { value: 'SYNCED', label: 'اعمال شده' },
                      { value: 'CONFLICT', label: 'دارای تعارض' },
                      { value: 'FAILED', label: 'ناموفق' },
                    ]}
                  />
                </div>
                <div className="w-full sm:w-72">
                  <Input
                    value={reqSearch}
                    onValueChange={(val) => {
                      setReqSearch(val);
                      setReqPage(1);
                    }}
                    clearable
                    placeholder="جستجو در UUID، خطا یا محتوای درخواست..."
                  />
                </div>
              </div>
              <DataTable
                columns={requestColumns}
                rows={requests}
                rowKey={(r) => r.id}
                loading={reqLoading}
                page={reqPage}
                total={reqTotal}
                totalPages={reqTotalPages}
                onPageChange={setReqPage}
                emptyTitle="درخواست همگام‌سازی ثبت نشده است"
                emptyDescription="درخواست‌های دریافت‌شده از طریق صف همگام‌سازی به‌صورت خودکار در این لیست نمایش داده می‌شوند."
              />
            </div>
          )}

          {tab === 'batches' && (
            <DataTable
              columns={batchColumns}
              rows={batches}
              rowKey={(b) => b.id}
              loading={batchLoading}
              page={batchPage}
              total={batchTotal}
              totalPages={batchTotalPages}
              onPageChange={setBatchPage}
              emptyTitle="دسته‌ای ثبت نشده است"
              emptyDescription="هر بار که مجموعه‌ای از تغییرات دریافت می‌شود، پیش از اعمال آن یک Restore Point خودکار ساخته می‌شود."
            />
          )}

          {tab === 'history' && (
            <div className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-[12px] border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-3.5 text-[12.5px] text-[var(--app-text-muted)]">
                <History className="h-4 w-4 mt-0.5 shrink-0 text-[var(--app-accent)]" />
                <span>
                  <strong className="text-[var(--app-text)]">تاریخچه تغییرات / Undo:</strong>{' '}
                  معکوس‌سازی یک تغییر مشخص (مثلاً حذف کالایی که از طریق همگام‌سازی ایجاد شده) بدون بازگرداندن کل دیتابیس. برای بازگشت کامل کل فروشگاه به یک زمان مشخص از تب «نقاط بازیابی و پشتیبان» استفاده کنید.
                </span>
              </div>
              <DataTable
                columns={historyColumns}
                rows={history}
                rowKey={(h) => h.id}
                loading={histLoading}
                page={histPage}
                total={histTotal}
                totalPages={histTotalPages}
                onPageChange={setHistPage}
                emptyTitle="تغییری ثبت نشده است"
                emptyDescription="پس از اعمال موفق درخواست‌های همگام‌سازی، تاریخچه و امکان بازگردانی تکی در اینجا ثبت می‌شود."
              />
            </div>
          )}

          {tab === 'restorePoints' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-3.5">
                <div className="flex items-start gap-2.5 text-[12.5px] text-[var(--app-text-muted)] max-w-2xl">
                  <Layers className="h-4 w-4 mt-0.5 shrink-0 text-[var(--app-warning)]" />
                  <span>
                    <strong className="text-[var(--app-text)]">بازیابی دیتابیس (Database Restore):</strong>{' '}
                    کل دیتابیس فروشگاه را به زمان انتخاب‌شده برمی‌گرداند. پیش از هر بازیابی، یک پشتیبان ایمنی (pre-restore) از وضعیت فعلی ذخیره می‌شود.
                  </span>
                </div>
                <Button
                  variant="filled"
                  size="sm"
                  icon={<Plus className="h-4 w-4" />}
                  onClick={() => setCreateRpOpen(true)}
                >
                  ایجاد نقطه بازیابی دستی
                </Button>
              </div>
              <DataTable
                columns={restorePointColumns}
                rows={restorePoints}
                rowKey={(rp) => rp.id}
                loading={rpLoading}
                emptyTitle="نقطه بازیابی یافت نشد"
                emptyDescription="پیش از اجرای هر دسته همگام‌سازی، یک نقطه بازیابی به‌صورت خودکار ایجاد می‌شود."
              />
            </div>
          )}

          {tab === 'logs' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <div className="w-full sm:w-44">
                  <GlassSelect
                    value={logLevel}
                    onValueChange={(v) => {
                      setLogLevel(v);
                      setLogPage(1);
                    }}
                    placeholder="همه سطوح"
                    items={[
                      { value: '', label: 'همه سطوح' },
                      { value: 'info', label: 'اطلاع' },
                      { value: 'warn', label: 'هشدار' },
                      { value: 'error', label: 'خطا' },
                    ]}
                  />
                </div>
                <div className="w-full sm:w-72">
                  <Input
                    value={logSearch}
                    onValueChange={(val) => {
                      setLogSearch(val);
                      setLogPage(1);
                    }}
                    clearable
                    placeholder="جستجو در رویداد یا پیام..."
                  />
                </div>
              </div>
              <DataTable
                columns={logColumns}
                rows={logs}
                rowKey={(l) => l.id}
                loading={logLoading}
                page={logPage}
                total={logTotal}
                totalPages={logTotalPages}
                onPageChange={setLogPage}
                emptyTitle="لاگی ثبت نشده است"
                emptyDescription="تمام عملیات همگام‌سازی، تعارض‌ها، پشتیبان‌گیری و بازیابی در اینجا ثبت می‌شوند."
              />
            </div>
          )}
        </Card>
      )}

      {/* Request Detail Modal */}
      <Modal
        open={Boolean(selectedReq)}
        onOpenChange={(open) => !open && setSelectedReq(null)}
        title="جزئیات درخواست همگام‌سازی"
        footer={
          <div className="flex items-center justify-end gap-2">
            {selectedReq && (selectedReq.status === 'FAILED' || selectedReq.status === 'CONFLICT' || selectedReq.status === 'PENDING') && (
              <Button
                variant="filled"
                icon={<RotateCcw className="h-4 w-4" />}
                onClick={() => void handleRetryRequest(selectedReq.id)}
              >
                تلاش مجدد
              </Button>
            )}
            <Button variant="glass" onClick={() => setSelectedReq(null)}>بستن</Button>
          </div>
        }
      >
        {selectedReq && (
          <div className="w-full max-w-2xl space-y-4 text-[13px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[12px]" dir="ltr">{selectedReq.id}</span>
              <Badge tone={REQUEST_STATUS_TONE[selectedReq.status]}>
                {SYNC_STATUS_LABELS[selectedReq.status]}
              </Badge>
            </div>
            {selectedReq.errorMessage && (
              <div className="rounded-[10px] border border-[var(--app-danger)]/30 bg-[var(--app-danger-bg)] p-3 text-[var(--app-danger)]">
                <div className="font-semibold text-[12px] mb-1">
                  خطا / تعارض {selectedReq.errorCode ? `(${selectedReq.errorCode})` : ''}
                </div>
                <div>{selectedReq.errorMessage}</div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2 text-[12px] text-[var(--app-text-muted)]">
              <div>عملیات: <strong className="text-[var(--app-text)]">{selectedReq.operationType}</strong></div>
              <div>منبع: <strong className="text-[var(--app-text)]">{selectedReq.source}</strong></div>
              <div>تعداد تلاش: <strong className="text-[var(--app-text)] tabular-nums">{toPersianDigits(selectedReq.attemptCount)} / {toPersianDigits(selectedReq.maxAttempts)}</strong></div>
              <div>شناسه رکورد: <strong className="text-[var(--app-text)]">{selectedReq.entityId || '—'}</strong></div>
              <div>ایجاد: <strong className="text-[var(--app-text)] tabular-nums">{formatJalali(selectedReq.createdAt, true)}</strong></div>
              <div>پردازش: <strong className="text-[var(--app-text)] tabular-nums">{selectedReq.processedAt ? formatJalali(selectedReq.processedAt, true) : '—'}</strong></div>
            </div>
            <div>
              <div className="mb-1 text-[12px] font-medium">داده ورودی (Payload)</div>
              <pre className="max-h-48 overflow-auto rounded-[10px] bg-[var(--app-surface-subtle)] p-3 text-[11.5px] font-mono" dir="ltr">
                {prettyJson(selectedReq.payloadJson)}
              </pre>
            </div>
            {selectedReq.conflictDetailsJson && (
              <div>
                <div className="mb-1 text-[12px] font-medium text-[var(--app-warning)]">جزئیات تعارض (Conflict)</div>
                <pre className="max-h-36 overflow-auto rounded-[10px] bg-[var(--app-surface-subtle)] p-3 text-[11.5px] font-mono" dir="ltr">
                  {prettyJson(selectedReq.conflictDetailsJson)}
                </pre>
              </div>
            )}
            {selectedReq.resultJson && (
              <div>
                <div className="mb-1 text-[12px] font-medium text-[var(--app-success)]">نتیجه عملیات</div>
                <pre className="max-h-36 overflow-auto rounded-[10px] bg-[var(--app-surface-subtle)] p-3 text-[11.5px] font-mono" dir="ltr">
                  {prettyJson(selectedReq.resultJson)}
                </pre>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Batch Detail Modal */}
      <Modal
        open={Boolean(selectedBatchDetail)}
        onOpenChange={(open) => !open && setSelectedBatchDetail(null)}
        title="جزئیات دسته همگام‌سازی (Batch)"
        footer={<Button variant="glass" onClick={() => setSelectedBatchDetail(null)}>بستن</Button>}
      >
        {selectedBatchDetail && (
          <div className="w-full max-w-xl space-y-4 text-[13px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[12px]" dir="ltr">{selectedBatchDetail.batch.id}</span>
              <Badge tone={BATCH_STATUS_TONE[selectedBatchDetail.batch.status]}>
                {SYNC_BATCH_STATUS_LABELS[selectedBatchDetail.batch.status]}
              </Badge>
            </div>
            <div className="rounded-[10px] border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-3 text-[12px]">
              <div className="font-medium mb-1">نقطه بازیابی پیش از اعمال این دسته:</div>
              {selectedBatchDetail.restorePoint ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono" dir="ltr">{selectedBatchDetail.restorePoint.filename}</span>
                  <Badge tone={selectedBatchDetail.restorePoint.integrityStatus === 'ok' ? 'success' : 'warning'}>
                    {selectedBatchDetail.restorePoint.fileExists ? 'موجود' : 'حذف‌شده'}
                  </Badge>
                </div>
              ) : (
                <span className="text-[var(--app-text-muted)]">ثبت نشده</span>
              )}
            </div>
            <div className="max-h-64 overflow-y-auto divide-y divide-[var(--app-divider)] rounded-[10px] border border-[var(--app-border)]">
              {selectedBatchDetail.requests.map((r) => (
                <div key={r.id} className="flex items-center justify-between gap-3 p-2.5 text-[12px]">
                  <div className="min-w-0">
                    <div className="font-medium">{SYNC_OPERATION_LABELS[r.operationType] || r.operationType}</div>
                    <div className="font-mono text-[11px] text-[var(--app-text-muted)]" dir="ltr">{shortId(r.id)}</div>
                  </div>
                  <Badge tone={REQUEST_STATUS_TONE[r.status]}>{SYNC_STATUS_LABELS[r.status]}</Badge>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>

      {/* Change History Diff Modal */}
      <Modal
        open={Boolean(selectedHistory)}
        onOpenChange={(open) => !open && setSelectedHistory(null)}
        title="جزئیات تاریخچه تغییر"
        footer={
          <div className="flex justify-end gap-2">
            {selectedHistory && selectedHistory.undoable && !selectedHistory.undoneAt && (
              <Button
                variant="glass"
                icon={<Undo2 className="h-4 w-4" />}
                onClick={() => {
                  setUndoConfirm(selectedHistory);
                  setSelectedHistory(null);
                }}
              >
                بازگردانی این تغییر
              </Button>
            )}
            <Button variant="glass" onClick={() => setSelectedHistory(null)}>بستن</Button>
          </div>
        }
      >
        {selectedHistory && (
          <div className="w-full max-w-2xl space-y-4 text-[13px]">
            <div className="grid grid-cols-2 gap-2 text-[12px]">
              <div>عملیات: <strong>{SYNC_OPERATION_LABELS[selectedHistory.operationType] || selectedHistory.operationType}</strong></div>
              <div>نسخه رکورد: <strong className="tabular-nums">{selectedHistory.recordVersion ?? '—'}</strong></div>
            </div>
            <div>
              <div className="mb-1 text-[12px] font-medium">وضعیت قبلی (Before)</div>
              <pre className="max-h-32 overflow-auto rounded-[10px] bg-[var(--app-surface-subtle)] p-3 text-[11.5px] font-mono" dir="ltr">
                {prettyJson(selectedHistory.beforeJson)}
              </pre>
            </div>
            <div>
              <div className="mb-1 text-[12px] font-medium">وضعیت جدید (After)</div>
              <pre className="max-h-48 overflow-auto rounded-[10px] bg-[var(--app-surface-subtle)] p-3 text-[11.5px] font-mono" dir="ltr">
                {prettyJson(selectedHistory.afterJson)}
              </pre>
            </div>
          </div>
        )}
      </Modal>

      {/* Undo Single Change Confirmation */}
      <Modal
        open={Boolean(undoConfirm)}
        onOpenChange={(open) => !open && setUndoConfirm(null)}
        title="تأیید بازگردانی یک تغییر (Undo)"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="glass" onClick={() => setUndoConfirm(null)}>انصراف</Button>
            <Button variant="filled" loading={undoBusy} onClick={() => void handleUndoChange()}>
              تأیید و بازگردانی
            </Button>
          </div>
        }
      >
        <p className="max-w-md text-[13px] leading-6 text-[var(--app-text-muted)]">
          آیا از معکوس‌سازی تغییر شماره{' '}
          <strong className="text-[var(--app-text)]">{undoConfirm ? toPersianDigits(undoConfirm.id) : ''}</strong>{' '}
          مطمئن هستید؟ اگر کالا در فاکتور یا گردش انبار استفاده شده باشد، سیستم برای جلوگیری از خراب شدن داده‌ها اجازه حذف آن را نخواهد داد.
        </p>
      </Modal>

      {/* Create Manual Restore Point Modal */}
      <Modal
        open={createRpOpen}
        onOpenChange={setCreateRpOpen}
        title="ایجاد نقطه بازیابی دستی"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="glass" onClick={() => setCreateRpOpen(false)}>انصراف</Button>
            <Button
              variant="filled"
              loading={rpBusyId === 'create'}
              onClick={() => void handleCreateRestorePoint()}
            >
              ایجاد نقطه بازیابی
            </Button>
          </div>
        }
      >
        <div className="w-full max-w-md space-y-2">
          <label className="block text-[12.5px] font-medium text-[var(--app-text)]">
            توضیح / یادداشت
          </label>
          <Input
            value={rpNote}
            onValueChange={setRpNote}
            placeholder="مثلاً: پیش از ورود دسته‌ای کالاها"
          />
        </div>
      </Modal>

      {/* Restore Database Warning Modal */}
      <Modal
        open={Boolean(restoreConfirm)}
        onOpenChange={(open) => !open && setRestoreConfirm(null)}
        title="هشدار مهم: بازیابی کامل دیتابیس"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="glass" onClick={() => setRestoreConfirm(null)}>انصراف</Button>
            <Button
              variant="filled"
              destructive
              loading={restoring}
              onClick={() => void handleConfirmRestore()}
            >
              تأیید و بازیابی دیتابیس
            </Button>
          </div>
        }
      >
        {restoreConfirm && (
          <div className="max-w-lg space-y-4 text-[13px]">
            <div className="rounded-[12px] border border-[var(--app-danger)]/40 bg-[var(--app-danger-bg)] p-3.5 text-[var(--app-danger)]">
              <div className="flex items-center gap-2 font-semibold mb-1.5">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>اثر بازگشت به نسخه قدیمی</span>
              </div>
              <p className="leading-6">
                با ادامه این عملیات، تمام اطلاعات فعلی فروشگاه (شامل فاکتورها، کالاها و تغییرات ثبت‌شده پس از تاریخ{' '}
                <strong>{formatJalali(restoreConfirm.createdAt, true)}</strong>) به وضعیت فایل زیر بازگردانده می‌شود:
              </p>
              <div className="mt-2 font-mono text-[12px] font-medium" dir="ltr">
                {restoreConfirm.filename}
              </div>
            </div>
            <p className="text-[12.5px] text-[var(--app-text-muted)]">
              برای اطمینان کامل، سیستم پیش از بازیابی به‌صورت خودکار یک پشتیبان ایمنی (pre-restore) از وضعیت فعلی ذخیره می‌کند تا در صورت نیاز بتوانید دوباره به حالت فعلی برگردید.
            </p>
          </div>
        )}
      </Modal>

      {/* Log Detail Modal */}
      <Modal
        open={Boolean(selectedLog)}
        onOpenChange={(open) => !open && setSelectedLog(null)}
        title="جزئیات گزارش عملیات"
        footer={<Button variant="glass" onClick={() => setSelectedLog(null)}>بستن</Button>}
      >
        {selectedLog && (
          <div className="w-full max-w-xl space-y-3 text-[13px]">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-[var(--app-text-muted)]" />
              <span className="font-mono text-[12px]" dir="ltr">{selectedLog.event}</span>
            </div>
            <p>{selectedLog.message}</p>
            <pre className="max-h-60 overflow-auto rounded-[10px] bg-[var(--app-surface-subtle)] p-3 text-[11.5px] font-mono" dir="ltr">
              {prettyJson(selectedLog.detailsJson)}
            </pre>
          </div>
        )}
      </Modal>

      {/* Real Enqueue CREATE_PRODUCT Modal */}
      <Modal
        open={enqueueOpen}
        onOpenChange={setEnqueueOpen}
        title="ارسال درخواست جدید CREATE_PRODUCT به صف همگام‌سازی"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="glass" onClick={() => setEnqueueOpen(false)}>انصراف</Button>
            <Button
              variant="filled"
              loading={enqueueBusy}
              onClick={() => void handleEnqueueSubmit()}
            >
              ارسال و پردازش خودکار
            </Button>
          </div>
        }
      >
        <div className="w-full max-w-md space-y-3.5">
          <div className="space-y-1">
            <label className="block text-[12.5px] font-medium">کد داخلی کالا (SKU)</label>
            <Input
              value={enqueueSku}
              onValueChange={setEnqueueSku}
              placeholder="مثلاً: SYNC-1001"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-[12.5px] font-medium">نام کالا</label>
            <Input
              value={enqueueName}
              onValueChange={setEnqueueName}
              placeholder="مثلاً: اجاق گاز صفحه‌ای اخوان"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-[12.5px] font-medium">بارکد (اختیاری)</label>
            <Input
              value={enqueueBarcode}
              onValueChange={setEnqueueBarcode}
              placeholder="6260000000001"
              dir="ltr"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-[12.5px] font-medium">قیمت مصرف‌کننده (ریال)</label>
            <PriceInput
              value={enqueuePrice}
              onValueChange={setEnqueuePrice}
            />
          </div>
          <div className="space-y-1">
            <label className="block text-[12.5px] font-medium">شناسه UUID اختیاری (برای تست جلوگیری از تکرار)</label>
            <Input
              value={enqueueUuid}
              onValueChange={setEnqueueUuid}
              placeholder="خالی بگذارید تا خودکار تولید شود"
              dir="ltr"
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}

export function SyncPage() {
  return (
    <AppLayout
      title="مدیریت همگام‌سازی (Sync Management)"
      subtitle="وضعیت خودکار دریافت و اعمال تغییرات، نقاط بازیابی و تاریخچه عملیات فروشگاه"
    >
      <SyncManagementPanel />
    </AppLayout>
  );
}

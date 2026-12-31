import { useCallback, useEffect, useState } from 'react';
import { PriceInput } from '../components/ui/PriceInput.tsx';
import {
  Button,
  Input,
  Menu,
  Modal,
  SearchField,
  SegmentedControl,
  Sheet,
} from 'glisse';
import {
  FileSpreadsheet,
  History,
  MessageSquare,
  Plus,
  Printer,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { AppLayout } from '../components/layout/AppLayout.tsx';
import { Card } from '../components/ui/Card.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { CollapsibleDetails } from '../components/ui/CollapsibleDetails.tsx';
import { DataTable, type ColumnDef } from '../components/ui/DataTable.tsx';
import { GlassSelect } from '../components/ui/GlassSelect.tsx';
import { PartySearchSelect } from '../components/ui/EntitySearchSelect.tsx';
import { JalaliDatePicker } from '../components/ui/JalaliDatePicker.tsx';
import { PrintDocument, triggerDocumentPrint } from '../components/ui/PrintDocument.tsx';
import { Textarea } from '../components/ui/Textarea.tsx';
import { apiGet, apiRequest, buildQueryString } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { formatMoney, formatNumber, parseNumberInput } from '../../../shared/normalize.ts';
import { formatJalali, todayIsoDate } from '../../../shared/jalali.ts';
import {
  CHECK_STATUS_LABELS,
  type CashBankAccount,
  type CheckDirection,
  type CheckRecord,
  type CheckStatus,
  type PaginatedResult,
} from '../../../shared/types.ts';

const TRANSITIONS_BY_DIR_STATUS: Record<CheckStatus, CheckStatus[]> = {
  received: ['deposited', 'cashed', 'bounced', 'endorsed', 'returned'],
  deposited: ['cashed', 'bounced', 'returned'],
  bounced: ['deposited', 'cashed', 'returned'],
  cashed: [],
  endorsed: [],
  returned: [],
  issued: ['cleared', 'bounced', 'cancelled'],
  cleared: [],
  cancelled: [],
};

function statusTone(s: CheckStatus): 'success' | 'warning' | 'danger' | 'accent' | 'neutral' {
  if (s === 'cashed' || s === 'cleared') return 'success';
  if (s === 'bounced') return 'danger';
  if (s === 'deposited' || s === 'endorsed') return 'accent';
  if (s === 'returned' || s === 'cancelled') return 'neutral';
  return 'warning';
}

export function ChecksPage() {
  const { settings, user, hasFeature } = useAuth();
  const smsOn = hasFeature('smsReminders');
  const currency = settings.displayCurrency;
  const divisor = currency === 'toman' ? 10 : 1;
  const unitLabel = currency === 'toman' ? 'تومان' : 'ریال';
  const canTransition = user && ['admin', 'accountant'].includes(user.role);

  const [direction, setDirection] = useState<CheckDirection>('receivable');
  const [statusFilter, setStatusFilter] = useState('');
  const [fromDueDate, setFromDueDate] = useState('');
  const [toDueDate, setToDueDate] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<CheckRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [printRows, setPrintRows] = useState<CheckRecord[]>([]);
  const [printTotalRial, setPrintTotalRial] = useState(0);
  const [printing, setPrinting] = useState(false);

  const [accounts, setAccounts] = useState<CashBankAccount[]>([]);

  // Create check modal
  const [createOpen, setCreateOpen] = useState(false);
  const [chkNo, setChkNo] = useState('');
  const [sayadId, setSayadId] = useState('');
  const [bankName, setBankName] = useState('');
  const [branch, setBranch] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [partyId, setPartyId] = useState('');
  const [amount, setAmount] = useState('');
  const [issueDate, setIssueDate] = useState(todayIsoDate());
  const [dueDate, setDueDate] = useState(todayIsoDate());
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  // Transition modal
  const [trCheck, setTrCheck] = useState<CheckRecord | null>(null);
  const [trStatus, setTrStatus] = useState<CheckStatus>('cashed');
  const [trAccountId, setTrAccountId] = useState('');
  const [trEndorsedPartyId, setTrEndorsedPartyId] = useState('');
  const [trDate, setTrDate] = useState(todayIsoDate());
  const [trNote, setTrNote] = useState('');
  const [savingTr, setSavingTr] = useState(false);

  // History sheet
  const [historyCheck, setHistoryCheck] = useState<CheckRecord | null>(null);

  const buildFilterQuery = useCallback(() => {
    return buildQueryString({
      direction,
      status: statusFilter || undefined,
      fromDueDate: fromDueDate || undefined,
      toDueDate: toDueDate || undefined,
      search: search.trim() || undefined,
    });
  }, [direction, statusFilter, fromDueDate, toDueDate, search]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = buildQueryString({
        direction,
        status: statusFilter || undefined,
        fromDueDate: fromDueDate || undefined,
        toDueDate: toDueDate || undefined,
        search: search.trim() || undefined,
        page,
        pageSize: 20,
      });
      const res = await apiRequest<PaginatedResult<CheckRecord>>(`/api/checks${qs}`);
      setRows(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت فهرست چک‌ها ناموفق بود.');
    } finally {
      setLoading(false);
    }
  }, [direction, statusFilter, fromDueDate, toDueDate, search, page]);

  const handleExportExcel = () => {
    const qs = buildFilterQuery();
    window.location.assign(`/api/checks/export${qs}`);
  };

  const handlePrint = async () => {
    setPrinting(true);
    try {
      const qs = buildFilterQuery();
      const res = await apiGet(`/api/checks/print-data${qs}`);
      setPrintRows(res.items);
      setPrintTotalRial(res.totalAmountRial);
      if (res.items.length === 0) {
        toast.warning('چکی با فیلترهای فعلی برای چاپ یافت نشد.');
        return;
      }
      window.requestAnimationFrame(() => {
        triggerDocumentPrint();
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'آماده‌سازی نسخه چاپ چک‌ها ناموفق بود.');
    } finally {
      setPrinting(false);
    }
  };

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    apiGet('/api/treasury/accounts?activeOnly=true')
      .then((a) => setAccounts(a.items))
      .catch(() => {});
  }, []);

  const openCreate = () => {
    setChkNo('');
    setSayadId('');
    setBankName('');
    setBranch('');
    setOwnerName('');
    setPartyId('');
    setAmount('');
    setIssueDate(todayIsoDate());
    setDueDate(todayIsoDate());
    setNote('');
    setCreateOpen(true);
  };

  const handleCreate = async () => {
    const amtRial = Math.round((parseNumberInput(amount) || 0) * divisor);
    if (!chkNo.trim() || !bankName.trim() || amtRial <= 0) {
      toast.error('شماره چک، نام بانک و مبلغ معتبر را وارد کنید.');
      return;
    }
    setSaving(true);
    try {
      await apiRequest('/api/checks', {
        method: 'POST',
        body: JSON.stringify({
          direction,
          checkNumber: chkNo,
          sayadId,
          bankName,
          branch,
          ownerName,
          partyId: partyId ? Number(partyId) : null,
          amountRial: amtRial,
          issueDate,
          dueDate,
          note,
        }),
      });
      toast.success(direction === 'receivable' ? 'چک دریافتی ثبت شد.' : 'چک صادره ثبت شد.');
      setCreateOpen(false);
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ثبت چک ناموفق بود.');
    } finally {
      setSaving(false);
    }
  };

  const openTransition = (chk: CheckRecord, target: CheckStatus) => {
    setTrCheck(chk);
    setTrStatus(target);
    const defaultBank = accounts.find((a) => a.type === 'bank') || accounts[0];
    setTrAccountId(
      chk.depositedCashBankId
        ? String(chk.depositedCashBankId)
        : chk.cashBankId
          ? String(chk.cashBankId)
          : defaultBank
            ? String(defaultBank.id)
            : ''
    );
    setTrEndorsedPartyId('');
    setTrDate(todayIsoDate());
    setTrNote('');
  };

  const handleTransition = async () => {
    if (!trCheck) return;
    setSavingTr(true);
    try {
      await apiRequest(`/api/checks/${trCheck.id}/transition`, {
        method: 'POST',
        body: JSON.stringify({
          toStatus: trStatus,
          cashBankId: ['deposited', 'cashed', 'cleared'].includes(trStatus) && trAccountId ? Number(trAccountId) : null,
          endorsedToPartyId: trStatus === 'endorsed' && trEndorsedPartyId ? Number(trEndorsedPartyId) : null,
          eventDate: trDate,
          note: trNote,
        }),
      });
      toast.success(`وضعیت چک به «${CHECK_STATUS_LABELS[trStatus]}» تغییر کرد.`);
      setTrCheck(null);
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'تغییر وضعیت چک ناموفق بود.');
    } finally {
      setSavingTr(false);
    }
  };

  const openHistory = async (id: number) => {
    try {
      const full = await apiRequest<CheckRecord>(`/api/checks/${id}`);
      setHistoryCheck(full);
    } catch {
      toast.error('دریافت سابقه چک ناموفق بود.');
    }
  };

  const handleSendSms = async (chk: CheckRecord) => {
    if (!chk.partyMobile) {
      toast.warning('شماره موبایل برای طرف حساب این چک ثبت نشده است.');
      return;
    }
    const isOverdue = chk.dueDate < todayIsoDate() || chk.status === 'bounced';
    try {
      await apiRequest('/api/reminders/sms/send', {
        method: 'POST',
        body: JSON.stringify({
          templateKey: isOverdue ? 'check_overdue' : 'check_due_soon',
          entityType: 'check',
          entityId: chk.id,
          recipientPhone: chk.partyMobile,
        }),
      });
      toast.success('یادآور پیامکی در گزارش پیامک‌ها ثبت شد.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ثبت پیامک یادآور ناموفق بود.');
    }
  };

  const columns: ColumnDef<CheckRecord>[] = [
    {
      key: 'dueDate',
      header: 'سررسید',
      render: (c) => {
        const overdue =
          c.dueDate < todayIsoDate() &&
          ['received', 'deposited', 'issued', 'bounced'].includes(c.status);
        return (
          <div className="text-[13px] tabular-nums">
            <div className={overdue ? 'font-bold text-[var(--app-danger)]' : 'font-medium'}>
              {formatJalali(c.dueDate, false)}
            </div>
            {overdue && <div className="text-[12px] text-[var(--app-danger)]">سررسید گذشته</div>}
          </div>
        );
      },
    },
    {
      key: 'info',
      header: 'شماره چک / بانک',
      render: (c) => (
        <div className="text-[14px]">
          <div className="font-semibold tabular-nums">چک {c.checkNumber} · {c.bankName}</div>
        </div>
      ),
    },
    {
      key: 'party',
      header: 'طرف حساب',
      render: (c) => (
        <div className="text-[14px]">
          <div>{c.partyName || c.ownerName || '—'}</div>
          {c.endorsedToPartyName && (
            <div className="text-[12px] text-[var(--app-accent)]">واگذار به: {c.endorsedToPartyName}</div>
          )}
        </div>
      ),
    },
    {
      key: 'amount',
      header: 'مبلغ / وضعیت',
      align: 'left',
      render: (c) => (
        <div className="flex flex-col items-end gap-1">
          <span className="text-[14px] font-bold tabular-nums">{formatMoney(c.amountRial, currency)}</span>
          <Badge tone={statusTone(c.status)}>{CHECK_STATUS_LABELS[c.status]}</Badge>
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'center',
      width: '56px',
      render: (c) => {
        const nexts = canTransition ? TRANSITIONS_BY_DIR_STATUS[c.status] || [] : [];
        const allowedNexts =
          c.direction === 'payable' && c.status === 'bounced'
            ? (['cleared', 'cancelled'] as CheckStatus[])
            : nexts;
        return (
          <div className="flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
            <Menu
              aria-label="عملیات چک"
              align="end"
              items={[
                { label: 'جزئیات و سابقه', onSelect: () => void openHistory(c.id) },
                ...(smsOn && c.direction === 'receivable' && ['received', 'deposited', 'bounced'].includes(c.status)
                  ? [{ label: 'ارسال یادآور پیامکی', onSelect: () => void handleSendSms(c) }]
                  : []),
                ...allowedNexts.map((st) => ({
                  label: `تغییر به: ${CHECK_STATUS_LABELS[st]}`,
                  onSelect: () => openTransition(c, st),
                })),
              ]}
            />
          </div>
        );
      },
    },
  ];

  const statusItems =
    direction === 'receivable'
      ? [
          { value: '', label: 'همه وضعیت‌ها' },
          { value: 'received', label: 'دریافت‌شده' },
          { value: 'deposited', label: 'واگذار به بانک' },
          { value: 'cashed', label: 'وصول‌شده' },
          { value: 'bounced', label: 'برگشت‌خورده' },
          { value: 'endorsed', label: 'خرج‌شده' },
          { value: 'returned', label: 'عودت‌داده‌شده' },
        ]
      : [
          { value: '', label: 'همه وضعیت‌ها' },
          { value: 'issued', label: 'صادرشده' },
          { value: 'cleared', label: 'پاس‌شده' },
          { value: 'bounced', label: 'برگشت‌خورده' },
          { value: 'cancelled', label: 'ابطال‌شده' },
        ];

  const activeFilterSummaryParts: string[] = [];
  if (statusFilter) {
    activeFilterSummaryParts.push(`وضعیت: ${CHECK_STATUS_LABELS[statusFilter as CheckStatus] || statusFilter}`);
  } else {
    activeFilterSummaryParts.push('همه وضعیت‌ها');
  }
  if (fromDueDate || toDueDate) {
    const fromTxt = fromDueDate ? formatJalali(fromDueDate, false) : 'ابتدا';
    const toTxt = toDueDate ? formatJalali(toDueDate, false) : 'انتها';
    activeFilterSummaryParts.push(`سررسید: از ${fromTxt} تا ${toTxt}`);
  }
  if (search.trim()) {
    activeFilterSummaryParts.push(`جستجو: ${search.trim()}`);
  }
  const printTitle = direction === 'receivable' ? 'فهرست چک‌های دریافتی' : 'فهرست چک‌های پرداختی';

  return (
    <AppLayout
      title="چک‌ها"
      subtitle="پیگیری چک‌های دریافتی و پرداختی، تاریخ سررسید و تغییر وضعیت"
      toolbarActions={
        <div className="flex items-center gap-2">
          <Button
            variant="glass"
            size="sm"
            loading={printing}
            icon={<Printer className="h-4 w-4" />}
            onClick={() => void handlePrint()}
          >
            <span className="hidden sm:inline">چاپ لیست</span>
          </Button>
          <Button
            variant="glass"
            size="sm"
            icon={<FileSpreadsheet className="h-4 w-4" />}
            onClick={handleExportExcel}
          >
            <span className="hidden sm:inline">خروجی اکسل</span>
          </Button>
          {(direction === 'receivable' || canTransition) && (
            <Button variant="filled" size="sm" icon={<Plus className="h-4 w-4" />} onClick={openCreate}>
              {direction === 'receivable' ? 'ثبت چک دریافتی' : 'ثبت چک پرداختی'}
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-6">
        <SegmentedControl
          value={direction}
          onValueChange={(v) => {
            setDirection(v as CheckDirection);
            setStatusFilter('');
            setPage(1);
          }}
          items={[
            { value: 'receivable', label: 'چک‌های دریافتی' },
            { value: 'payable', label: 'چک‌های پرداختی' },
          ]}
        />

        <Card>
          <div className="mb-4 flex flex-wrap items-end gap-3">
            <div className="w-64">
              <SearchField
                value={search}
                onValueChange={(v) => {
                  setSearch(v);
                  setPage(1);
                }}
                placeholder="شماره چک، صیادی، بانک یا نام مشتری..."
                clearable
              />
            </div>
            <div className="w-44">
              <GlassSelect
                value={statusFilter}
                onValueChange={(v) => {
                  setStatusFilter(v);
                  setPage(1);
                }}
                items={statusItems}
              />
            </div>
            <div className="w-40">
              <JalaliDatePicker
                label="از سررسید"
                value={fromDueDate}
                onChange={(v) => {
                  setFromDueDate(v);
                  setPage(1);
                }}
              />
            </div>
            <div className="w-40">
              <JalaliDatePicker
                label="تا سررسید"
                value={toDueDate}
                onChange={(v) => {
                  setToDueDate(v);
                  setPage(1);
                }}
              />
            </div>
            {(fromDueDate || toDueDate) && (
              <Button
                variant="glass"
                size="sm"
                icon={<X className="h-3.5 w-3.5" />}
                onClick={() => {
                  setFromDueDate('');
                  setToDueDate('');
                  setPage(1);
                }}
              >
                پاک کردن تاریخ
              </Button>
            )}
          </div>

          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(r) => r.id}
            loading={loading}
            page={page}
            total={total}
            totalPages={totalPages}
            onPageChange={setPage}
            onRowClick={(c) => void openHistory(c.id)}
            emptyTitle="چکی با این مشخصات یافت نشد"
          />
        </Card>
      </div>

      {/* Create Check Modal */}
      <Modal
        open={createOpen}
        onOpenChange={setCreateOpen}
        title={direction === 'receivable' ? 'ثبت چک دریافتی جدید' : 'ثبت چک پرداختی جدید'}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setCreateOpen(false)}>انصراف</Button>
            <Button variant="filled" loading={saving} onClick={handleCreate}>ثبت چک</Button>
          </div>
        }
      >
        <div className="w-full max-w-lg space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">شماره چک *</div>
              <Input value={chkNo} onValueChange={setChkNo} dir="ltr" className="text-right tabular-nums" />
            </div>
            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">نام بانک *</div>
              <Input value={bankName} onValueChange={setBankName} />
            </div>
            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">مبلغ چک ({unitLabel}) *</div>
              <PriceInput value={amount} onValueChange={setAmount} />
            </div>
            <JalaliDatePicker label="تاریخ سررسید *" value={dueDate} onChange={setDueDate} />
            <div className="sm:col-span-2 space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">مشتری / تأمین‌کننده</div>
              <PartySearchSelect
                value={partyId}
                emptyOptionLabel="— انتخاب نشده —"
                onValueChange={(v) => setPartyId(v)}
              />
            </div>
          </div>

          <CollapsibleDetails>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">شناسه صیادی (۱۶ رقم)</div>
                <Input value={sayadId} onValueChange={setSayadId} dir="ltr" className="text-right tabular-nums" />
              </div>
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">شعبه</div>
                <Input value={branch} onValueChange={setBranch} />
              </div>
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">صاحب حساب / صادرکننده</div>
                <Input value={ownerName} onValueChange={setOwnerName} />
              </div>
              <JalaliDatePicker label="تاریخ صدور" value={issueDate} onChange={setIssueDate} />
              <div className="sm:col-span-2">
                <Textarea label="توضیحات" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
              </div>
            </div>
          </CollapsibleDetails>
        </div>
      </Modal>

      {/* Status Transition Modal */}
      <Modal
        open={Boolean(trCheck)}
        onOpenChange={(o) => {
          if (!o) setTrCheck(null);
        }}
        title={trCheck ? `تغییر وضعیت چک ${trCheck.checkNumber} به «${CHECK_STATUS_LABELS[trStatus]}»` : ''}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setTrCheck(null)}>انصراف</Button>
            <Button variant="filled" loading={savingTr} onClick={handleTransition}>ثبت تغییر وضعیت</Button>
          </div>
        }
      >
        <div className="w-full max-w-md space-y-3">
          {['deposited', 'cashed', 'cleared'].includes(trStatus) && (
            <div className="space-y-1">
              <div className="text-xs font-medium text-[var(--lg-muted)]">
                {trStatus === 'deposited'
                  ? 'حساب بانکی محل واگذاری *'
                  : trStatus === 'cashed'
                    ? 'حساب واریز وجه (وصول) *'
                    : 'حساب بانکی پرداخت‌کننده *'}
              </div>
              <GlassSelect
                value={trAccountId}
                onValueChange={setTrAccountId}
                items={accounts.map((a) => ({ value: String(a.id), label: a.name }))}
              />
            </div>
          )}

          {trStatus === 'endorsed' && (
            <div className="space-y-1">
              <div className="text-xs font-medium text-[var(--lg-muted)]">تأمین‌کننده گیرنده چک *</div>
              <PartySearchSelect
                value={trEndorsedPartyId}
                partyType="supplier"
                onValueChange={(v) => setTrEndorsedPartyId(v)}
              />
            </div>
          )}

          <JalaliDatePicker label="تاریخ ثبت رویداد" value={trDate} onChange={setTrDate} />
          <Textarea label="توضیحات / علت تغییر" rows={2} value={trNote} onChange={(e) => setTrNote(e.target.value)} />
        </div>
      </Modal>

      {/* Check Detail & History Sheet */}
      <Sheet
        open={Boolean(historyCheck)}
        onOpenChange={(o) => {
          if (!o) setHistoryCheck(null);
        }}
        title={historyCheck ? `چک شماره ${historyCheck.checkNumber}` : 'جزئیات چک'}
        closeButton
      >
        {historyCheck && (
          <div className="p-4 sm:p-6 space-y-5 text-[14px]">
            <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-4 space-y-2">
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">مبلغ:</span>
                <span className="font-bold">{formatMoney(historyCheck.amountRial, currency)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">طرف حساب:</span>
                <span>{historyCheck.partyName || historyCheck.ownerName || '—'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">بانک:</span>
                <span>{historyCheck.bankName} {historyCheck.branch ? `(${historyCheck.branch})` : ''}</span>
              </div>
              {historyCheck.ownerName && (
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--lg-muted)]">صاحب حساب:</span>
                  <span>{historyCheck.ownerName}</span>
                </div>
              )}
              {historyCheck.sayadId && (
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--lg-muted)]">شناسه صیادی:</span>
                  <span dir="ltr">{historyCheck.sayadId}</span>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">تاریخ صدور:</span>
                <span>{formatJalali(historyCheck.issueDate, false)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">سررسید:</span>
                <span>{formatJalali(historyCheck.dueDate, false)}</span>
              </div>
              <div className="flex justify-between gap-2 items-center">
                <span className="text-[var(--lg-muted)]">وضعیت فعلی:</span>
                <Badge tone={statusTone(historyCheck.status)}>{CHECK_STATUS_LABELS[historyCheck.status]}</Badge>
              </div>
              {historyCheck.note && (
                <div className="border-t border-[var(--lg-separator)] pt-2 text-[13px] text-[var(--lg-muted)]">
                  {historyCheck.note}
                </div>
              )}
            </div>

            {smsOn && historyCheck.direction === 'receivable' && ['received', 'deposited', 'bounced'].includes(historyCheck.status) && (
              <Button
                variant="glass"
                icon={<MessageSquare className="h-4 w-4" />}
                onClick={() => void handleSendSms(historyCheck)}
                className="w-full"
              >
                ارسال یادآور پیامکی
              </Button>
            )}

            <div className="space-y-2.5">
              <div className="font-bold text-[14px] flex items-center gap-1.5">
                <History className="h-4 w-4 text-[var(--lg-muted)]" />
                <span>سابقه تغییرات</span>
              </div>
              {(historyCheck.events || []).length === 0 ? (
                <div className="text-[var(--lg-muted)] py-4 text-center text-[13px]">رویدادی ثبت نشده است.</div>
              ) : (
                <div className="space-y-2">
                  {(historyCheck.events || []).map((ev) => (
                    <div key={ev.id} className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <Badge tone={statusTone(ev.toStatus)}>
                          {ev.fromStatus ? `${CHECK_STATUS_LABELS[ev.fromStatus]} ← ` : ''}
                          {CHECK_STATUS_LABELS[ev.toStatus]}
                        </Badge>
                        <span className="text-[12px] text-[var(--lg-muted)]">
                          {formatJalali(ev.eventDate, false)}
                        </span>
                      </div>
                      {ev.cashBankName && (
                        <div className="text-[13px] text-[var(--lg-muted)]">حساب: {ev.cashBankName}</div>
                      )}
                      {ev.endorsedToPartyName && (
                        <div className="text-[13px] text-[var(--lg-muted)]">تأمین‌کننده: {ev.endorsedToPartyName}</div>
                      )}
                      {ev.note && <div className="text-[13px]">{ev.note}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Sheet>
      <PrintDocument
        shopName={settings.shopName}
        shopLogoUrl={settings.shopLogoUrl}
        title={printTitle}
        subtitle={`فیلترها: ${activeFilterSummaryParts.join(' | ')}`}
        currencyUnit={unitLabel}
        summary={[
          { label: 'تعداد چک', value: `${formatNumber(printRows.length)} فقره` },
          { label: 'جمع کل مبلغ', value: formatMoney(printTotalRial, currency) },
        ]}
      >
        <table className="print-doc-table">
          <thead>
            <tr>
              <th className="num">ردیف</th>
              <th>شماره چک</th>
              <th>شناسه صیاد</th>
              <th>بانک</th>
              <th>طرف حساب</th>
              <th className="num">تاریخ صدور</th>
              <th className="num">سررسید</th>
              <th>وضعیت</th>
              <th className="num">مبلغ ({unitLabel})</th>
            </tr>
          </thead>
          <tbody>
            {printRows.map((c, idx) => (
              <tr key={c.id}>
                <td className="num">{formatNumber(idx + 1)}</td>
                <td className="num">{c.checkNumber}</td>
                <td className="num">{c.sayadId || '—'}</td>
                <td>{c.bankName}{c.branch ? ` (${c.branch})` : ''}</td>
                <td>
                  {c.partyName || c.ownerName || '—'}
                  {c.endorsedToPartyName ? ` (واگذار به: ${c.endorsedToPartyName})` : ''}
                </td>
                <td className="num">{formatJalali(c.issueDate, false)}</td>
                <td className="num">{formatJalali(c.dueDate, false)}</td>
                <td>{CHECK_STATUS_LABELS[c.status] || c.status}</td>
                <td className="num">{formatMoney(c.amountRial, currency, { withUnit: false })}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={7}>جمع کل</td>
              <td>{formatNumber(printRows.length)} فقره</td>
              <td className="num">{formatMoney(printTotalRial, currency, { withUnit: false })}</td>
            </tr>
          </tfoot>
        </table>
      </PrintDocument>
    </AppLayout>
  );
}

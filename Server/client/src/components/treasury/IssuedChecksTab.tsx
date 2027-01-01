import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Input, Menu, Modal, SearchField, Sheet } from 'glisse';
import { ExternalLink, History, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Card } from '../ui/Card.tsx';
import { Badge } from '../ui/Badge.tsx';
import { CollapsibleDetails } from '../ui/CollapsibleDetails.tsx';
import { DataTable, type ColumnDef } from '../ui/DataTable.tsx';
import { GlassSelect } from '../ui/GlassSelect.tsx';
import { PartySearchSelect } from '../ui/EntitySearchSelect.tsx';
import { JalaliDatePicker } from '../ui/JalaliDatePicker.tsx';
import { Textarea } from '../ui/Textarea.tsx';
import { apiGet, apiRequest, buildQueryString } from '../../lib/api.ts';
import { useAuth } from '../../context/AuthContext.tsx';
import { storePath } from '../../lib/storePaths.ts';
import { formatMoney, formatNumber, parseNumberInput } from '../../../../shared/normalize.ts';
import { formatJalali, todayIsoDate } from '../../../../shared/jalali.ts';
import {
  CHECK_STATUS_LABELS,
  type CashBankAccount,
  type CheckRecord,
  type CheckStatus,
  type PaginatedResult,
} from '../../../../shared/types.ts';

const PAYABLE_TRANSITIONS: Record<CheckStatus, CheckStatus[]> = {
  issued: ['cleared', 'bounced', 'cancelled'],
  bounced: ['cleared', 'cancelled'],
  cleared: [],
  cancelled: [],
  received: [],
  deposited: [],
  cashed: [],
  endorsed: [],
  returned: [],
};

function statusTone(s: CheckStatus): 'success' | 'warning' | 'danger' | 'accent' | 'neutral' {
  if (s === 'cleared' || s === 'cashed') return 'success';
  if (s === 'bounced') return 'danger';
  if (s === 'cancelled' || s === 'returned') return 'neutral';
  return 'warning';
}

interface IssuedChecksTabProps {
  currency: 'toman' | 'rial';
  accounts: CashBankAccount[];
  canManage: boolean;
  onBalanceChanged: () => void;
  openCreateSignal?: number;
  onCreateSignalHandled?: () => void;
}

export function IssuedChecksTab({
  currency,
  accounts,
  canManage,
  onBalanceChanged,
  openCreateSignal = 0,
  onCreateSignalHandled,
}: IssuedChecksTabProps) {
  const { store } = useAuth();
  const divisor = currency === 'toman' ? 10 : 1;
  const unitLabel = currency === 'toman' ? 'تومان' : 'ریال';
  const activeAccounts = accounts.filter((a) => a.isActive);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<CheckRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);

  const [summary, setSummary] = useState({
    issuedCount: 0,
    issuedRial: 0,
    overdueCount: 0,
    clearedRial: 0,
  });

  // Create payable check modal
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
  const [trStatus, setTrStatus] = useState<CheckStatus>('cleared');
  const [trAccountId, setTrAccountId] = useState('');
  const [trDate, setTrDate] = useState(todayIsoDate());
  const [trNote, setTrNote] = useState('');
  const [savingTr, setSavingTr] = useState(false);

  // Detail & history sheet
  const [historyCheck, setHistoryCheck] = useState<CheckRecord | null>(null);

  const loadSummary = useCallback(async () => {
    try {
      const res = await apiGet('/api/checks/print-data?direction=payable');
      const today = todayIsoDate();
      let issuedCount = 0;
      let issuedRial = 0;
      let overdueCount = 0;
      let clearedRial = 0;
      for (const c of res.items) {
        if (c.status === 'issued') {
          issuedCount += 1;
          issuedRial += c.amountRial;
          if (c.dueDate < today) overdueCount += 1;
        } else if (c.status === 'bounced') {
          overdueCount += 1;
        } else if (c.status === 'cleared') {
          clearedRial += c.amountRial;
        }
      }
      setSummary({ issuedCount, issuedRial, overdueCount, clearedRial });
    } catch {
      // ignore summary fetch errors
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = buildQueryString({
        direction: 'payable',
        status: statusFilter || undefined,
        search: search.trim() || undefined,
        page,
        pageSize: 20,
      });
      const res = await apiRequest<PaginatedResult<CheckRecord>>(`/api/checks${qs}`);
      setRows(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت فهرست چک‌های ارسالی ناموفق بود.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search, page]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const openCreate = useCallback(() => {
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
  }, []);

  useEffect(() => {
    if (openCreateSignal > 0 && canManage) {
      openCreate();
      onCreateSignalHandled?.();
    }
  }, [openCreateSignal, canManage, openCreate, onCreateSignalHandled]);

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
          direction: 'payable',
          checkNumber: chkNo.trim(),
          sayadId: sayadId.trim(),
          bankName: bankName.trim(),
          branch: branch.trim(),
          ownerName: ownerName.trim(),
          partyId: partyId ? Number(partyId) : null,
          amountRial: amtRial,
          issueDate,
          dueDate,
          note: note.trim(),
        }),
      });
      toast.success('چک ارسالی ثبت شد.');
      setCreateOpen(false);
      void load();
      void loadSummary();
      onBalanceChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ثبت چک ارسالی ناموفق بود.');
    } finally {
      setSaving(false);
    }
  };

  const openTransition = (chk: CheckRecord, target: CheckStatus) => {
    setTrCheck(chk);
    setTrStatus(target);
    const defaultBank = activeAccounts.find((a) => a.type === 'bank') || activeAccounts[0];
    setTrAccountId(
      chk.cashBankId
        ? String(chk.cashBankId)
        : defaultBank
          ? String(defaultBank.id)
          : ''
    );
    setTrDate(todayIsoDate());
    setTrNote('');
  };

  const handleTransition = async () => {
    if (!trCheck) return;
    if (trStatus === 'cleared' && !trAccountId) {
      toast.error('حساب بانکی پرداخت‌کننده را انتخاب کنید.');
      return;
    }
    setSavingTr(true);
    try {
      await apiRequest(`/api/checks/${trCheck.id}/transition`, {
        method: 'POST',
        body: JSON.stringify({
          toStatus: trStatus,
          cashBankId: trStatus === 'cleared' && trAccountId ? Number(trAccountId) : null,
          endorsedToPartyId: null,
          eventDate: trDate,
          note: trNote.trim(),
        }),
      });
      toast.success(`وضعیت چک به «${CHECK_STATUS_LABELS[trStatus]}» تغییر کرد.`);
      setTrCheck(null);
      void load();
      void loadSummary();
      onBalanceChanged();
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
      toast.error('دریافت جزئیات و سابقه چک ناموفق بود.');
    }
  };

  const columns: ColumnDef<CheckRecord>[] = [
    {
      key: 'dueDate',
      header: 'سررسید',
      render: (c) => {
        const overdue = c.dueDate < todayIsoDate() && ['issued', 'bounced'].includes(c.status);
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
          <div className="font-semibold tabular-nums">
            چک {c.checkNumber} · {c.bankName}
          </div>
        </div>
      ),
    },
    {
      key: 'party',
      header: 'دریافت‌کننده',
      render: (c) => <div className="text-[14px]">{c.partyName || c.ownerName || '—'}</div>,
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
        const allowedNexts = canManage ? PAYABLE_TRANSITIONS[c.status] || [] : [];
        return (
          <div className="flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
            <Menu
              aria-label="عملیات چک ارسالی"
              align="end"
              items={[
                { label: 'جزئیات و سابقه', onSelect: () => void openHistory(c.id) },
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

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-[16px] border border-[var(--app-border)] bg-[var(--app-surface)] px-4 py-3.5 shadow-[var(--app-card-shadow)]">
          <div className="text-[12.5px] font-medium text-[var(--app-text-muted)]">
            چک‌های در جریان (صادرشده)
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="kpi-value text-[19px] font-bold text-[var(--app-text)]">
              {formatMoney(summary.issuedRial, currency)}
            </span>
            <span className="text-[12px] text-[var(--app-text-muted)] tabular-nums">
              {formatNumber(summary.issuedCount)} فقره
            </span>
          </div>
        </div>
        <div className="rounded-[16px] border border-[var(--app-border)] bg-[var(--app-surface)] px-4 py-3.5 shadow-[var(--app-card-shadow)]">
          <div className="text-[12.5px] font-medium text-[var(--app-text-muted)]">
            سررسید گذشته / برگشت‌خورده
          </div>
          <div className={`kpi-value mt-1 text-[19px] font-bold ${summary.overdueCount > 0 ? 'text-[var(--app-danger)]' : 'text-[var(--app-text)]'}`}>
            {formatNumber(summary.overdueCount)} فقره
          </div>
        </div>
        <div className="rounded-[16px] border border-[var(--app-border)] bg-[var(--app-surface)] px-4 py-3.5 shadow-[var(--app-card-shadow)]">
          <div className="text-[12.5px] font-medium text-[var(--app-text-muted)]">
            جمع چک‌های پاس‌شده
          </div>
          <div className="kpi-value mt-1 text-[19px] font-bold text-[var(--app-success)]">
            {formatMoney(summary.clearedRial, currency)}
          </div>
        </div>
      </div>

      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-60 max-w-full">
              <SearchField
                value={search}
                onValueChange={(v) => {
                  setSearch(v);
                  setPage(1);
                }}
                placeholder="شماره چک، صیادی، بانک یا طرف حساب..."
                clearable
              />
            </div>
            <div className="w-40">
              <GlassSelect
                value={statusFilter}
                onValueChange={(v) => {
                  setStatusFilter(v);
                  setPage(1);
                }}
                items={[
                  { value: '', label: 'همه وضعیت‌ها' },
                  { value: 'issued', label: 'صادرشده' },
                  { value: 'cleared', label: 'پاس‌شده' },
                  { value: 'bounced', label: 'برگشت‌خورده' },
                  { value: 'cancelled', label: 'ابطال‌شده' },
                ]}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={storePath(store?.slug, '/checks')}
              className="inline-flex h-[34px] items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--app-pill-bg)] px-3.5 text-[13px] font-medium text-[var(--app-text)] transition-colors hover:bg-[var(--app-pill-hover)]"
            >
              <ExternalLink className="h-3.5 w-3.5 text-[var(--app-text-muted)]" />
              <span>صفحه چک‌ها</span>
            </Link>
            {canManage && (
              <Button
                variant="filled"
                size="sm"
                icon={<Plus className="h-4 w-4" />}
                onClick={openCreate}
              >
                ثبت چک ارسالی
              </Button>
            )}
          </div>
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
          emptyTitle="چک ارسالی ثبت نشده است"
          emptyDescription="چک‌های پرداختی و ارسالی به تأمین‌کنندگان در این بخش نمایش داده می‌شوند."
        />
      </Card>

      {/* Create Issued Check Modal */}
      <Modal
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="ثبت چک ارسالی (پرداختی) جدید"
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
              <Input value={amount} onValueChange={setAmount} dir="ltr" className="text-right tabular-nums" />
            </div>
            <JalaliDatePicker label="تاریخ سررسید *" value={dueDate} onChange={setDueDate} />
            <div className="sm:col-span-2 space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">دریافت‌کننده / تأمین‌کننده</div>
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
          {trStatus === 'cleared' && (
            <div className="space-y-1">
              <div className="text-xs font-medium text-[var(--lg-muted)]">حساب بانکی پرداخت‌کننده *</div>
              <GlassSelect
                value={trAccountId}
                onValueChange={setTrAccountId}
                items={activeAccounts.map((a) => ({ value: String(a.id), label: a.name }))}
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
        title={historyCheck ? `چک ارسالی شماره ${historyCheck.checkNumber}` : 'جزئیات چک'}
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
                <span className="text-[var(--lg-muted)]">دریافت‌کننده:</span>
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
                      {ev.note && <div className="text-[13px]">{ev.note}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Sheet>
    </div>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { PriceInput } from '../components/ui/PriceInput.tsx';
import { Button, Input, Menu, Modal, SegmentedControl, Spinner, Switch } from 'glisse';
import {
  BookOpen,
  CalendarX2,
  Edit,
  Eye,
  Plus,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { AppLayout } from '../components/layout/AppLayout.tsx';
import { Card, CardHeader } from '../components/ui/Card.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { CollapsibleDetails } from '../components/ui/CollapsibleDetails.tsx';
import { DataTable, type ColumnDef } from '../components/ui/DataTable.tsx';
import { GlassSelect } from '../components/ui/GlassSelect.tsx';
import { PartySearchSelect } from '../components/ui/EntitySearchSelect.tsx';
import { JalaliDatePicker } from '../components/ui/JalaliDatePicker.tsx';
import { Textarea } from '../components/ui/Textarea.tsx';
import { apiGet, apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { formatMoney, formatNumber, parseNumberInput } from '../../../shared/normalize.ts';
import { formatJalali, todayIsoDate } from '../../../shared/jalali.ts';
import {
  ACCOUNT_LEVEL_LABELS,
  ACCOUNT_TYPE_LABELS,
  type AccountLevel,
  type AccountNode,
  type AccountType,
  type BackfillResult,
  type FiscalYear,
  type JournalEntry,
  type PaginatedResult,
} from '../../../shared/types.ts';

interface DraftLine {
  accountId: string;
  partyId: string;
  debitInput: string;
  creditInput: string;
  description: string;
}

const LEVEL_TONE: Record<AccountLevel, 'neutral' | 'accent' | 'warning' | 'success'> = {
  group: 'accent',
  general: 'warning',
  subsidiary: 'success',
  detail: 'neutral',
};

const REF_LABELS: Record<string, string> = {
  invoice: 'فاکتور',
  payment: 'خزانه‌داری',
  check_create: 'ثبت چک',
  check_event: 'تغییر وضعیت چک',
  stock_movement: 'انبار',
  manual: 'دستی',
  fiscal_closing: 'اختتامیه',
  fiscal_opening: 'افتتاحیه',
};

export function AccountingPage() {
  const { settings, user } = useAuth();
  const currency = settings.displayCurrency;
  const divisor = currency === 'toman' ? 10 : 1;
  const unitLabel = currency === 'toman' ? 'تومان' : 'ریال';
  const isAdmin = user?.role === 'admin';

  const [tab, setTab] = useState<'accounts' | 'vouchers' | 'fiscal'>('vouchers');

  // Accounts state
  const [accounts, setAccounts] = useState<AccountNode[]>([]);
  const [accModalOpen, setAccModalOpen] = useState(false);
  const [editingAcc, setEditingAcc] = useState<AccountNode | null>(null);
  const [accCode, setAccCode] = useState('');
  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<AccountType>('asset');
  const [accLevel, setAccLevel] = useState<AccountLevel>('detail');
  const [accParentId, setAccParentId] = useState('');
  const [accDesc, setAccDesc] = useState('');
  const [accActive, setAccActive] = useState(true);
  const [savingAcc, setSavingAcc] = useState(false);

  // Vouchers state
  const [vouchers, setVouchers] = useState<PaginatedResult<JournalEntry>>({
    items: [],
    total: 0,
    page: 1,
    pageSize: 20,
    totalPages: 1,
  });
  const [vPage, setVPage] = useState(1);
  const [vSearch, setVSearch] = useState('');
  const [vLoading, setVLoading] = useState(false);
  const [backfilling, setBackfilling] = useState(false);

  const [viewVoucher, setViewVoucher] = useState<JournalEntry | null>(null);
  const [viewModalOpen, setViewModalOpen] = useState(false);

  // Manual Voucher Modal
  const [mvOpen, setMvOpen] = useState(false);
  const [mvDate, setMvDate] = useState(todayIsoDate());
  const [mvDesc, setMvDesc] = useState('');
  const [mvLines, setMvLines] = useState<DraftLine[]>([
    { accountId: '', partyId: '', debitInput: '', creditInput: '', description: '' },
    { accountId: '', partyId: '', debitInput: '', creditInput: '', description: '' },
  ]);
  const [savingMv, setSavingMv] = useState(false);

  // Fiscal Years
  const [fiscalYears, setFiscalYears] = useState<FiscalYear[]>([]);
  const [fyModalOpen, setFyModalOpen] = useState(false);
  const [fyName, setFyName] = useState('');
  const [fyStart, setFyStart] = useState(todayIsoDate());
  const [fyEnd, setFyEnd] = useState(todayIsoDate());
  const [savingFy, setSavingFy] = useState(false);

  const [closeModalFy, setCloseModalFy] = useState<FiscalYear | null>(null);
  const [nextYearName, setNextYearName] = useState('');
  const [closingFy, setClosingFy] = useState(false);

  const loadAccountsAndParties = useCallback(async () => {
    try {
      const accs = await apiGet('/api/accounting/accounts');
      setAccounts(accs);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در دریافت کدینگ حساب‌ها.');
    }
  }, []);

  const loadVouchers = useCallback(async () => {
    setVLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(vPage),
        pageSize: '20',
      });
      if (vSearch.trim()) params.set('search', vSearch.trim());
      const res = await apiRequest<PaginatedResult<JournalEntry>>(
        `/api/accounting/vouchers?${params.toString()}`
      );
      setVouchers(res);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در دریافت اسناد حسابداری.');
    } finally {
      setVLoading(false);
    }
  }, [vPage, vSearch]);

  const loadFiscalYears = useCallback(async () => {
    try {
      const res = await apiRequest<FiscalYear[]>('/api/accounting/fiscal-years');
      setFiscalYears(res);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در دریافت سال‌های مالی.');
    }
  }, []);

  useEffect(() => {
    void loadAccountsAndParties();
    void loadFiscalYears();
  }, [loadAccountsAndParties, loadFiscalYears]);

  useEffect(() => {
    if (tab === 'vouchers') void loadVouchers();
  }, [tab, loadVouchers]);

  const openAccModal = (node: AccountNode | null) => {
    setEditingAcc(node);
    if (node) {
      setAccCode(node.code);
      setAccName(node.name);
      setAccType(node.type);
      setAccLevel(node.level);
      setAccParentId(node.parentId ? String(node.parentId) : '');
      setAccDesc(node.description || '');
      setAccActive(node.isActive);
    } else {
      setAccCode('');
      setAccName('');
      setAccType('asset');
      setAccLevel('detail');
      setAccParentId('');
      setAccDesc('');
      setAccActive(true);
    }
    setAccModalOpen(true);
  };

  const handleSaveAccount = async () => {
    if (!accCode.trim() || !accName.trim()) {
      toast.error('کد و نام حساب الزامی است.');
      return;
    }
    setSavingAcc(true);
    try {
      const payload = {
        code: accCode.trim(),
        name: accName.trim(),
        type: accType,
        level: accLevel,
        parentId: accParentId ? Number(accParentId) : null,
        description: accDesc.trim(),
        isActive: accActive,
      };
      if (editingAcc) {
        await apiRequest(`/api/accounting/accounts/${editingAcc.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        toast.success('حساب با موفقیت ویرایش شد.');
      } else {
        await apiRequest('/api/accounting/accounts', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        toast.success('حساب جدید ایجاد شد.');
      }
      setAccModalOpen(false);
      void loadAccountsAndParties();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ذخیره حساب ناموفق بود.');
    } finally {
      setSavingAcc(false);
    }
  };

  const handleInspectVoucher = async (entryId: number) => {
    try {
      const full = await apiRequest<JournalEntry>(`/api/accounting/vouchers/${entryId}`);
      setViewVoucher(full);
      setViewModalOpen(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در دریافت جزئیات سند.');
    }
  };

  const handleBackfill = async () => {
    setBackfilling(true);
    try {
      const res = await apiRequest<BackfillResult>('/api/accounting/backfill', {
        method: 'POST',
      });
      if (res.totalPosted > 0) {
        toast.success(`${formatNumber(res.totalPosted)} سند حسابداری از اسناد قبلی تولید و ثبت شد.`);
      } else {
        toast.info('همه اسناد قبلی قبلاً ثبت حسابداری شده‌اند.');
      }
      if (res.errors.length > 0) {
        toast.warning(`${formatNumber(res.errors.length)} مورد با خطا مواجه شد.`);
      }
      void loadVouchers();
      void loadAccountsAndParties();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ثبت خودکار اسناد گذشته ناموفق بود.');
    } finally {
      setBackfilling(false);
    }
  };

  const totalDraftDebit = mvLines.reduce(
    (s, l) => s + Math.round((parseNumberInput(l.debitInput) || 0) * divisor),
    0
  );
  const totalDraftCredit = mvLines.reduce(
    (s, l) => s + Math.round((parseNumberInput(l.creditInput) || 0) * divisor),
    0
  );
  const isDraftBalanced = totalDraftDebit > 0 && totalDraftDebit === totalDraftCredit;

  const handleSaveManualVoucher = async () => {
    if (!mvDesc.trim()) {
      toast.error('شرح سند را وارد کنید.');
      return;
    }
    if (!isDraftBalanced) {
      toast.error('سند تراز نیست؛ جمع بدهکار و بستانکار باید دقیقاً برابر و بزرگ‌تر از صفر باشد.');
      return;
    }
    const payloadLines = mvLines.map((l) => ({
      accountId: Number(l.accountId),
      partyId: l.partyId ? Number(l.partyId) : null,
      debitRial: Math.round((parseNumberInput(l.debitInput) || 0) * divisor),
      creditRial: Math.round((parseNumberInput(l.creditInput) || 0) * divisor),
      description: l.description.trim() || mvDesc.trim(),
    }));
    if (payloadLines.some((l) => !l.accountId)) {
      toast.error('برای همه ردیف‌ها یک حساب انتخاب کنید.');
      return;
    }
    setSavingMv(true);
    try {
      await apiRequest('/api/accounting/vouchers', {
        method: 'POST',
        body: JSON.stringify({
          entryDate: mvDate,
          description: mvDesc.trim(),
          lines: payloadLines,
        }),
      });
      toast.success('سند حسابداری دستی با موفقیت ثبت شد.');
      setMvOpen(false);
      setMvDesc('');
      setMvLines([
        { accountId: '', partyId: '', debitInput: '', creditInput: '', description: '' },
        { accountId: '', partyId: '', debitInput: '', creditInput: '', description: '' },
      ]);
      void loadVouchers();
      void loadAccountsAndParties();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ثبت سند دستی ناموفق بود.');
    } finally {
      setSavingMv(false);
    }
  };

  const handleCreateFiscalYear = async () => {
    if (!fyName.trim()) {
      toast.error('نام سال مالی الزامی است.');
      return;
    }
    setSavingFy(true);
    try {
      await apiRequest('/api/accounting/fiscal-years', {
        method: 'POST',
        body: JSON.stringify({ name: fyName.trim(), startDate: fyStart, endDate: fyEnd }),
      });
      toast.success('سال مالی جدید ایجاد شد.');
      setFyModalOpen(false);
      setFyName('');
      void loadFiscalYears();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ایجاد سال مالی ناموفق بود.');
    } finally {
      setSavingFy(false);
    }
  };

  const handleCloseFiscalYear = async () => {
    if (!closeModalFy || !nextYearName.trim()) {
      toast.error('نام سال مالی جدید را وارد کنید.');
      return;
    }
    setClosingFy(true);
    try {
      const res = await apiRequest<{ netProfitRial: number }>(`/api/accounting/fiscal-years/${closeModalFy.id}/close`, {
        method: 'POST',
        body: JSON.stringify({ nextYearName: nextYearName.trim() }),
      });
      toast.success(
        `سال مالی با موفقیت بسته شد و سند افتتاحیه سال جدید صادر گردید. سود (زیان) خالص: ${formatMoney(res.netProfitRial, currency)}`
      );
      setCloseModalFy(null);
      setNextYearName('');
      void loadFiscalYears();
      void loadVouchers();
      void loadAccountsAndParties();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'بستن سال مالی ناموفق بود.');
    } finally {
      setClosingFy(false);
    }
  };

  const postingAccountOptions = accounts
    .filter((a) => a.level === 'subsidiary' || a.level === 'detail')
    .map((a) => ({ value: String(a.id), label: `${a.code} — ${a.name}` }));

  const voucherColumns: ColumnDef<JournalEntry>[] = [
    {
      key: 'entryNo',
      header: 'شماره سند',
      render: (v) => <span className="text-[13px] font-semibold">{v.entryNo}</span>,
    },
    {
      key: 'entryDate',
      header: 'تاریخ',
      render: (v) => <span className="text-[13px] tabular-nums">{formatJalali(v.entryDate)}</span>,
    },
    {
      key: 'description',
      header: 'شرح سند',
      render: (v) => (
        <div className="min-w-0">
          <div className="text-[14px] font-medium text-[var(--lg-foreground)] truncate max-w-[320px]">
            {v.description}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5">
            {v.isOpening && <Badge tone="accent">افتتاحیه</Badge>}
            {v.isClosing && <Badge tone="warning">اختتامیه</Badge>}
            {v.isManual && <Badge tone="neutral">دستی</Badge>}
            {!v.isManual && !v.isOpening && !v.isClosing && v.referenceType && (
              <span className="text-[12px] text-[var(--lg-muted)]">
                {REF_LABELS[v.referenceType] || v.referenceType}
              </span>
            )}
          </div>
        </div>
      ),
    },
    {
      key: 'totalDebitRial',
      header: 'مبلغ سند',
      align: 'left',
      render: (v) => (
        <span className="text-[14px] tabular-nums font-medium">{formatMoney(v.totalDebitRial, currency)}</span>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'center',
      width: '64px',
      render: (v) => (
        <div onClick={(e) => e.stopPropagation()}>
          <Button
            variant="glass"
            size="sm"
            aria-label="مشاهده جزئیات سند"
            icon={<Eye className="h-3.5 w-3.5" />}
            onClick={() => handleInspectVoucher(v.id)}
          />
        </div>
      ),
    },
  ];

  return (
    <AppLayout
      title="اسناد و حسابداری"
      subtitle="اسناد حسابداری خودکار و دستی، کدینگ حساب‌ها و سال مالی"
      toolbarActions={
        <div className="flex items-center gap-2">
          <Menu
            aria-label="سایر عملیات حسابداری"
            align="end"
            items={[
              {
                label: backfilling ? 'در حال ثبت اسناد گذشته...' : 'ثبت خودکار اسناد گذشته',
                onSelect: () => {
                  if (!backfilling) void handleBackfill();
                },
              },
              { label: 'حساب جدید', onSelect: () => openAccModal(null) },
              ...(isAdmin
                ? [{ label: 'تعریف سال مالی جدید', onSelect: () => setFyModalOpen(true) }]
                : []),
            ]}
          />
          <Button
            variant="filled"
            size="sm"
            icon={<Plus className="h-4 w-4" />}
            onClick={() => setMvOpen(true)}
          >
            سند دستی جدید
          </Button>
        </div>
      }
    >
      <div className="space-y-6">
        <SegmentedControl
          value={tab}
          onValueChange={(v) => setTab(v as typeof tab)}
          items={[
            { value: 'vouchers', label: 'اسناد حسابداری' },
            { value: 'accounts', label: 'کدینگ حساب‌ها' },
            { value: 'fiscal', label: 'سال مالی و اختتامیه' },
          ]}
        />

        {tab === 'vouchers' && (
          <Card>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="w-full max-w-xs">
                <Input
                  placeholder="جستجو بر اساس شماره یا شرح سند..."
                  value={vSearch}
                  onValueChange={(val) => {
                    setVSearch(val);
                    setVPage(1);
                  }}
                />
              </div>
              <div className="text-xs text-[var(--lg-muted)]">
                مجموع اسناد: <strong className="tabular-nums">{formatNumber(vouchers.total)}</strong>
              </div>
            </div>
            <DataTable
              columns={voucherColumns}
              rows={vouchers.items}
              rowKey={(r) => r.id}
              loading={vLoading}
              page={vouchers.page}
              totalPages={vouchers.totalPages}
              total={vouchers.total}
              onPageChange={setVPage}
              onRowClick={(v) => void handleInspectVoucher(v.id)}
              emptyDescription="هنوز هیچ سند حسابداری ثبت نشده است. از منوی عملیات می‌توانید اسناد گذشته را ثبت کنید."
            />
          </Card>
        )}

        {tab === 'accounts' && (
          <Card>
            <CardHeader
              title="سرفصل و کدینگ حساب‌ها (۴ سطحی)"
              subtitle="گروه، کل، معین و تفصیلی مطابق استاندارد خرده‌فروشی ایران"
              action={
                <Button variant="glass" size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => openAccModal(null)}>
                  حساب جدید
                </Button>
              }
            />
            <div className="max-h-[calc(100dvh-280px)] overflow-auto">
              <table className="w-full text-[13.5px] border-separate border-spacing-0 bg-[var(--app-surface)]">
                <thead>
                  <tr className="text-[12.5px] text-[var(--app-text-muted)]">
                    <th className="sticky top-0 z-10 border-b border-[var(--app-divider)] bg-[var(--app-surface-subtle)] py-3.5 px-4 text-right font-semibold">کد</th>
                    <th className="sticky top-0 z-10 border-b border-[var(--app-divider)] bg-[var(--app-surface-subtle)] py-3.5 px-4 text-right font-semibold">نام حساب</th>
                    <th className="sticky top-0 z-10 border-b border-[var(--app-divider)] bg-[var(--app-surface-subtle)] py-3.5 px-4 text-center font-semibold">سطح</th>
                    <th className="sticky top-0 z-10 border-b border-[var(--app-divider)] bg-[var(--app-surface-subtle)] py-3.5 px-4 text-center font-semibold">ماهیت</th>
                    <th className="sticky top-0 z-10 border-b border-[var(--app-divider)] bg-[var(--app-surface-subtle)] py-3.5 px-4 text-left font-semibold">گردش بدهکار</th>
                    <th className="sticky top-0 z-10 border-b border-[var(--app-divider)] bg-[var(--app-surface-subtle)] py-3.5 px-4 text-left font-semibold">گردش بستانکار</th>
                    <th className="sticky top-0 z-10 border-b border-[var(--app-divider)] bg-[var(--app-surface-subtle)] py-3.5 px-4 text-left font-semibold">مانده</th>
                    <th className="sticky top-0 z-10 border-b border-[var(--app-divider)] bg-[var(--app-surface-subtle)] py-3.5 px-4 text-center font-semibold">ویرایش</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--app-divider)]">
                  {accounts.map((acc) => {
                    const indent =
                      acc.level === 'group' ? 'pr-4' : acc.level === 'general' ? 'pr-8' : acc.level === 'subsidiary' ? 'pr-12' : 'pr-16';
                    return (
                      <tr key={acc.id} className="bg-[var(--app-surface)] hover:bg-[var(--app-table-hover)] transition-colors">
                        <td className="py-3.5 px-4 text-[13px]">{acc.code}</td>
                        <td className={`py-3.5 ${indent} text-[13px] ${acc.level === 'group' || acc.level === 'general' ? 'font-bold' : 'font-medium'}`}>
                          {acc.name}
                          {!acc.isActive && <Badge tone="neutral" className="mr-2">غیرفعال</Badge>}
                        </td>
                        <td className="py-3.5 px-4 text-center">
                          <Badge tone={LEVEL_TONE[acc.level]}>{ACCOUNT_LEVEL_LABELS[acc.level]}</Badge>
                        </td>
                        <td className="py-3.5 px-4 text-center text-[13px] text-[var(--app-text-muted)]">
                          {ACCOUNT_TYPE_LABELS[acc.type]}
                        </td>
                        <td className="py-3.5 px-4 text-left text-[13px] tabular-nums">
                          {formatMoney(acc.debitTotalRial ?? 0, currency, { withUnit: false })}
                        </td>
                        <td className="py-3.5 px-4 text-left text-[13px] tabular-nums">
                          {formatMoney(acc.creditTotalRial ?? 0, currency, { withUnit: false })}
                        </td>
                        <td className="py-3.5 px-4 text-left text-[13px] font-semibold tabular-nums">
                          {formatMoney(acc.balanceRial ?? 0, currency, { withUnit: false })}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <Button
                            variant="glass"
                            size="sm"
                            aria-label="ویرایش حساب"
                            icon={<Edit className="h-3.5 w-3.5" />}
                            onClick={() => openAccModal(acc)}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {tab === 'fiscal' && (
          <div className="space-y-4">
            <div className="flex justify-end">
              {isAdmin && (
                <Button variant="glass" size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setFyModalOpen(true)}>
                  تعریف سال مالی جدید
                </Button>
              )}
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {fiscalYears.map((fy) => (
                <Card key={fy.id}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--app-surface-subtle)] text-[var(--lg-muted)]">
                        <BookOpen className="h-5 w-5" />
                      </div>
                      <div>
                        <div className="font-bold text-sm">{fy.name}</div>
                        <div className="text-xs text-[var(--lg-muted)] tabular-nums">
                          {formatJalali(fy.startDate)} تا {formatJalali(fy.endDate)}
                        </div>
                      </div>
                    </div>
                    <Badge tone={fy.status === 'open' ? 'success' : 'neutral'}>
                      {fy.status === 'open' ? 'باز' : 'بسته‌شده'}
                    </Badge>
                  </div>
                  <div className="mt-4 flex items-center justify-between text-xs text-[var(--lg-muted)]">
                    <span>تعداد اسناد: <strong className="tabular-nums text-[var(--lg-foreground)]">{formatNumber(fy.entryCount ?? 0)}</strong></span>
                    {fy.status === 'open' && isAdmin && (
                      <Button
                        variant="glass"
                        size="sm"
                        icon={<CalendarX2 className="h-3.5 w-3.5" />}
                        onClick={() => {
                          setCloseModalFy(fy);
                          setNextYearName(`سال مالی جدید`);
                        }}
                      >
                        بستن سال مالی و صدور افتتاحیه
                      </Button>
                    )}
                    {fy.status === 'closed' && fy.closedAt && (
                      <span>تاریخ اختتامیه: {formatJalali(fy.closedAt)}</span>
                    )}
                  </div>
                </Card>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Inspect Voucher Modal */}
      <Modal
        open={viewModalOpen}
        onOpenChange={setViewModalOpen}
        title={viewVoucher ? `جزئیات سند ${viewVoucher.entryNo}` : 'جزئیات سند'}
        footer={
          <Button variant="glass" onClick={() => setViewModalOpen(false)}>بستن</Button>
        }
      >
        {!viewVoucher ? (
          <div className="py-8 flex justify-center"><Spinner /></div>
        ) : (
          <div className="w-full max-w-2xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--lg-muted)]">
              <span>تاریخ: <strong className="text-[var(--lg-foreground)]">{formatJalali(viewVoucher.entryDate)}</strong></span>
              <span>شرح: <strong className="text-[var(--lg-foreground)]">{viewVoucher.description}</strong></span>
            </div>
            <div className="max-h-[50vh] overflow-auto rounded-xl border border-[var(--app-border)]">
              <table className="w-full border-separate border-spacing-0 text-xs">
                <thead>
                  <tr>
                    <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] py-2 px-3 text-right">حساب</th>
                    <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] py-2 px-3 text-right">شرح</th>
                    <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] py-2 px-3 text-left">بدهکار</th>
                    <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] py-2 px-3 text-left">بستانکار</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--lg-separator)]">
                  {(viewVoucher.lines || []).map((l, idx) => (
                    <tr key={l.id ?? idx}>
                      <td className="py-2 px-3">
                        <span className="text-[12px] text-[var(--lg-muted)] ml-1.5">{l.accountCode}</span>
                        <span className="font-medium">{l.accountName}</span>
                        {l.partyName && <div className="text-[12px] text-[var(--lg-muted)]">{l.partyName}</div>}
                      </td>
                      <td className="py-2 px-3 text-[var(--lg-muted)]">{l.description}</td>
                      <td className="py-2 px-3 text-left tabular-nums">{l.debitRial > 0 ? formatMoney(l.debitRial, currency, { withUnit: false }) : '—'}</td>
                      <td className="py-2 px-3 text-left tabular-nums">{l.creditRial > 0 ? formatMoney(l.creditRial, currency, { withUnit: false }) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="font-bold bg-[var(--app-surface-subtle)] border-t border-[var(--lg-separator)]">
                    <td className="py-2 px-3" colSpan={2}>جمع کل ({unitLabel})</td>
                    <td className="py-2 px-3 text-left tabular-nums">{formatMoney(viewVoucher.totalDebitRial, currency, { withUnit: false })}</td>
                    <td className="py-2 px-3 text-left tabular-nums">{formatMoney(viewVoucher.totalCreditRial, currency, { withUnit: false })}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}
      </Modal>

      {/* Manual Voucher Modal */}
      <Modal
        open={mvOpen}
        onOpenChange={setMvOpen}
        title="ثبت سند حسابداری دستی"
        footer={
          <div className="flex items-center justify-between w-full gap-3">
            <Badge tone={isDraftBalanced ? 'success' : 'danger'}>
              {isDraftBalanced
                ? `تراز: ${formatMoney(totalDraftDebit, currency)}`
                : `ناتراز (بدهکار ${formatMoney(totalDraftDebit, currency, { withUnit: false })} / بستانکار ${formatMoney(totalDraftCredit, currency, { withUnit: false })})`}
            </Badge>
            <div className="flex items-center gap-2">
              <Button variant="glass" onClick={() => setMvOpen(false)}>انصراف</Button>
              <Button variant="filled" loading={savingMv} disabled={!isDraftBalanced} onClick={handleSaveManualVoucher}>
                ثبت سند
              </Button>
            </div>
          </div>
        }
      >
        <div className="w-full max-w-3xl space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <JalaliDatePicker label="تاریخ سند" value={mvDate} onChange={setMvDate} />
            <div className="sm:col-span-2 space-y-1">
              <div className="text-xs font-medium text-[var(--lg-muted)]">شرح کلی سند *</div>
              <Input value={mvDesc} onValueChange={setMvDesc} placeholder="مثلاً: ثبت هزینه متفرقه یا تعدیل حساب" />
            </div>
          </div>
          <div className="space-y-2.5 max-h-[340px] overflow-y-auto pl-1">
            {mvLines.map((line, i) => (
              <div key={i} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end rounded-xl border border-[var(--app-border)] p-2.5">
                <div className="sm:col-span-4 space-y-1">
                  <div className="text-[12px] text-[var(--lg-muted)]">حساب</div>
                  <GlassSelect
                    items={postingAccountOptions}
                    value={line.accountId}
                    onValueChange={(v) =>
                      setMvLines((prev) => prev.map((it, idx) => (idx === i ? { ...it, accountId: v } : it)))
                    }
                    placeholder="انتخاب حساب..."
                  />
                </div>
                <div className="sm:col-span-3 space-y-1">
                  <div className="text-[12px] text-[var(--lg-muted)]">طرف حساب</div>
                  <PartySearchSelect
                    value={line.partyId}
                    emptyOptionLabel="بدون طرف حساب"
                    onValueChange={(v) =>
                      setMvLines((prev) => prev.map((it, idx) => (idx === i ? { ...it, partyId: v } : it)))
                    }
                  />
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <div className="text-[12px] text-[var(--lg-muted)]">بدهکار ({unitLabel})</div>
                  <PriceInput
                    value={line.debitInput}
                    onValueChange={(v) =>
                      setMvLines((prev) =>
                        prev.map((it, idx) => (idx === i ? { ...it, debitInput: v, creditInput: v ? '' : it.creditInput } : it))
                      )
                    }
                    placeholder="0"
                  />
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <div className="text-[12px] text-[var(--lg-muted)]">بستانکار ({unitLabel})</div>
                  <PriceInput
                    value={line.creditInput}
                    onValueChange={(v) =>
                      setMvLines((prev) =>
                        prev.map((it, idx) => (idx === i ? { ...it, creditInput: v, debitInput: v ? '' : it.debitInput } : it))
                      )
                    }
                    placeholder="0"
                  />
                </div>
                <div className="sm:col-span-1 flex justify-end">
                  <Button
                    variant="glass"
                    size="sm"
                    disabled={mvLines.length <= 2}
                    aria-label="حذف ردیف"
                    icon={<Trash2 className="h-3.5 w-3.5" />}
                    onClick={() => setMvLines((prev) => prev.filter((_, idx) => idx !== i))}
                  />
                </div>
              </div>
            ))}
          </div>
          <Button
            variant="glass"
            size="sm"
            icon={<Plus className="h-3.5 w-3.5" />}
            onClick={() =>
              setMvLines((prev) => [
                ...prev,
                { accountId: '', partyId: '', debitInput: '', creditInput: '', description: '' },
              ])
            }
          >
            افزودن ردیف جدید
          </Button>
        </div>
      </Modal>

      {/* Account Add/Edit Modal */}
      <Modal
        open={accModalOpen}
        onOpenChange={setAccModalOpen}
        title={editingAcc ? 'ویرایش حساب' : 'تعریف حساب جدید'}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setAccModalOpen(false)}>انصراف</Button>
            <Button variant="filled" loading={savingAcc} onClick={handleSaveAccount}>ذخیره</Button>
          </div>
        }
      >
        <div className="w-full max-w-lg space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <div className="text-[13px] text-[var(--lg-muted)]">کد حساب *</div>
              <Input value={accCode} onValueChange={setAccCode} disabled={Boolean(editingAcc?.isSystem)} />
            </div>
            <div className="space-y-1">
              <div className="text-[13px] text-[var(--lg-muted)]">نام حساب *</div>
              <Input value={accName} onValueChange={setAccName} />
            </div>
            <div className="sm:col-span-2 space-y-1">
              <div className="text-[13px] text-[var(--lg-muted)]">ماهیت</div>
              <GlassSelect
                disabled={Boolean(editingAcc?.isSystem)}
                value={accType}
                onValueChange={(v) => setAccType(v as AccountType)}
                items={Object.entries(ACCOUNT_TYPE_LABELS).map(([k, v]) => ({ value: k, label: v }))}
              />
            </div>
          </div>
          <CollapsibleDetails>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <div className="text-[13px] text-[var(--lg-muted)]">سطح</div>
                <GlassSelect
                  value={accLevel}
                  onValueChange={(v) => setAccLevel(v as AccountLevel)}
                  items={Object.entries(ACCOUNT_LEVEL_LABELS).map(([k, v]) => ({ value: k, label: v }))}
                />
              </div>
              <div className="space-y-1">
                <div className="text-[13px] text-[var(--lg-muted)]">حساب والد</div>
                <GlassSelect
                  value={accParentId}
                  onValueChange={setAccParentId}
                  items={[
                    { value: '', label: 'بدون والد (سطح اول)' },
                    ...accounts.map((a) => ({ value: String(a.id), label: `${a.code} — ${a.name}` })),
                  ]}
                />
              </div>
              <div className="sm:col-span-2">
                <Textarea label="توضیحات" rows={2} value={accDesc} onChange={(e) => setAccDesc(e.target.value)} />
              </div>
              <div className="sm:col-span-2 flex items-center gap-2">
                <Switch checked={accActive} onCheckedChange={setAccActive} />
                <span className="text-[13px]">حساب فعال باشد</span>
              </div>
            </div>
          </CollapsibleDetails>
        </div>
      </Modal>

      {/* Create Fiscal Year Modal */}
      <Modal
        open={fyModalOpen}
        onOpenChange={setFyModalOpen}
        title="تعریف سال مالی جدید"
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setFyModalOpen(false)}>انصراف</Button>
            <Button variant="filled" loading={savingFy} onClick={handleCreateFiscalYear}>ذخیره</Button>
          </div>
        }
      >
        <div className="w-full max-w-md space-y-3">
          <div className="space-y-1">
            <div className="text-xs text-[var(--lg-muted)]">نام سال مالی *</div>
            <Input value={fyName} onValueChange={setFyName} placeholder="مثلاً: سال مالی ۱۴۰۶" />
          </div>
          <JalaliDatePicker label="تاریخ شروع" value={fyStart} onChange={setFyStart} />
          <JalaliDatePicker label="تاریخ پایان" value={fyEnd} onChange={setFyEnd} />
        </div>
      </Modal>

      {/* Close Fiscal Year Modal */}
      <Modal
        open={Boolean(closeModalFy)}
        onOpenChange={(o) => !o && setCloseModalFy(null)}
        title={closeModalFy ? `بستن ${closeModalFy.name}` : 'بستن سال مالی'}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setCloseModalFy(null)}>انصراف</Button>
            <Button variant="filled" loading={closingFy} onClick={handleCloseFiscalYear}>
              تأیید و صدور سند اختتامیه و افتتاحیه
            </Button>
          </div>
        }
      >
        <div className="w-full max-w-md space-y-3 text-xs leading-6">
          <p className="text-[var(--lg-muted)]">
            با تأیید این عملیات، تمام حساب‌های درآمد و هزینه بسته و سود/زیان خالص به حساب «سود و زیان انباشته» منتقل می‌شود.
            سپس سال مالی جدید ایجاد و مانده حساب‌های دارایی، بدهی و سرمایه به عنوان سند افتتاحیه صادر می‌گردد.
          </p>
          <div className="space-y-1">
            <div className="font-medium text-[var(--lg-foreground)]">نام سال مالی جدید *</div>
            <Input value={nextYearName} onValueChange={setNextYearName} placeholder="مثلاً: سال مالی ۱۴۰۶" />
          </div>
        </div>
      </Modal>
    </AppLayout>
  );
}

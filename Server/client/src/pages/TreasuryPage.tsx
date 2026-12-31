import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Button,
  Input,
  Menu,
  Modal,
  SegmentedControl,
  Sheet,
  Switch,
} from 'glisse';
import {
  ArrowLeftRight,
  Banknote,
  Building2,
  Calculator,
  CreditCard,
  Edit,
  Plus,
  Receipt,
  Wallet,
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
import { IssuedChecksTab } from '../components/treasury/IssuedChecksTab.tsx';
import { apiGet, apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { formatMoney, parseNumberInput } from '../../../shared/normalize.ts';
import { formatJalali, todayIsoDate } from '../../../shared/jalali.ts';
import {
  CASH_BANK_TYPE_LABELS,
  PAYMENT_METHOD_LABELS,
  type CashBankAccount,
  type CashBankType,
  type DailyCashClosing,
  type DailyClosingPreview,
  type ExpenseCategory,
  type PaginatedResult,
  type TreasuryTransaction,
} from '../../../shared/types.ts';

export function TreasuryPage() {
  const { settings, user, hasFeature } = useAuth();
  const checksOn = hasFeature('checks');
  const currency = settings.displayCurrency;
  const divisor = currency === 'toman' ? 10 : 1;
  const unitLabel = currency === 'toman' ? 'تومان' : 'ریال';
  const canManage = user && ['admin', 'accountant'].includes(user.role);

  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTab] = useState<'accounts' | 'transactions' | 'issuedChecks' | 'expenses' | 'closing'>('accounts');
  const [createCheckSignal, setCreateCheckSignal] = useState(0);
  const [accounts, setAccounts] = useState<CashBankAccount[]>([]);
  const [expenseCats, setExpenseCats] = useState<ExpenseCategory[]>([]);

  // Transactions
  const [txs, setTxs] = useState<TreasuryTransaction[]>([]);
  const [txTotal, setTxTotal] = useState(0);
  const [txPage, setTxPage] = useState(1);
  const [txTotalPages, setTxTotalPages] = useState(1);
  const [txAccountFilter, setTxAccountFilter] = useState('');
  const [txDirFilter, setTxDirFilter] = useState('');
  const [txLoading, setTxLoading] = useState(false);
  const [detailTx, setDetailTx] = useState<TreasuryTransaction | null>(null);

  // Account Modal
  const [accModalOpen, setAccModalOpen] = useState(false);
  const [editingAcc, setEditingAcc] = useState<CashBankAccount | null>(null);
  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<CashBankType>('cash');
  const [accBankName, setAccBankName] = useState('');
  const [accNumber, setAccNumber] = useState('');
  const [accCard, setAccCard] = useState('');
  const [accIban, setAccIban] = useState('');
  const [accOpening, setAccOpening] = useState('0');
  const [accActive, setAccActive] = useState(true);
  const [accNote, setAccNote] = useState('');
  const [savingAcc, setSavingAcc] = useState(false);

  // Receipt / Payment / Expense Modal
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [payDir, setPayDir] = useState<'in' | 'out'>('in');
  const [payMethod, setPayMethod] = useState<'cash' | 'card' | 'transfer' | 'expense'>('cash');
  const [payAccountId, setPayAccountId] = useState('');
  const [payPartyId, setPayPartyId] = useState('');
  const [payExpCatId, setPayExpCatId] = useState('');
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState(todayIsoDate());
  const [payRef, setPayRef] = useState('');
  const [payNote, setPayNote] = useState('');
  const [savingPay, setSavingPay] = useState(false);

  // Transfer Modal
  const [trModalOpen, setTrModalOpen] = useState(false);
  const [trFromId, setTrFromId] = useState('');
  const [trToId, setTrToId] = useState('');
  const [trAmount, setTrAmount] = useState('');
  const [trDate, setTrDate] = useState(todayIsoDate());
  const [trRef, setTrRef] = useState('');
  const [trNote, setTrNote] = useState('');
  const [savingTr, setSavingTr] = useState(false);

  // Expense Category Modal
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<ExpenseCategory | null>(null);
  const [catName, setCatName] = useState('');
  const [catNote, setCatNote] = useState('');
  const [catActive, setCatActive] = useState(true);
  const [savingCat, setSavingCat] = useState(false);

  // Daily Closing
  const [closeAccountId, setCloseAccountId] = useState('');
  const [closeDate, setCloseDate] = useState(todayIsoDate());
  const [closePreview, setClosePreview] = useState<DailyClosingPreview | null>(null);
  const [countedInput, setCountedInput] = useState('');
  const [closeNote, setCloseNote] = useState('');
  const [closings, setClosings] = useState<DailyCashClosing[]>([]);
  const [savingClose, setSavingClose] = useState(false);

  const loadBase = useCallback(async () => {
    try {
      const [accRes, catRes] = await Promise.all([
        apiGet('/api/treasury/accounts'),
        apiGet('/api/treasury/expense-categories'),
      ]);
      setAccounts(accRes.items);
      setExpenseCats(catRes.items);
      if (accRes.items.length > 0 && !closeAccountId) {
        const cash = accRes.items.find((a) => a.type === 'cash') || accRes.items[0];
        setCloseAccountId(String(cash.id));
      }
    } catch {
      // ignore
    }
  }, [closeAccountId]);

  const loadTransactions = useCallback(async () => {
    setTxLoading(true);
    try {
      const params = new URLSearchParams({ page: String(txPage), pageSize: '20' });
      if (txAccountFilter) params.set('cashBankId', txAccountFilter);
      if (txDirFilter) params.set('direction', txDirFilter);
      const res = await apiRequest<PaginatedResult<TreasuryTransaction>>(
        `/api/treasury/transactions?${params.toString()}`
      );
      setTxs(res.items);
      setTxTotal(res.total);
      setTxTotalPages(res.totalPages);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت گردش مالی ناموفق بود.');
    } finally {
      setTxLoading(false);
    }
  }, [txPage, txAccountFilter, txDirFilter]);

  const loadClosings = useCallback(async () => {
    try {
      const res = await apiRequest<{ items: DailyCashClosing[] }>('/api/treasury/closings');
      setClosings(res.items);
    } catch {
      // ignore
    }
  }, []);

  const loadClosingPreview = useCallback(async () => {
    if (!closeAccountId || !closeDate) return;
    try {
      const res = await apiRequest<DailyClosingPreview>(
        `/api/treasury/closings/preview?cashBankId=${closeAccountId}&closingDate=${closeDate}`
      );
      setClosePreview(res);
      if (res.alreadyClosed) {
        setCountedInput(String(res.alreadyClosed.countedRial / divisor));
      } else {
        setCountedInput(String(res.expectedRial / divisor));
      }
    } catch {
      setClosePreview(null);
    }
  }, [closeAccountId, closeDate, divisor]);

  useEffect(() => {
    void loadBase();
  }, [loadBase]);

  useEffect(() => {
    if (tab === 'transactions') void loadTransactions();
    if (tab === 'closing') {
      void loadClosings();
      void loadClosingPreview();
    }
  }, [tab, loadTransactions, loadClosings, loadClosingPreview]);

  const openAccModal = (acc: CashBankAccount | null) => {
    setEditingAcc(acc);
    if (acc) {
      setAccName(acc.name);
      setAccType(acc.type);
      setAccBankName(acc.bankName);
      setAccNumber(acc.accountNumber);
      setAccCard(acc.cardNumber);
      setAccIban(acc.iban);
      setAccOpening(String(acc.openingBalanceRial / divisor));
      setAccActive(acc.isActive);
      setAccNote(acc.note);
    } else {
      setAccName('');
      setAccType('bank');
      setAccBankName('');
      setAccNumber('');
      setAccCard('');
      setAccIban('');
      setAccOpening('0');
      setAccActive(true);
      setAccNote('');
    }
    setAccModalOpen(true);
  };

  const handleSaveAcc = async () => {
    setSavingAcc(true);
    try {
      const payload = {
        name: accName,
        type: accType,
        bankName: accBankName,
        accountNumber: accNumber,
        cardNumber: accCard,
        iban: accIban,
        openingBalanceRial: Math.round((parseNumberInput(accOpening) || 0) * divisor),
        isActive: accActive,
        note: accNote,
      };
      if (editingAcc) {
        await apiRequest(`/api/treasury/accounts/${editingAcc.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        toast.success('مشخصات حساب به‌روزرسانی شد.');
      } else {
        await apiRequest('/api/treasury/accounts', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        toast.success('حساب جدید ثبت شد.');
      }
      setAccModalOpen(false);
      void loadBase();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ذخیره حساب ناموفق بود.');
    } finally {
      setSavingAcc(false);
    }
  };

  const openPayModal = useCallback(
    (dir: 'in' | 'out', method: 'cash' | 'card' | 'transfer' | 'expense') => {
      setPayDir(dir);
      setPayMethod(method);
      setPayAccountId(accounts[0] ? String(accounts[0].id) : '');
      setPayPartyId('');
      setPayExpCatId(expenseCats[0] ? String(expenseCats[0].id) : '');
      setPayAmount('');
      setPayDate(todayIsoDate());
      setPayRef('');
      setPayNote('');
      setPayModalOpen(true);
    },
    [accounts, expenseCats]
  );

  useEffect(() => {
    if (searchParams.get('action') === 'receive') {
      if (accounts.length > 0) {
        openPayModal('in', 'cash');
        const next = new URLSearchParams(searchParams);
        next.delete('action');
        setSearchParams(next, { replace: true });
      }
    }
  }, [searchParams, setSearchParams, accounts.length, openPayModal]);

  const handleSavePay = async () => {
    const amtRial = Math.round((parseNumberInput(payAmount) || 0) * divisor);
    if (!payAccountId || amtRial <= 0) {
      toast.error('حساب و مبلغ معتبر را وارد کنید.');
      return;
    }
    setSavingPay(true);
    try {
      await apiRequest('/api/treasury/payments', {
        method: 'POST',
        body: JSON.stringify({
          direction: payDir,
          method: payMethod,
          cashBankId: Number(payAccountId),
          partyId: payMethod === 'expense' ? null : payPartyId ? Number(payPartyId) : null,
          expenseCategoryId: payMethod === 'expense' && payExpCatId ? Number(payExpCatId) : null,
          amountRial: amtRial,
          paymentDate: payDate,
          referenceNo: payRef,
          note: payNote,
        }),
      });
      toast.success(
        payMethod === 'expense'
          ? 'هزینه فروشگاه ثبت شد.'
          : payDir === 'in'
            ? 'دریافت وجه ثبت شد.'
            : 'پرداخت وجه ثبت شد.'
      );
      setPayModalOpen(false);
      void loadBase();
      void loadTransactions();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ثبت تراکنش ناموفق بود.');
    } finally {
      setSavingPay(false);
    }
  };

  const openTransferModal = () => {
    setTrFromId(accounts[0] ? String(accounts[0].id) : '');
    setTrToId(accounts[1] ? String(accounts[1].id) : '');
    setTrAmount('');
    setTrDate(todayIsoDate());
    setTrRef('');
    setTrNote('');
    setTrModalOpen(true);
  };

  const handleSaveTransfer = async () => {
    const amtRial = Math.round((parseNumberInput(trAmount) || 0) * divisor);
    if (!trFromId || !trToId || amtRial <= 0) {
      toast.error('حساب مبدأ، مقصد و مبلغ را وارد کنید.');
      return;
    }
    setSavingTr(true);
    try {
      await apiRequest('/api/treasury/transfers', {
        method: 'POST',
        body: JSON.stringify({
          fromCashBankId: Number(trFromId),
          toCashBankId: Number(trToId),
          amountRial: amtRial,
          paymentDate: trDate,
          referenceNo: trRef,
          note: trNote,
        }),
      });
      toast.success('انتقال وجه بین حساب‌ها ثبت شد.');
      setTrModalOpen(false);
      void loadBase();
      void loadTransactions();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'انتقال وجه ناموفق بود.');
    } finally {
      setSavingTr(false);
    }
  };

  const openCatModal = (c: ExpenseCategory | null) => {
    setEditingCat(c);
    setCatName(c?.name || '');
    setCatNote(c?.note || '');
    setCatActive(c ? c.isActive : true);
    setCatModalOpen(true);
  };

  const handleSaveCat = async () => {
    setSavingCat(true);
    try {
      const payload = { name: catName, note: catNote, isActive: catActive };
      if (editingCat) {
        await apiRequest(`/api/treasury/expense-categories/${editingCat.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        toast.success('سرفصل هزینه ویرایش شد.');
      } else {
        await apiRequest('/api/treasury/expense-categories', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        toast.success('سرفصل هزینه جدید اضافه شد.');
      }
      setCatModalOpen(false);
      void loadBase();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ذخیره سرفصل ناموفق بود.');
    } finally {
      setSavingCat(false);
    }
  };

  const handleSubmitClosing = async () => {
    if (!closeAccountId || !closeDate) return;
    const countedRial = Math.round((parseNumberInput(countedInput) || 0) * divisor);
    setSavingClose(true);
    try {
      await apiRequest('/api/treasury/closings', {
        method: 'POST',
        body: JSON.stringify({
          cashBankId: Number(closeAccountId),
          closingDate: closeDate,
          countedRial,
          note: closeNote,
        }),
      });
      toast.success('بستن روزانه صندوق با موفقیت ثبت شد.');
      setCloseNote('');
      void loadClosingPreview();
      void loadClosings();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ثبت بستن صندوق ناموفق بود.');
    } finally {
      setSavingClose(false);
    }
  };

  const totalBalance = accounts
    .filter((a) => a.isActive)
    .reduce((acc, a) => acc + a.currentBalanceRial, 0);

  const txColumns: ColumnDef<TreasuryTransaction>[] = [
    {
      key: 'paymentDate',
      header: 'تاریخ',
      render: (t) => <span className="text-[13px] tabular-nums">{formatJalali(t.paymentDate, false)}</span>,
    },
    {
      key: 'direction',
      header: 'نوع',
      render: (t) => (
        <Badge
          tone={
            t.direction === 'in'
              ? 'success'
              : t.direction === 'transfer'
                ? 'accent'
                : t.method === 'expense'
                  ? 'warning'
                  : 'danger'
          }
        >
          {t.direction === 'in'
            ? 'دریافت'
            : t.direction === 'transfer'
              ? 'انتقال'
              : t.method === 'expense'
                ? 'هزینه'
                : 'پرداخت'}
        </Badge>
      ),
    },
    {
      key: 'account',
      header: 'صندوق / حساب',
      render: (t) => (
        <div className="text-[14px]">
          <span className="font-medium">{t.cashBankName || '—'}</span>
          {t.targetCashBankName && (
            <span className="text-[var(--lg-muted)]"> ← {t.targetCashBankName}</span>
          )}
        </div>
      ),
    },
    {
      key: 'subject',
      header: 'بابت',
      render: (t) => (
        <div className="text-[14px]">
          {t.expenseCategoryName || t.partyName || t.invoiceNumber || PAYMENT_METHOD_LABELS[t.method]}
        </div>
      ),
    },
    {
      key: 'amount',
      header: 'مبلغ',
      align: 'left',
      render: (t) => (
        <span
          className={`text-[14px] font-bold tabular-nums ${
            t.direction === 'in'
              ? 'text-[var(--app-success)]'
              : t.direction === 'out'
                ? 'text-[var(--app-danger)]'
                : ''
          }`}
        >
          {t.direction === 'in' ? '+' : t.direction === 'out' ? '-' : ''}
          {formatMoney(t.amountRial, currency)}
        </span>
      ),
    },
  ];

  const countedPreviewRial = Math.round((parseNumberInput(countedInput) || 0) * divisor);
  const diffPreviewRial = closePreview ? countedPreviewRial - closePreview.expectedRial : 0;

  return (
    <AppLayout
      title="صندوق و بانک"
      subtitle="مدیریت دریافت و پرداخت، کارتخوان‌ها، هزینه‌ها و بستن روزانه صندوق"
      toolbarActions={
        <div className="flex items-center gap-2">
          <Button variant="filled" size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => openPayModal('in', 'cash')}>
            دریافت پول
          </Button>
          <Menu
            aria-label="سایر عملیات"
            align="end"
            items={[
              { label: 'ثبت پرداخت', onSelect: () => openPayModal('out', 'cash') },
              { label: 'ثبت هزینه فروشگاه', onSelect: () => openPayModal('out', 'expense') },
              ...(canManage
                ? [
                    ...(checksOn
                      ? [
                          {
                            label: 'ثبت چک ارسالی',
                            onSelect: () => {
                              setTab('issuedChecks');
                              setCreateCheckSignal((n) => n + 1);
                            },
                          },
                        ]
                      : []),
                    { label: 'انتقال بین حساب‌ها', onSelect: openTransferModal },
                    { label: 'حساب / صندوق جدید', onSelect: () => openAccModal(null) },
                  ]
                : []),
            ]}
          />
        </div>
      }
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedControl
            value={tab === 'issuedChecks' && !checksOn ? 'accounts' : tab}
            onValueChange={(v) => setTab(v as typeof tab)}
            items={[
              { value: 'accounts', label: 'صندوق و حساب‌ها' },
              { value: 'transactions', label: 'تراکنش‌ها و انتقال' },
              ...(checksOn ? [{ value: 'issuedChecks', label: 'چک‌های ارسالی' }] : []),
              { value: 'expenses', label: 'سرفصل هزینه‌ها' },
              { value: 'closing', label: 'بستن روزانه صندوق' },
            ]}
          />
          <div className="text-[13px] text-[var(--lg-muted)]">
            موجودی کل نقد و بانک:{' '}
            <strong className="text-[15px] text-[var(--lg-foreground)]">
              {formatMoney(totalBalance, currency)}
            </strong>
          </div>
        </div>

        {tab === 'accounts' && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <Button variant="glass" size="sm" icon={<Banknote className="h-4 w-4" />} onClick={() => openPayModal('out', 'cash')}>
                ثبت پرداخت
              </Button>
              <Button variant="glass" size="sm" icon={<Receipt className="h-4 w-4" />} onClick={() => openPayModal('out', 'expense')}>
                ثبت هزینه
              </Button>
              {canManage && (
                <>
                  <Button variant="glass" size="sm" icon={<ArrowLeftRight className="h-4 w-4" />} onClick={openTransferModal}>
                    انتقال بین حساب‌ها
                  </Button>
                  <Button variant="glass" size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => openAccModal(null)}>
                    حساب / صندوق جدید
                  </Button>
                </>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {accounts.map((acc) => {
                const Icon = acc.type === 'cash' ? Wallet : acc.type === 'pos' ? CreditCard : Building2;
                return (
                  <Card key={acc.id}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--app-surface-subtle)] text-[var(--lg-muted)]">
                          <Icon className="h-5 w-5" />
                        </div>
                        <div className="min-w-0">
                          <div className="truncate font-bold text-sm">{acc.name}</div>
                          <div className="text-xs text-[var(--lg-muted)]">
                            {CASH_BANK_TYPE_LABELS[acc.type]}
                            {acc.bankName ? ` · ${acc.bankName}` : ''}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Badge tone={acc.isActive ? 'success' : 'neutral'}>
                          {acc.isActive ? 'فعال' : 'غیرفعال'}
                        </Badge>
                        {canManage && (
                          <Button
                            variant="glass"
                            size="sm"
                            aria-label="ویرایش حساب"
                            icon={<Edit className="h-3.5 w-3.5" />}
                            onClick={() => openAccModal(acc)}
                          />
                        )}
                      </div>
                    </div>

                    <div className="mt-5 rounded-[12px] bg-[var(--app-surface-subtle)] px-4 py-3.5">
                      <div className="text-[12.5px] font-medium text-[var(--app-text-muted)]">موجودی فعلی</div>
                      <div className={`kpi-value mt-1 text-[22px] font-bold ${acc.currentBalanceRial < 0 ? 'text-[var(--app-danger)]' : 'text-[var(--app-text)]'}`}>
                        {formatMoney(acc.currentBalanceRial, currency)}
                      </div>
                    </div>

                    {(acc.accountNumber || acc.cardNumber || acc.iban) && (
                      <div className="mt-3.5 space-y-1 text-[12.5px] text-[var(--app-text-muted)]" dir="ltr">
                        {acc.accountNumber && <div>ACC: {acc.accountNumber}</div>}
                        {acc.cardNumber && <div>CARD: {acc.cardNumber}</div>}
                        {acc.iban && <div>IBAN: {acc.iban}</div>}
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          </div>
        )}

        {tab === 'transactions' && (
          <Card>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="w-48">
                  <GlassSelect
                    value={txAccountFilter}
                    onValueChange={(v) => {
                      setTxAccountFilter(v);
                      setTxPage(1);
                    }}
                    items={[
                      { value: '', label: 'همه حساب‌ها' },
                      ...accounts.map((a) => ({ value: String(a.id), label: a.name })),
                    ]}
                  />
                </div>
                <div className="w-40">
                  <GlassSelect
                    value={txDirFilter}
                    onValueChange={(v) => {
                      setTxDirFilter(v);
                      setTxPage(1);
                    }}
                    items={[
                      { value: '', label: 'همه انواع' },
                      { value: 'in', label: 'دریافت‌ها' },
                      { value: 'out', label: 'پرداخت و هزینه' },
                      { value: 'transfer', label: 'انتقال‌ها' },
                    ]}
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="glass" size="sm" onClick={() => openPayModal('in', 'cash')}>دریافت</Button>
                <Button variant="glass" size="sm" onClick={() => openPayModal('out', 'cash')}>پرداخت</Button>
                <Button variant="glass" size="sm" onClick={() => openPayModal('out', 'expense')}>هزینه</Button>
                {canManage && (
                  <Button variant="glass" size="sm" icon={<ArrowLeftRight className="h-3.5 w-3.5" />} onClick={openTransferModal}>
                    انتقال
                  </Button>
                )}
              </div>
            </div>

            <DataTable
              columns={txColumns}
              rows={txs}
              rowKey={(r) => r.id}
              loading={txLoading}
              page={txPage}
              total={txTotal}
              totalPages={txTotalPages}
              onPageChange={setTxPage}
              onRowClick={(t) => setDetailTx(t)}
              emptyTitle="تراکنش مالی ثبت نشده است"
            />
          </Card>
        )}

        {tab === 'issuedChecks' && checksOn && (
          <IssuedChecksTab
            currency={currency}
            accounts={accounts}
            canManage={Boolean(canManage)}
            openCreateSignal={createCheckSignal}
            onCreateSignalHandled={() => setCreateCheckSignal(0)}
            onBalanceChanged={() => {
              void loadBase();
              void loadTransactions();
            }}
          />
        )}

        {tab === 'expenses' && (
          <Card>
            <CardHeader
              title="سرفصل هزینه‌های فروشگاه"
              subtitle="دسته‌بندی هزینه‌های جاری مثل اجاره، قبوض، حقوق و حمل‌ونقل"
              action={
                canManage ? (
                  <Button variant="glass" size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => openCatModal(null)}>
                    سرفصل جدید
                  </Button>
                ) : null
              }
            />
            <div className="divide-y divide-[var(--lg-separator)]">
              {expenseCats.map((c) => (
                <div key={c.id} className="flex items-center justify-between gap-3 py-3">
                  <div>
                    <div className="font-semibold text-sm">{c.name}</div>
                    {c.note && <div className="text-xs text-[var(--lg-muted)]">{c.note}</div>}
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={c.isActive ? 'success' : 'neutral'}>
                      {c.isActive ? 'فعال' : 'غیرفعال'}
                    </Badge>
                    {canManage && (
                      <Button
                        variant="glass"
                        size="sm"
                        aria-label="ویرایش سرفصل"
                        icon={<Edit className="h-3.5 w-3.5" />}
                        onClick={() => openCatModal(c)}
                      />
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        )}

        {tab === 'closing' && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-5">
            <Card className="lg:col-span-2">
              <CardHeader
                title="ثبت بستن روزانه صندوق"
                subtitle="مقایسه موجودی شمارش‌شده با موجودی مورد انتظار سیستم"
              />
              <div className="space-y-3.5">
                <div className="space-y-1">
                  <div className="text-xs font-medium text-[var(--lg-muted)]">انتخاب صندوق / حساب</div>
                  <GlassSelect
                    value={closeAccountId}
                    onValueChange={setCloseAccountId}
                    items={accounts.map((a) => ({ value: String(a.id), label: a.name }))}
                  />
                </div>
                <JalaliDatePicker label="تاریخ بستن صندوق" value={closeDate} onChange={setCloseDate} />

                {closePreview && (
                  <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-3 space-y-2 text-xs tabular-nums">
                    <div className="flex justify-between">
                      <span className="text-[var(--lg-muted)]">مانده ابتدای روز:</span>
                      <span className="font-medium">{formatMoney(closePreview.openingRial, currency)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--lg-muted)]">مجموع ورودی روز:</span>
                      <span className="font-medium text-[var(--app-success)]">+ {formatMoney(closePreview.totalInRial, currency)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--lg-muted)]">مجموع خروجی روز:</span>
                      <span className="font-medium text-[var(--app-danger)]">- {formatMoney(closePreview.totalOutRial, currency)}</span>
                    </div>
                    <div className="flex justify-between border-t border-[var(--lg-separator)] pt-2 font-bold text-sm">
                      <span>موجودی مورد انتظار:</span>
                      <span>{formatMoney(closePreview.expectedRial, currency)}</span>
                    </div>
                  </div>
                )}

                {closePreview?.alreadyClosed ? (
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs space-y-1">
                    <div className="font-semibold text-emerald-700 dark:text-emerald-300">
                      صندوق برای این تاریخ قبلاً بسته شده است.
                    </div>
                    <div>شمارش‌شده: {formatMoney(closePreview.alreadyClosed.countedRial, currency)}</div>
                    <div>مغایرت: {formatMoney(closePreview.alreadyClosed.differenceRial, currency)}</div>
                  </div>
                ) : (
                  <>
                    <div className="space-y-1">
                      <div className="text-xs font-medium text-[var(--lg-muted)]">مبلغ شمارش‌شده ({unitLabel})</div>
                      <Input value={countedInput} onValueChange={setCountedInput} dir="ltr" className="text-right tabular-nums" />
                    </div>
                    {closePreview && (
                      <div className="flex items-center justify-between text-xs rounded-lg border border-[var(--app-border)] px-3 py-2">
                        <span>مغایرت (کسری / مازاد):</span>
                        <Badge tone={diffPreviewRial === 0 ? 'success' : diffPreviewRial > 0 ? 'accent' : 'danger'}>
                          {diffPreviewRial === 0
                            ? 'تراز (۰)'
                            : `${diffPreviewRial > 0 ? 'مازاد' : 'کسری'}: ${formatMoney(Math.abs(diffPreviewRial), currency)}`}
                        </Badge>
                      </div>
                    )}
                    <Textarea label="توضیح (اختیاری)" rows={2} value={closeNote} onChange={(e) => setCloseNote(e.target.value)} />
                    <Button
                      variant="filled"
                      loading={savingClose}
                      icon={<Calculator className="h-4 w-4" />}
                      onClick={handleSubmitClosing}
                      className="w-full"
                    >
                      تأیید و بستن صندوق
                    </Button>
                  </>
                )}
              </div>
            </Card>

            <Card className="lg:col-span-3">
              <CardHeader title="سوابق بستن صندوق" />
              <div className="divide-y divide-[var(--lg-separator)]">
                {closings.length === 0 ? (
                  <div className="py-10 text-center text-xs text-[var(--lg-muted)]">
                    هنوز سابقه بستن صندوق ثبت نشده است.
                  </div>
                ) : (
                  closings.map((cl) => (
                    <div key={cl.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                      <div>
                        <div className="font-semibold text-sm">
                          {cl.cashBankName} · <span className="tabular-nums">{formatJalali(cl.closingDate, false)}</span>
                        </div>
                        <div className="text-[var(--lg-muted)] mt-0.5 tabular-nums">
                          انتظار: {formatMoney(cl.expectedRial, currency)} · شمارش: {formatMoney(cl.countedRial, currency)}
                          {cl.closedByName ? ` · ${cl.closedByName}` : ''}
                        </div>
                      </div>
                      <Badge tone={cl.differenceRial === 0 ? 'success' : cl.differenceRial > 0 ? 'accent' : 'danger'}>
                        {cl.differenceRial === 0
                          ? 'تراز'
                          : `${cl.differenceRial > 0 ? '+' : '-'}${formatMoney(Math.abs(cl.differenceRial), currency)}`}
                      </Badge>
                    </div>
                  ))
                )}
              </div>
            </Card>
          </div>
        )}
      </div>

      {/* Account Modal */}
      <Modal
        open={accModalOpen}
        onOpenChange={setAccModalOpen}
        title={editingAcc ? 'ویرایش حساب / صندوق' : 'تعریف حساب یا صندوق جدید'}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setAccModalOpen(false)}>انصراف</Button>
            <Button variant="filled" loading={savingAcc} onClick={handleSaveAcc}>ذخیره</Button>
          </div>
        }
      >
        <div className="w-full max-w-lg space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2 space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">نام حساب / صندوق *</div>
              <Input value={accName} onValueChange={setAccName} />
            </div>
            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">نوع</div>
              <GlassSelect
                value={accType}
                onValueChange={(v) => setAccType(v as CashBankType)}
                items={[
                  { value: 'cash', label: 'صندوق نقدی' },
                  { value: 'bank', label: 'حساب بانکی' },
                  { value: 'pos', label: 'دستگاه کارتخوان' },
                ]}
              />
            </div>
            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">موجودی اول دوره ({unitLabel})</div>
              <Input value={accOpening} onValueChange={setAccOpening} dir="ltr" className="text-right tabular-nums" />
            </div>
          </div>

          <CollapsibleDetails>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">نام بانک</div>
                <Input value={accBankName} onValueChange={setAccBankName} />
              </div>
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">شماره حساب</div>
                <Input value={accNumber} onValueChange={setAccNumber} dir="ltr" className="text-right tabular-nums" />
              </div>
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">شماره کارت</div>
                <Input value={accCard} onValueChange={setAccCard} dir="ltr" className="text-right tabular-nums" />
              </div>
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">شماره شبا</div>
                <Input value={accIban} onValueChange={setAccIban} dir="ltr" className="text-right tabular-nums" />
              </div>
              <div className="sm:col-span-2">
                <Textarea label="توضیحات" rows={2} value={accNote} onChange={(e) => setAccNote(e.target.value)} />
              </div>
              <label className="sm:col-span-2 flex items-center justify-between rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] px-3 py-2 text-[13px]">
                <span>حساب فعال باشد</span>
                <Switch checked={accActive} onCheckedChange={setAccActive} />
              </label>
            </div>
          </CollapsibleDetails>
        </div>
      </Modal>

      {/* Receipt / Payment / Expense Modal */}
      <Modal
        open={payModalOpen}
        onOpenChange={setPayModalOpen}
        title={payMethod === 'expense' ? 'ثبت هزینه فروشگاه' : payDir === 'in' ? 'ثبت دریافت وجه' : 'ثبت پرداخت وجه'}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setPayModalOpen(false)}>انصراف</Button>
            <Button variant="filled" loading={savingPay} onClick={handleSavePay}>ثبت</Button>
          </div>
        }
      >
        <div className="w-full max-w-lg space-y-4">
          <SegmentedControl
            value={payMethod === 'expense' ? 'expense' : payDir}
            onValueChange={(v) => {
              if (v === 'expense') {
                setPayDir('out');
                setPayMethod('expense');
              } else {
                setPayDir(v as 'in' | 'out');
                setPayMethod('cash');
              }
            }}
            items={[
              { value: 'in', label: 'دریافت پول' },
              { value: 'out', label: 'پرداخت پول' },
              { value: 'expense', label: 'هزینه فروشگاه' },
            ]}
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">مبلغ ({unitLabel}) *</div>
              <Input value={payAmount} onValueChange={setPayAmount} dir="ltr" className="text-right tabular-nums" />
            </div>
            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">صندوق / حساب *</div>
              <GlassSelect
                value={payAccountId}
                onValueChange={setPayAccountId}
                items={accounts.filter((a) => a.isActive).map((a) => ({ value: String(a.id), label: a.name }))}
              />
            </div>
            {payMethod === 'expense' ? (
              <div className="sm:col-span-2 space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">نوع هزینه *</div>
                <GlassSelect
                  value={payExpCatId}
                  onValueChange={setPayExpCatId}
                  items={expenseCats.filter((c) => c.isActive).map((c) => ({ value: String(c.id), label: c.name }))}
                />
              </div>
            ) : (
              <>
                <div className="space-y-1">
                  <div className="text-[13px] font-medium text-[var(--lg-muted)]">روش پرداخت</div>
                  <GlassSelect
                    value={payMethod}
                    onValueChange={(v) => setPayMethod(v as 'cash' | 'card' | 'transfer')}
                    items={[
                      { value: 'cash', label: 'نقدی' },
                      { value: 'card', label: 'کارتخوان' },
                      { value: 'transfer', label: 'کارت‌به‌کارت / حواله' },
                    ]}
                  />
                </div>
                <div className="space-y-1">
                  <div className="text-[13px] font-medium text-[var(--lg-muted)]">مشتری / تأمین‌کننده</div>
                  <PartySearchSelect
                    value={payPartyId}
                    emptyOptionLabel="— انتخاب نشده —"
                    onValueChange={(v) => setPayPartyId(v)}
                  />
                </div>
              </>
            )}
          </div>

          <CollapsibleDetails>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <JalaliDatePicker label="تاریخ" value={payDate} onChange={setPayDate} />
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">شماره پیگیری</div>
                <Input value={payRef} onValueChange={setPayRef} dir="ltr" className="text-right tabular-nums" />
              </div>
              <div className="sm:col-span-2">
                <Textarea label="توضیحات" rows={2} value={payNote} onChange={(e) => setPayNote(e.target.value)} />
              </div>
            </div>
          </CollapsibleDetails>
        </div>
      </Modal>

      {/* Transfer Modal */}
      <Modal
        open={trModalOpen}
        onOpenChange={setTrModalOpen}
        title="انتقال وجه بین صندوق و حساب‌ها"
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setTrModalOpen(false)}>انصراف</Button>
            <Button variant="filled" loading={savingTr} onClick={handleSaveTransfer}>ثبت انتقال</Button>
          </div>
        }
      >
        <div className="w-full max-w-md space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">از حساب (مبدأ) *</div>
              <GlassSelect
                value={trFromId}
                onValueChange={setTrFromId}
                items={accounts.filter((a) => a.isActive).map((a) => ({ value: String(a.id), label: a.name }))}
              />
            </div>
            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">به حساب (مقصد) *</div>
              <GlassSelect
                value={trToId}
                onValueChange={setTrToId}
                items={accounts.filter((a) => a.isActive).map((a) => ({ value: String(a.id), label: a.name }))}
              />
            </div>
            <div className="sm:col-span-2 space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">مبلغ ({unitLabel}) *</div>
              <Input value={trAmount} onValueChange={setTrAmount} dir="ltr" className="text-right tabular-nums" />
            </div>
          </div>

          <CollapsibleDetails>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <JalaliDatePicker label="تاریخ انتقال" value={trDate} onChange={setTrDate} />
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">شماره پیگیری</div>
                <Input value={trRef} onValueChange={setTrRef} dir="ltr" className="text-right tabular-nums" />
              </div>
              <div className="sm:col-span-2">
                <Textarea label="توضیحات" rows={2} value={trNote} onChange={(e) => setTrNote(e.target.value)} />
              </div>
            </div>
          </CollapsibleDetails>
        </div>
      </Modal>

      {/* Transaction Detail Sheet */}
      <Sheet
        open={Boolean(detailTx)}
        onOpenChange={(o) => {
          if (!o) setDetailTx(null);
        }}
        title="جزئیات تراکنش"
        closeButton
      >
        {detailTx && (
          <div className="p-4 sm:p-6 space-y-4 text-[14px]">
            <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-4 space-y-2.5">
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">مبلغ:</span>
                <span
                  className={`font-bold ${
                    detailTx.direction === 'in'
                      ? 'text-[var(--app-success)]'
                      : detailTx.direction === 'out'
                        ? 'text-[var(--app-danger)]'
                        : ''
                  }`}
                >
                  {detailTx.direction === 'in' ? '+' : detailTx.direction === 'out' ? '-' : ''}
                  {formatMoney(detailTx.amountRial, currency)}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">تاریخ:</span>
                <span>{formatJalali(detailTx.paymentDate, false)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">صندوق / حساب:</span>
                <span>
                  {detailTx.cashBankName || '—'}
                  {detailTx.targetCashBankName ? ` ← ${detailTx.targetCashBankName}` : ''}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">روش:</span>
                <span>{PAYMENT_METHOD_LABELS[detailTx.method]}</span>
              </div>
              {detailTx.partyName && (
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--lg-muted)]">طرف حساب:</span>
                  <span>{detailTx.partyName}</span>
                </div>
              )}
              {detailTx.expenseCategoryName && (
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--lg-muted)]">نوع هزینه:</span>
                  <span>{detailTx.expenseCategoryName}</span>
                </div>
              )}
              {detailTx.invoiceNumber && (
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--lg-muted)]">شماره فاکتور:</span>
                  <span>{detailTx.invoiceNumber}</span>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <span className="text-[var(--lg-muted)]">شماره پیگیری:</span>
                <span dir="ltr">{detailTx.referenceNo || '—'}</span>
              </div>
              {detailTx.note && (
                <div className="border-t border-[var(--lg-separator)] pt-2.5">
                  <div className="text-[12px] text-[var(--lg-muted)] mb-1">توضیحات</div>
                  <div className="text-[13px]">{detailTx.note}</div>
                </div>
              )}
            </div>
          </div>
        )}
      </Sheet>

      {/* Expense Category Modal */}
      <Modal
        open={catModalOpen}
        onOpenChange={setCatModalOpen}
        title={editingCat ? 'ویرایش سرفصل هزینه' : 'سرفصل هزینه جدید'}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setCatModalOpen(false)}>انصراف</Button>
            <Button variant="filled" loading={savingCat} onClick={handleSaveCat}>ذخیره</Button>
          </div>
        }
      >
        <div className="w-full max-w-md space-y-3">
          <div className="space-y-1">
            <div className="text-xs font-medium text-[var(--lg-muted)]">نام سرفصل *</div>
            <Input value={catName} onValueChange={setCatName} />
          </div>
          <Textarea label="توضیحات" rows={2} value={catNote} onChange={(e) => setCatNote(e.target.value)} />
          <label className="flex items-center justify-between rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] px-3 py-2 text-xs">
            <span>فعال باشد</span>
            <Switch checked={catActive} onCheckedChange={setCatActive} />
          </label>
        </div>
      </Modal>
    </AppLayout>
  );
}

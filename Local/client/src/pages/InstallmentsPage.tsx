import { useCallback, useEffect, useMemo, useState } from 'react';
import { PriceInput } from '../components/ui/PriceInput.tsx';
import {
  Button,
  Dialog,
  Input,
  Modal,
  SearchField,
  SegmentedControl,
  Sheet,
} from 'glisse';
import {
  Banknote,
  CalendarClock,
  MessageSquare,
  Plus,
  Printer,
  Trash2,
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
import { Textarea } from '../components/ui/Textarea.tsx';
import { apiGet, apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { formatMoney, formatNumber, parseNumberInput } from '../../../shared/normalize.ts';
import { formatJalali, todayIsoDate } from '../../../shared/jalali.ts';
import {
  INSTALLMENT_PLAN_STATUS_LABELS,
  INSTALLMENT_STATUS_LABELS,
  SURCHARGE_TYPE_LABELS,
  type CashBankAccount,
  type InstallmentItem,
  type InstallmentPlan,
  type PaginatedResult,
  type SurchargeType,
} from '../../../shared/types.ts';

export function InstallmentsPage() {
  const { settings, user, hasFeature } = useAuth();
  const smsOn = hasFeature('smsReminders');
  const currency = settings.displayCurrency;
  const divisor = currency === 'toman' ? 10 : 1;
  const unitLabel = currency === 'toman' ? 'تومان' : 'ریال';
  const canCancel = user && ['admin', 'accountant'].includes(user.role);

  const [tab, setTab] = useState<'plans' | 'late'>('plans');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [plans, setPlans] = useState<InstallmentPlan[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [lateItems, setLateItems] = useState<InstallmentItem[]>([]);
  const [loading, setLoading] = useState(false);

  const [accounts, setAccounts] = useState<CashBankAccount[]>([]);

  // Create plan modal
  const [createOpen, setCreateOpen] = useState(false);
  const [partyId, setPartyId] = useState('');
  const [principal, setPrincipal] = useState('');
  const [downPayment, setDownPayment] = useState('0');
  const [downCbId, setDownCbId] = useState('');
  const [count, setCount] = useState('6');
  const [intervalDays, setIntervalDays] = useState('30');
  const [surchargeType, setSurchargeType] = useState<SurchargeType>('none');
  const [surchargeValue, setSurchargeValue] = useState('0');
  const [startDate, setStartDate] = useState(todayIsoDate());
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  // Plan detail sheet & print booklet
  const [activePlan, setActivePlan] = useState<InstallmentPlan | null>(null);
  const [printPlan, setPrintPlan] = useState<InstallmentPlan | null>(null);
  const [cancelTarget, setCancelTarget] = useState<InstallmentPlan | null>(null);

  // Pay modal
  const [payOpen, setPayOpen] = useState(false);
  const [payPlanId, setPayPlanId] = useState<number | null>(null);
  const [payInstallmentId, setPayInstallmentId] = useState<number | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payAccountId, setPayAccountId] = useState('');
  const [payMethod, setPayMethod] = useState<'cash' | 'card' | 'transfer'>('cash');
  const [payDate, setPayDate] = useState(todayIsoDate());
  const [payRef, setPayRef] = useState('');
  const [payNote, setPayNote] = useState('');
  const [paying, setPaying] = useState(false);

  const loadPlans = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: '20' });
      if (search.trim()) params.set('search', search.trim());
      const res = await apiRequest<PaginatedResult<InstallmentPlan>>(`/api/installments?${params.toString()}`);
      setPlans(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت لیست اقساط ناموفق بود.');
    } finally {
      setLoading(false);
    }
  }, [page, search]);

  const loadLate = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ items: InstallmentItem[] }>('/api/installments/late');
      setLateItems(res.items);
    } catch {
      toast.error('دریافت لیست اقساط معوق ناموفق بود.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'plans') void loadPlans();
    else void loadLate();
  }, [tab, loadPlans, loadLate]);

  useEffect(() => {
    apiGet('/api/treasury/accounts?activeOnly=true')
      .then((a) => setAccounts(a.items))
      .catch(() => {});
  }, []);

  const previewCalc = useMemo(() => {
    const pRial = Math.max(0, Math.round((parseNumberInput(principal) || 0) * divisor));
    const dRial = Math.max(0, Math.round((parseNumberInput(downPayment) || 0) * divisor));
    const c = Math.max(1, Math.min(120, Math.round(parseNumberInput(count) || 1)));
    const iv = Math.max(1, Math.round(parseNumberInput(intervalDays) || 30));
    const sv = Math.max(0, parseNumberInput(surchargeValue) || 0);
    const base = Math.max(0, pRial - dRial);
    let sur = 0;
    if (surchargeType === 'percent') sur = Math.round((base * sv) / 100);
    else if (surchargeType === 'monthly_percent') sur = Math.round((base * sv * ((c * iv) / 30)) / 100);
    else if (surchargeType === 'amount') sur = Math.round(sv * divisor);
    const totalFinanced = base + sur;
    return {
      base,
      sur,
      totalFinanced,
      perInst: Math.round(totalFinanced / c),
    };
  }, [principal, downPayment, count, intervalDays, surchargeType, surchargeValue, divisor]);

  const openCreate = () => {
    setPartyId('');
    setPrincipal('');
    setDownPayment('0');
    setDownCbId(accounts[0] ? String(accounts[0].id) : '');
    setCount('6');
    setIntervalDays('30');
    setSurchargeType('none');
    setSurchargeValue('0');
    setStartDate(todayIsoDate());
    setNote('');
    setCreateOpen(true);
  };

  const handleCreate = async () => {
    const pRial = Math.round((parseNumberInput(principal) || 0) * divisor);
    const dRial = Math.round((parseNumberInput(downPayment) || 0) * divisor);
    const svRaw = parseNumberInput(surchargeValue) || 0;
    if (!partyId || pRial <= 0) {
      toast.error('مشتری و مبلغ کل را وارد کنید.');
      return;
    }
    setSaving(true);
    try {
      const created = await apiRequest<InstallmentPlan>('/api/installments', {
        method: 'POST',
        body: JSON.stringify({
          partyId: Number(partyId),
          principalRial: pRial,
          downPaymentRial: dRial,
          downPaymentCashBankId: dRial > 0 && downCbId ? Number(downCbId) : null,
          installmentCount: Math.round(parseNumberInput(count) || 1),
          intervalDays: Math.round(parseNumberInput(intervalDays) || 30),
          surchargeType,
          surchargeValue: surchargeType === 'amount' ? Math.round(svRaw * divisor) : svRaw,
          startDate,
          note,
        }),
      });
      toast.success(`قرارداد اقساط ${created.planNumber} ایجاد شد.`);
      setCreateOpen(false);
      setActivePlan(created);
      void loadPlans();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ثبت قرارداد اقساط ناموفق بود.');
    } finally {
      setSaving(false);
    }
  };

  const openPlanDetail = async (id: number) => {
    try {
      const full = await apiRequest<InstallmentPlan>(`/api/installments/${id}`);
      setActivePlan(full);
    } catch {
      toast.error('دریافت جزئیات قرارداد ناموفق بود.');
    }
  };

  const openPayModal = (planId: number, inst: InstallmentItem | null, defaultRial: number) => {
    setPayPlanId(planId);
    setPayInstallmentId(inst?.id ?? null);
    setPayAmount(String(defaultRial / divisor));
    setPayAccountId(accounts[0] ? String(accounts[0].id) : '');
    setPayMethod('cash');
    setPayDate(todayIsoDate());
    setPayRef('');
    setPayNote('');
    setPayOpen(true);
  };

  const handlePay = async () => {
    if (!payPlanId || !payAccountId) {
      toast.error('حساب دریافت وجه را انتخاب کنید.');
      return;
    }
    const amtRial = Math.round((parseNumberInput(payAmount) || 0) * divisor);
    if (amtRial <= 0) {
      toast.error('مبلغ پرداختی باید بزرگ‌تر از صفر باشد.');
      return;
    }
    setPaying(true);
    try {
      const res = await apiRequest<{ plan: InstallmentPlan; appliedRial: number; leftoverRial: number }>(
        `/api/installments/${payPlanId}/pay`,
        {
          method: 'POST',
          body: JSON.stringify({
            installmentId: payInstallmentId,
            cashBankId: Number(payAccountId),
            method: payMethod,
            amountRial: amtRial,
            paymentDate: payDate,
            referenceNo: payRef,
            note: payNote,
          }),
        }
      );
      toast.success(
        res.leftoverRial > 0
          ? `مبلغ ${formatMoney(res.appliedRial, currency)} ثبت و تسویه کامل شد (اضافه‌پرداخت: ${formatMoney(res.leftoverRial, currency)}).`
          : `پرداخت قسط به مبلغ ${formatMoney(res.appliedRial, currency)} با موفقیت ثبت شد.`
      );
      setPayOpen(false);
      if (activePlan && activePlan.id === payPlanId) {
        setActivePlan(res.plan);
      }
      void loadPlans();
      void loadLate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ثبت پرداخت ناموفق بود.');
    } finally {
      setPaying(false);
    }
  };

  const confirmCancel = async () => {
    if (!cancelTarget) return;
    try {
      await apiRequest(`/api/installments/${cancelTarget.id}/cancel`, { method: 'POST' });
      toast.success('قرارداد اقساط لغو شد.');
      setCancelTarget(null);
      setActivePlan(null);
      void loadPlans();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'لغو قرارداد ناموفق بود.');
    }
  };

  const sendLateSms = async (inst: InstallmentItem) => {
    if (!inst.partyMobile) {
      toast.warning('شماره موبایل مشتری ثبت نشده است.');
      return;
    }
    try {
      await apiRequest('/api/reminders/sms/send', {
        method: 'POST',
        body: JSON.stringify({
          templateKey: 'installment_overdue',
          entityType: 'installment',
          entityId: inst.id,
          recipientPhone: inst.partyMobile,
        }),
      });
      toast.success('یادآور پیامکی قسط معوق ثبت شد.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ثبت پیامک یادآور ناموفق بود.');
    }
  };

  const planCols: ColumnDef<InstallmentPlan>[] = [
    {
      key: 'planNumber',
      header: 'شماره قرارداد',
      render: (p) => (
        <div className="text-[13px]">
          <div className="font-bold" dir="ltr">{p.planNumber}</div>
          <div className="text-[12px] text-[var(--lg-muted)] tabular-nums">{formatJalali(p.startDate, false)}</div>
        </div>
      ),
    },
    {
      key: 'party',
      header: 'مشتری',
      render: (p) => <div className="text-[14px] font-semibold">{p.partyName}</div>,
    },
    {
      key: 'count',
      header: 'تعداد قسط',
      render: (p) => (
        <span className="text-[13px] tabular-nums">
          {formatNumber(p.installmentCount)} قسط
        </span>
      ),
    },
    {
      key: 'amounts',
      header: 'مانده / کل',
      align: 'left',
      render: (p) => (
        <div className="text-[13px] tabular-nums">
          <div className="font-bold">{formatMoney(p.remainingTotalRial, currency)}</div>
          <div className="text-[12px] text-[var(--lg-muted)]">از {formatMoney(p.financedTotalRial, currency)}</div>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'وضعیت',
      render: (p) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={p.status === 'settled' ? 'success' : p.status === 'cancelled' ? 'neutral' : 'accent'}>
            {INSTALLMENT_PLAN_STATUS_LABELS[p.status]}
          </Badge>
          {p.overdueCount > 0 && (
            <Badge tone="danger">{formatNumber(p.overdueCount)} معوق</Badge>
          )}
        </div>
      ),
    },
  ];

  const lateCols: ColumnDef<InstallmentItem>[] = [
    {
      key: 'dueDate',
      header: 'تاریخ سررسید',
      render: (i) => (
        <span className="text-xs font-bold text-[var(--app-danger)] tabular-nums">
          {formatJalali(i.dueDate, false)}
        </span>
      ),
    },
    {
      key: 'party',
      header: 'مشتری / قرارداد',
      render: (i) => (
        <div className="text-xs">
          <div className="font-semibold">{i.partyName || '—'}</div>
          <div className="text-[12px] text-[var(--lg-muted)]" dir="ltr">
            {i.planNumber} · #{i.sequenceNo}
          </div>
        </div>
      ),
    },
    {
      key: 'remaining',
      header: 'مبلغ مانده قسط',
      align: 'left',
      render: (i) => (
        <span className="text-xs font-bold text-[var(--app-danger)] tabular-nums">
          {formatMoney(Math.max(0, i.amountRial - i.paidRial), currency)}
        </span>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'center',
      render: (i) => (
        <div className="flex items-center justify-center gap-1.5">
          <Button
            variant="glass"
            size="sm"
            icon={<Banknote className="h-3.5 w-3.5" />}
            onClick={() => openPayModal(i.planId, i, Math.max(0, i.amountRial - i.paidRial))}
          >
            ثبت پرداخت
          </Button>
          {smsOn && (
            <Button
              variant="glass"
              size="sm"
              aria-label="یادآور پیامکی"
              icon={<MessageSquare className="h-3.5 w-3.5" />}
              onClick={() => void sendLateSms(i)}
            />
          )}
        </div>
      ),
    },
  ];

  return (
    <AppLayout
      title="فروش اقساطی و دفترچه اقساط"
      subtitle="ساخت جدول اقساط، پیش‌پرداخت، کارمزد اختیاری، پرداخت جزئی یا تسویه زودهنگام و چاپ دفترچه"
      toolbarActions={
        <Button variant="filled" size="sm" icon={<Plus className="h-4 w-4" />} onClick={openCreate}>
          قرارداد اقساط جدید
        </Button>
      }
    >
      <div className="space-y-6">
        <SegmentedControl
          value={tab}
          onValueChange={(v) => setTab(v as 'plans' | 'late')}
          items={[
            { value: 'plans', label: 'قراردادهای اقساط' },
            { value: 'late', label: 'اقساط معوق' },
          ]}
        />

        <Card>
          {tab === 'plans' ? (
            <>
              <div className="mb-4 w-72 max-w-full">
                <SearchField
                  value={search}
                  onValueChange={(v) => {
                    setSearch(v);
                    setPage(1);
                  }}
                  placeholder="جستجوی شماره قرارداد، مشتری یا موبایل..."
                  clearable
                />
              </div>
              <DataTable
                columns={planCols}
                rows={plans}
                rowKey={(r) => r.id}
                loading={loading}
                page={page}
                total={total}
                totalPages={totalPages}
                onPageChange={setPage}
                onRowClick={(p) => void openPlanDetail(p.id)}
                emptyTitle="قرارداد اقساطی ثبت نشده است"
              />
            </>
          ) : (
            <DataTable
              columns={lateCols}
              rows={lateItems}
              rowKey={(r) => r.id}
              loading={loading}
              emptyTitle="قسط معوقی وجود ندارد"
              emptyDescription="همه اقساط تا این لحظه در موعد مقرر تسویه شده‌اند."
            />
          )}
        </Card>
      </div>

      {/* Create Plan Modal */}
      <Modal
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="تعریف قرارداد فروش اقساطی"
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setCreateOpen(false)}>انصراف</Button>
            <Button variant="filled" loading={saving} onClick={handleCreate}>ایجاد جدول اقساط</Button>
          </div>
        }
      >
        <div className="w-full max-w-xl space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2 space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">مشتری *</div>
              <PartySearchSelect
                value={partyId}
                partyType="customer"
                onValueChange={(v) => setPartyId(v)}
              />
            </div>
            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">مبلغ کل قرارداد ({unitLabel}) *</div>
              <PriceInput value={principal} onValueChange={setPrincipal} />
            </div>
            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">پیش‌پرداخت ({unitLabel})</div>
              <PriceInput value={downPayment} onValueChange={setDownPayment} />
            </div>
            {(parseNumberInput(downPayment) || 0) > 0 && (
              <div className="sm:col-span-2 space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">حساب دریافت پیش‌پرداخت</div>
                <GlassSelect
                  value={downCbId}
                  onValueChange={setDownCbId}
                  items={accounts.map((a) => ({ value: String(a.id), label: a.name }))}
                />
              </div>
            )}
            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">تعداد اقساط *</div>
              <Input value={count} onValueChange={setCount} dir="ltr" className="text-right tabular-nums" />
            </div>
            <JalaliDatePicker label="تاریخ اولین قسط *" value={startDate} onChange={setStartDate} />
          </div>

          <CollapsibleDetails>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">فاصله بین اقساط (روز)</div>
                <Input value={intervalDays} onValueChange={setIntervalDays} dir="ltr" className="text-right tabular-nums" />
              </div>
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">نوع کارمزد / سود</div>
                <GlassSelect
                  value={surchargeType}
                  onValueChange={(v) => setSurchargeType(v as SurchargeType)}
                  items={(Object.entries(SURCHARGE_TYPE_LABELS) as Array<[SurchargeType, string]>).map(([k, l]) => ({
                    value: k,
                    label: l,
                  }))}
                />
              </div>
              {surchargeType !== 'none' && (
                <div className="sm:col-span-2 space-y-1">
                  <div className="text-[13px] font-medium text-[var(--lg-muted)]">
                    {surchargeType === 'amount' ? `مبلغ کارمزد (${unitLabel})` : 'درصد کارمزد (٪)'}
                  </div>
                  <PriceInput
                    value={surchargeValue}
                    onValueChange={setSurchargeValue}
                    delimited={surchargeType === 'amount'}
                    allowDecimal={surchargeType !== 'amount'}
                  />
                </div>
              )}
              <div className="sm:col-span-2">
                <Textarea label="توضیحات قرارداد" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
              </div>
            </div>
          </CollapsibleDetails>

          <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-3.5 text-[13px] space-y-1.5">
            <div className="flex justify-between">
              <span className="text-[var(--lg-muted)]">مبلغ قابل تقسیط:</span>
              <span>{formatMoney(previewCalc.base, currency)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--lg-muted)]">کارمزد:</span>
              <span>{formatMoney(previewCalc.sur, currency)}</span>
            </div>
            <div className="flex justify-between font-bold text-[14px] border-t border-[var(--lg-separator)] pt-1.5">
              <span>جمع کل اقساط:</span>
              <span>{formatMoney(previewCalc.totalFinanced, currency)}</span>
            </div>
            <div className="flex justify-between text-[var(--app-accent)] font-semibold">
              <span>مبلغ تقریبی هر قسط:</span>
              <span>{formatMoney(previewCalc.perInst, currency)}</span>
            </div>
          </div>
        </div>
      </Modal>

      {/* Plan Detail Sheet */}
      <Sheet
        open={Boolean(activePlan)}
        onOpenChange={(o) => {
          if (!o) setActivePlan(null);
        }}
        title={activePlan ? `قرارداد اقساط ${activePlan.planNumber}` : 'جزئیات اقساط'}
        closeButton
      >
        {activePlan && (
          <div className="p-4 sm:p-6 space-y-4 text-[13px]">
            <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-3 space-y-1.5 tabular-nums">
              <div className="font-bold text-sm">{activePlan.partyName}</div>
              <div className="flex justify-between">
                <span className="text-[var(--lg-muted)]">کل تسهیلات:</span>
                <span>{formatMoney(activePlan.financedTotalRial, currency)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--lg-muted)]">پرداخت‌شده:</span>
                <span className="text-[var(--app-success)]">{formatMoney(activePlan.paidTotalRial, currency)}</span>
              </div>
              <div className="flex justify-between font-bold">
                <span>باقیمانده:</span>
                <span>{formatMoney(activePlan.remainingTotalRial, currency)}</span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {activePlan.status === 'active' && activePlan.remainingTotalRial > 0 && (
                <Button
                  variant="filled"
                  size="sm"
                  icon={<Banknote className="h-3.5 w-3.5" />}
                  onClick={() => openPayModal(activePlan.id, null, activePlan.remainingTotalRial)}
                >
                  تسویه زودهنگام / پرداخت گروهی
                </Button>
              )}
              <Button
                variant="glass"
                size="sm"
                icon={<Printer className="h-3.5 w-3.5" />}
                onClick={() => setPrintPlan(activePlan)}
              >
                چاپ دفترچه اقساط
              </Button>
              {canCancel && activePlan.paidTotalRial === 0 && activePlan.status !== 'cancelled' && (
                <Button
                  variant="glass"
                  destructive
                  size="sm"
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                  onClick={() => setCancelTarget(activePlan)}
                >
                  لغو قرارداد
                </Button>
              )}
            </div>

            <div className="space-y-2">
              {(activePlan.installments || []).map((inst) => {
                const rem = Math.max(0, inst.amountRial - inst.paidRial);
                return (
                  <div
                    key={inst.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3"
                  >
                    <div>
                      <div className="flex items-center gap-2 font-semibold">
                        <CalendarClock className="h-3.5 w-3.5 text-[var(--lg-muted)]" />
                        <span>قسط {formatNumber(inst.sequenceNo)}</span>
                        <span className="text-[var(--lg-muted)] tabular-nums">
                          {formatJalali(inst.dueDate, false)}
                        </span>
                      </div>
                      <div className="mt-1 text-[12px] text-[var(--lg-muted)] tabular-nums">
                        مبلغ: {formatMoney(inst.amountRial, currency)}
                        {inst.paidRial > 0 ? ` · پرداخت‌شده: ${formatMoney(inst.paidRial, currency)}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Badge
                        tone={
                          inst.status === 'paid'
                            ? 'success'
                            : inst.status === 'overdue'
                              ? 'danger'
                              : inst.status === 'partial'
                                ? 'warning'
                                : 'neutral'
                        }
                      >
                        {INSTALLMENT_STATUS_LABELS[inst.status]}
                      </Badge>
                      {rem > 0 && activePlan.status === 'active' && (
                        <Button
                          variant="glass"
                          size="sm"
                          onClick={() => openPayModal(activePlan.id, inst, rem)}
                        >
                          پرداخت
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Sheet>

      {/* Pay Installment Modal */}
      <Modal
        open={payOpen}
        onOpenChange={setPayOpen}
        title={payInstallmentId ? 'ثبت پرداخت قسط (جزئی یا کامل)' : 'تسویه زودهنگام / پرداخت گروهی'}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setPayOpen(false)}>انصراف</Button>
            <Button variant="filled" loading={paying} onClick={handlePay}>ثبت پرداخت</Button>
          </div>
        }
      >
        <div className="w-full max-w-md space-y-4">
          <div className="space-y-1">
            <div className="text-[13px] font-medium text-[var(--lg-muted)]">مبلغ پرداختی ({unitLabel}) *</div>
            <PriceInput value={payAmount} onValueChange={setPayAmount} />
          </div>
          <div className="space-y-1">
            <div className="text-[13px] font-medium text-[var(--lg-muted)]">حساب دریافت وجه *</div>
            <GlassSelect
              value={payAccountId}
              onValueChange={setPayAccountId}
              items={accounts.map((a) => ({ value: String(a.id), label: a.name }))}
            />
          </div>
          <CollapsibleDetails>
            <div className="space-y-3">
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
              <JalaliDatePicker label="تاریخ پرداخت" value={payDate} onChange={setPayDate} />
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">شماره پیگیری</div>
                <Input value={payRef} onValueChange={setPayRef} dir="ltr" className="text-right tabular-nums" />
              </div>
              <Textarea label="توضیحات" rows={2} value={payNote} onChange={(e) => setPayNote(e.target.value)} />
            </div>
          </CollapsibleDetails>
        </div>
      </Modal>

      {/* Printable Installment Booklet Modal */}
      <Modal
        open={Boolean(printPlan)}
        onOpenChange={(o) => {
          if (!o) setPrintPlan(null);
        }}
        title={printPlan ? `چاپ دفترچه اقساط ${printPlan.planNumber}` : 'دفترچه اقساط'}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setPrintPlan(null)}>بستن</Button>
            <Button variant="filled" icon={<Printer className="h-4 w-4" />} onClick={() => window.print()}>
              چاپ دفترچه
            </Button>
          </div>
        }
      >
        {printPlan && (
          <div className="w-full max-w-3xl max-h-[65vh] overflow-auto rounded-xl border border-[var(--app-border)] bg-neutral-100 p-4 dark:bg-neutral-900">
            <div
              id="installment-booklet-print-area"
              dir="rtl"
              className="mx-auto bg-white text-black p-6 text-xs space-y-4"
            >
              <div className="flex items-start justify-between border-b border-black/25 pb-3">
                <div className="flex items-center gap-3">
                  {settings.shopLogoUrl && (
                    <img src={settings.shopLogoUrl} alt={settings.shopName} className="h-12 w-12 object-contain" />
                  )}
                  <div>
                    <div className="text-base font-bold">{settings.shopName}</div>
                    <div className="text-[12px] text-neutral-600">{settings.phone} {settings.address ? `— ${settings.address}` : ''}</div>
                  </div>
                </div>
                <div className="text-left space-y-0.5 tabular-nums">
                  <div className="font-bold text-sm">دفترچه اقساط</div>
                  <div>شماره: {printPlan.planNumber}</div>
                  <div>تاریخ شروع: {formatJalali(printPlan.startDate, false)}</div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 rounded border border-black/20 p-3 bg-neutral-50">
                <div><strong>نام مشتری:</strong> {printPlan.partyName}</div>
                <div><strong>شماره تماس:</strong> <span dir="ltr">{printPlan.partyMobile || '—'}</span></div>
                <div><strong>مبلغ کل قرارداد:</strong> {formatMoney(printPlan.principalRial, currency)}</div>
                <div><strong>پیش‌پرداخت:</strong> {formatMoney(printPlan.downPaymentRial, currency)}</div>
                <div><strong>کارمزد:</strong> {formatMoney(printPlan.surchargeRial, currency)}</div>
                <div><strong>جمع کل اقساط:</strong> {formatMoney(printPlan.financedTotalRial, currency)}</div>
              </div>

              <table className="w-full border-collapse text-[12px]">
                <thead>
                  <tr className="bg-neutral-100">
                    <th className="border border-black/25 p-2">ردیف</th>
                    <th className="border border-black/25 p-2">تاریخ سررسید</th>
                    <th className="border border-black/25 p-2">مبلغ قسط</th>
                    <th className="border border-black/25 p-2">پرداخت‌شده</th>
                    <th className="border border-black/25 p-2">تاریخ پرداخت / مهر و امضا</th>
                  </tr>
                </thead>
                <tbody>
                  {(printPlan.installments || []).map((inst) => (
                    <tr key={inst.id}>
                      <td className="border border-black/25 p-2 text-center tabular-nums">
                        {formatNumber(inst.sequenceNo)}
                      </td>
                      <td className="border border-black/25 p-2 text-center tabular-nums">
                        {formatJalali(inst.dueDate, false)}
                      </td>
                      <td className="border border-black/25 p-2 text-left tabular-nums font-semibold">
                        {formatMoney(inst.amountRial, currency)}
                      </td>
                      <td className="border border-black/25 p-2 text-left tabular-nums">
                        {inst.paidRial > 0 ? formatMoney(inst.paidRial, currency) : '—'}
                      </td>
                      <td className="border border-black/25 p-2 text-center text-[12px] text-neutral-600">
                        {inst.paidAt ? formatJalali(inst.paidAt, false) : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="pt-4 flex justify-between text-[12px] text-neutral-700">
                <div>مهر و امضای فروشگاه</div>
                <div>امضای خریدار</div>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Cancel confirmation */}
      <Dialog
        open={Boolean(cancelTarget)}
        onOpenChange={(o) => {
          if (!o) setCancelTarget(null);
        }}
        title="تأیید لغو قرارداد اقساط"
        description={`آیا از لغو قرارداد «${cancelTarget?.planNumber || ''}» مطمئن هستید؟`}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setCancelTarget(null)}>انصراف</Button>
            <Button variant="filled" destructive onClick={() => void confirmCancel()}>بله، لغو شود</Button>
          </div>
        }
      />
    </AppLayout>
  );
}

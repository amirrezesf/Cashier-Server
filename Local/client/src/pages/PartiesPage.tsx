import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Input, Modal, SearchField, Sheet, Spinner, Switch } from 'glisse';
import { Edit, Eye, FileSpreadsheet, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { AppLayout } from '../components/layout/AppLayout.tsx';
import { DataTable, type ColumnDef } from '../components/ui/DataTable.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { GlassSelect } from '../components/ui/GlassSelect.tsx';
import { CollapsibleDetails } from '../components/ui/CollapsibleDetails.tsx';
import { Textarea } from '../components/ui/Textarea.tsx';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { formatMoney, parseNumberInput, toPersianDigits } from '../../../shared/normalize.ts';
import { formatJalali } from '../../../shared/jalali.ts';
import {
  DELIVERY_STATUS_LABELS,
  INVOICE_STATUS_LABELS,
  INVOICE_TYPE_LABELS,
  PARTY_TYPE_LABELS,
  PRICE_LEVEL_LABELS,
  SETTLEMENT_METHOD_LABELS,
  type Party,
  type PartyHistory,
  type PartyType,
  type PriceLevel,
  type SettlementMethod,
} from '../../../shared/types.ts';

export function PartiesPage() {
  const { settings, user } = useAuth();
  const currency = settings.displayCurrency;
  const divisor = currency === 'toman' ? 10 : 1;
  const unitLabel = currency === 'toman' ? 'تومان' : 'ریال';
  const canEdit = user && ['admin', 'cashier', 'accountant'].includes(user.role);

  const [items, setItems] = useState<Party[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Party | null>(null);
  const [saving, setSaving] = useState(false);

  const [code, setCode] = useState('');
  const [type, setType] = useState<PartyType>('customer');
  const [fullName, setFullName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [phone, setPhone] = useState('');
  const [mobile, setMobile] = useState('');
  const [nationalId, setNationalId] = useState('');
  const [economicCode, setEconomicCode] = useState('');
  const [address, setAddress] = useState('');
  const [priceLevel, setPriceLevel] = useState<PriceLevel>('retail');
  const [creditLimit, setCreditLimit] = useState('0');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [isActive, setIsActive] = useState(true);
  const [note, setNote] = useState('');

  const [historyPartyId, setHistoryPartyId] = useState<number | null>(null);
  const [history, setHistory] = useState<PartyHistory | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ page: String(page), pageSize: '20' });
      if (search.trim()) qs.set('search', search.trim());
      if (typeFilter) qs.set('type', typeFilter);
      const res = await apiRequest<{
        items: Party[];
        total: number;
        totalPages: number;
      }>(`/api/parties?${qs.toString()}`);
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در دریافت طرف‌های حساب.');
    } finally {
      setLoading(false);
    }
  }, [page, search, typeFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const openModal = (p: Party | null) => {
    setEditing(p);
    if (p) {
      setCode(p.code);
      setType(p.type);
      setFullName(p.fullName);
      setCompanyName(p.companyName);
      setPhone(p.phone);
      setMobile(p.mobile);
      setNationalId(p.nationalId);
      setEconomicCode(p.economicCode);
      setAddress(p.address);
      setPriceLevel(p.priceLevel);
      setCreditLimit(String(Math.round(p.creditLimitRial / divisor)));
      setOpeningBalance(String(Math.round(p.openingBalanceRial / divisor)));
      setIsActive(p.isActive);
      setNote(p.note);
    } else {
      setCode('');
      setType('customer');
      setFullName('');
      setCompanyName('');
      setPhone('');
      setMobile('');
      setNationalId('');
      setEconomicCode('');
      setAddress('');
      setPriceLevel('retail');
      setCreditLimit('0');
      setOpeningBalance('0');
      setIsActive(true);
      setNote('');
    }
    setModalOpen(true);
  };

  const handleSave = async () => {
    if (fullName.trim().length < 2) {
      toast.error('نام طرف حساب را وارد کنید.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        code: code.trim() || undefined,
        type,
        fullName,
        companyName,
        phone,
        mobile,
        nationalId,
        economicCode,
        address,
        priceLevel,
        creditLimitRial: Math.max(0, Math.round((parseNumberInput(creditLimit) || 0) * divisor)),
        openingBalanceRial: Math.round((parseNumberInput(openingBalance) || 0) * divisor),
        isActive,
        note,
      };
      if (editing) {
        await apiRequest(`/api/parties/${editing.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast.success('اطلاعات طرف حساب به‌روزرسانی شد.');
      } else {
        await apiRequest('/api/parties', { method: 'POST', body: JSON.stringify(payload) });
        toast.success('طرف حساب جدید ثبت شد.');
      }
      setModalOpen(false);
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ذخیره طرف حساب ناموفق بود.');
    } finally {
      setSaving(false);
    }
  };

  const openHistory = async (id: number) => {
    setHistoryPartyId(id);
    setHistory(null);
    setHistoryLoading(true);
    try {
      const res = await apiRequest<PartyHistory>(`/api/parties/${id}/history`);
      setHistory(res);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت سابقه ناموفق بود.');
    } finally {
      setHistoryLoading(false);
    }
  };

  const renderBalance = (rial: number) => {
    if (rial === 0) return <Badge tone="neutral">تسویه</Badge>;
    if (rial > 0) return <Badge tone="danger">بدهی: {formatMoney(rial, currency)}</Badge>;
    return <Badge tone="success">طلب: {formatMoney(Math.abs(rial), currency)}</Badge>;
  };

  // At most 5 columns by default; full details open in the side Sheet on row click.
  const columns: ColumnDef<Party>[] = [
    {
      key: 'fullName',
      header: 'نام',
      sortable: true,
      render: (p) => (
        <div>
          <div className="font-semibold text-[var(--lg-foreground)]">{p.fullName}</div>
          {p.companyName && <div className="text-[12px] text-[var(--lg-muted)]">{p.companyName}</div>}
        </div>
      ),
    },
    {
      key: 'type',
      header: 'نوع',
      width: '130px',
      render: (p) => <Badge tone="accent">{PARTY_TYPE_LABELS[p.type]}</Badge>,
    },
    {
      key: 'mobile',
      header: 'تلفن',
      render: (p) => (
        <div className="tabular-nums text-[var(--lg-muted)]" dir="ltr">
          {p.mobile || p.phone ? toPersianDigits(p.mobile || p.phone) : '—'}
        </div>
      ),
    },
    {
      key: 'balance',
      header: 'مانده حساب',
      render: (p) => renderBalance(p.currentBalanceRial),
    },
    {
      key: 'actions',
      header: 'عملیات',
      align: 'center',
      width: '120px',
      render: (p) => (
        <div className="flex items-center justify-center gap-1.5">
          <Button
            variant="glass"
            size="sm"
            aria-label="سابقه"
            icon={<Eye className="h-3.5 w-3.5" />}
            onClick={(e) => {
              e.stopPropagation();
              void openHistory(p.id);
            }}
          />
          {canEdit && (
            <Button
              variant="glass"
              size="sm"
              aria-label="ویرایش"
              icon={<Edit className="h-3.5 w-3.5" />}
              onClick={(e) => {
                e.stopPropagation();
                openModal(p);
              }}
            />
          )}
        </div>
      ),
    },
  ];

  return (
    <AppLayout
      title="مشتریان و تأمین‌کنندگان"
      subtitle="مدیریت مشتریان، فروشندگان و نصاب‌ها — برای دیدن سابقه روی هر ردیف بزنید"
      toolbarActions={
        canEdit ? (
          <Button
            variant="filled"
            size="sm"
            icon={<Plus className="h-4 w-4" />}
            onClick={() => openModal(null)}
            className="whitespace-nowrap shrink-0"
          >
            افزودن شخص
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
              placeholder="جستجوی نام، فروشگاه، موبایل یا کد..."
            />
          </div>
          <div className="w-48">
            <GlassSelect
              value={typeFilter}
              onValueChange={(v) => {
                setTypeFilter(v);
                setPage(1);
              }}
              items={[
                { value: '', label: 'همه افراد' },
                { value: 'customer', label: 'مشتریان' },
                { value: 'supplier', label: 'تأمین‌کنندگان' },
                { value: 'installer', label: 'نصاب‌ها / واسطه‌ها' },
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
          onRowClick={(p) => void openHistory(p.id)}
          emptyTitle="هنوز کسی ثبت نشده است"
          emptyDescription="مشتریان، تأمین‌کنندگان و نصاب‌های فروشگاه را اضافه کنید تا در فروش و فاکتورها استفاده شوند."
        />
      </div>

      {/* Create / Edit Modal */}
      <Modal
        open={modalOpen}
        onOpenChange={setModalOpen}
        title={editing ? `ویرایش ${editing.fullName}` : 'افزودن مشتری یا تأمین‌کننده'}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setModalOpen(false)}>
              انصراف
            </Button>
            <Button variant="filled" loading={saving} onClick={handleSave}>
              ذخیره
            </Button>
          </div>
        }
      >
        <div className="w-full max-w-xl space-y-4">
          {/* Essential fields */}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">نوع *</div>
              <GlassSelect
                value={type}
                onValueChange={(v) => setType(v as PartyType)}
                items={(Object.entries(PARTY_TYPE_LABELS) as Array<[PartyType, string]>).map(
                  ([k, l]) => ({ value: k, label: l })
                )}
              />
            </div>
            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">نام و نام خانوادگی *</div>
              <Input value={fullName} onValueChange={setFullName} placeholder="مثلاً آقای محمدی" />
            </div>
            <div className="sm:col-span-2 space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">شماره موبایل</div>
              <Input value={mobile} onValueChange={setMobile} dir="ltr" className="text-right" placeholder="09..." />
            </div>
          </div>

          <CollapsibleDetails label="جزئیات بیشتر">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">کد (خودکار در صورت خالی بودن)</div>
                <Input value={code} onValueChange={setCode} dir="ltr" className="text-right" placeholder="P-0001" />
              </div>
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">نام فروشگاه / شرکت</div>
                <Input value={companyName} onValueChange={setCompanyName} placeholder="اختیاری" />
              </div>
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">تلفن ثابت</div>
                <Input value={phone} onValueChange={setPhone} dir="ltr" className="text-right" />
              </div>
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">کد ملی / شناسه ملی</div>
                <Input value={nationalId} onValueChange={setNationalId} dir="ltr" className="text-right" />
              </div>
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">کد اقتصادی</div>
                <Input value={economicCode} onValueChange={setEconomicCode} dir="ltr" className="text-right" />
              </div>
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">نوع قیمت پیش‌فرض</div>
                <GlassSelect
                  value={priceLevel}
                  onValueChange={(v) => setPriceLevel(v as PriceLevel)}
                  items={(Object.entries(PRICE_LEVEL_LABELS) as Array<[PriceLevel, string]>).map(
                    ([k, l]) => ({ value: k, label: l })
                  )}
                />
              </div>
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">سقف خرید اعتباری ({unitLabel})</div>
                <Input
                  value={creditLimit}
                  onValueChange={setCreditLimit}
                  dir="ltr"
                  className="text-right"
                />
              </div>
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">
                  مانده قبلی ({unitLabel})
                </div>
                <Input
                  value={openingBalance}
                  onValueChange={setOpeningBalance}
                  dir="ltr"
                  className="text-right"
                />
              </div>
              <div className="sm:col-span-2">
                <Textarea label="نشانی" rows={2} value={address} onChange={(e) => setAddress(e.target.value)} />
              </div>
              <div className="sm:col-span-2">
                <Textarea label="یادداشت" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
              </div>
              <label className="sm:col-span-2 flex items-center justify-between rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] px-3.5 py-2.5 text-[13px]">
                <span>این شخص فعال است</span>
                <Switch checked={isActive} onCheckedChange={setIsActive} />
              </label>
            </div>
          </CollapsibleDetails>
        </div>
      </Modal>

      {/* Full History Sheet */}
      <Sheet
        open={historyPartyId !== null}
        onOpenChange={(o) => {
          if (!o) setHistoryPartyId(null);
        }}
        title={history?.party.fullName || 'سابقه طرف حساب'}
        closeButton
        fullWidth
      >
        <div className="mx-auto max-w-4xl p-4 sm:p-6 space-y-5">
          {historyLoading || !history ? (
            <div className="flex items-center justify-center py-12 gap-2 text-sm text-[var(--lg-muted)]">
              <Spinner size="md" />
              <span>در حال دریافت سابقه...</span>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3.5">
                  <div className="text-[12px] text-[var(--lg-muted)]">مانده فعلی</div>
                  <div className="mt-1.5">{renderBalance(history.party.currentBalanceRial)}</div>
                </div>
                <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3.5">
                  <div className="text-[12px] text-[var(--lg-muted)]">سقف اعتبار</div>
                  <div className="mt-1.5 text-sm font-semibold tabular-nums">
                    {history.party.creditLimitRial > 0
                      ? formatMoney(history.party.creditLimitRial, currency)
                      : 'نامحدود'}
                  </div>
                </div>
                <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3.5">
                  <div className="text-[12px] text-[var(--lg-muted)]">تماس</div>
                  <div className="mt-1.5 text-sm tabular-nums" dir="ltr">
                    {history.party.mobile || history.party.phone || '—'}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <Link
                  to={`/reports?report=party-statement&partyId=${history.party.id}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--app-border)] bg-[var(--app-surface)] px-3.5 py-2 text-[13px] font-medium text-[var(--app-accent)] hover:bg-[var(--app-surface-subtle)] transition-colors"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  <span>صورت‌حساب کامل (چاپ و اکسل)</span>
                </Link>
              </div>

              <div>
                <h4 className="mb-2 text-sm font-semibold">فاکتورها ({toPersianDigits(history.invoices.length)})</h4>
                {history.invoices.length === 0 ? (
                  <p className="text-xs text-[var(--lg-muted)]">فاکتوری ثبت نشده است.</p>
                ) : (
                  <div className="max-h-72 overflow-auto rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)]">
                    <table className="w-full border-separate border-spacing-0 text-xs">
                      <thead>
                        <tr>
                          <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-3 py-2 text-right">شماره</th>
                          <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-3 py-2 text-right">نوع</th>
                          <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-3 py-2 text-right">وضعیت</th>
                          <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-3 py-2 text-right">تاریخ</th>
                          <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-3 py-2 text-right">جمع کل</th>
                          <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-3 py-2 text-right">مانده نسیه</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--lg-separator)]">
                        {history.invoices.map((inv) => (
                          <tr key={inv.id}>
                            <td className="px-3 py-2">{inv.invoiceNumber}</td>
                            <td className="px-3 py-2">{INVOICE_TYPE_LABELS[inv.type]}</td>
                            <td className="px-3 py-2">
                              <Badge
                                tone={
                                  inv.status === 'finalized'
                                    ? 'success'
                                    : inv.status === 'reversed'
                                      ? 'danger'
                                      : 'neutral'
                                }
                              >
                                {INVOICE_STATUS_LABELS[inv.status]}
                              </Badge>
                            </td>
                            <td className="px-3 py-2 tabular-nums">{formatJalali(inv.invoiceDate)}</td>
                            <td className="px-3 py-2 tabular-nums font-medium">
                              {formatMoney(inv.totalRial, currency)}
                            </td>
                            <td className="px-3 py-2 tabular-nums">
                              {inv.onAccountRial > 0 ? formatMoney(inv.onAccountRial, currency) : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {history.payments.length > 0 && (
                <div>
                  <h4 className="mb-2 text-sm font-semibold">
                    پرداخت‌ها و دریافت‌ها ({toPersianDigits(history.payments.length)})
                  </h4>
                  <div className="max-h-72 overflow-auto rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)]">
                    <table className="w-full border-separate border-spacing-0 text-xs">
                      <thead>
                        <tr>
                          <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-3 py-2 text-right">تاریخ</th>
                          <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-3 py-2 text-right">جهت</th>
                          <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-3 py-2 text-right">روش</th>
                          <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-3 py-2 text-right">مبلغ</th>
                          <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-3 py-2 text-right">شرح</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--lg-separator)]">
                        {history.payments.map((pm) => (
                          <tr key={pm.id}>
                            <td className="px-3 py-2 tabular-nums">{formatJalali(pm.paymentDate)}</td>
                            <td className="px-3 py-2">
                              <Badge tone={pm.direction === 'in' ? 'success' : 'warning'}>
                                {pm.direction === 'in' ? 'دریافت' : 'پرداخت'}
                              </Badge>
                            </td>
                            <td className="px-3 py-2">
                              {SETTLEMENT_METHOD_LABELS[pm.method as SettlementMethod] || pm.method}
                            </td>
                            <td className="px-3 py-2 tabular-nums font-medium">
                              {formatMoney(pm.amountRial, currency)}
                            </td>
                            <td className="px-3 py-2 text-[var(--lg-muted)]">{pm.note || pm.referenceNo || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {history.deliveries.length > 0 && (
                <div>
                  <h4 className="mb-2 text-sm font-semibold">
                    ارسال و نصب ({toPersianDigits(history.deliveries.length)})
                  </h4>
                  <div className="space-y-2">
                    {history.deliveries.map((d) => (
                      <div
                        key={d.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] px-3.5 py-2.5 text-xs"
                      >
                        <div>
                          <span className="font-semibold">{d.invoiceNumber}</span>
                          {d.technicianName && (
                            <span className="mr-2 text-[var(--lg-muted)]">نصاب: {d.technicianName}</span>
                          )}
                          {d.address && <div className="mt-0.5 text-[var(--lg-muted)]">{d.address}</div>}
                        </div>
                        <Badge tone={d.status === 'installed' || d.status === 'delivered' ? 'success' : 'accent'}>
                          {DELIVERY_STATUS_LABELS[d.status]}
                        </Badge>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </Sheet>
    </AppLayout>
  );
}

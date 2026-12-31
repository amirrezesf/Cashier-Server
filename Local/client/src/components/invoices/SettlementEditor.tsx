import { Button, Input } from 'glisse';
import { Plus, Trash2 } from 'lucide-react';
import { GlassSelect } from '../ui/GlassSelect.tsx';
import { JalaliDatePicker } from '../ui/JalaliDatePicker.tsx';
import { Badge } from '../ui/Badge.tsx';
import {
  SETTLEMENT_METHOD_LABELS,
  type CashBank,
  type InvoiceSettlement,
  type SettlementMethod,
} from '../../../../shared/types.ts';
import { useAuth } from '../../context/AuthContext.tsx';
import { formatMoney, parseNumberInput } from '../../../../shared/normalize.ts';
import { todayIsoDate } from '../../../../shared/jalali.ts';

interface SettlementEditorProps {
  totalRial: number;
  currency: 'toman' | 'rial';
  cashBanks: CashBank[];
  rows: InvoiceSettlement[];
  onChange: (rows: InvoiceSettlement[]) => void;
}

const ALL_METHOD_ITEMS: Array<{ value: SettlementMethod; label: string }> = [
  { value: 'card', label: SETTLEMENT_METHOD_LABELS.card },
  { value: 'cash', label: SETTLEMENT_METHOD_LABELS.cash },
  { value: 'transfer', label: SETTLEMENT_METHOD_LABELS.transfer },
  { value: 'check', label: SETTLEMENT_METHOD_LABELS.check },
  { value: 'installment', label: SETTLEMENT_METHOD_LABELS.installment },
  { value: 'on_account', label: SETTLEMENT_METHOD_LABELS.on_account },
];

export function SettlementEditor({
  totalRial,
  currency,
  cashBanks,
  rows,
  onChange,
}: SettlementEditorProps) {
  const { hasFeature } = useAuth();
  const METHOD_ITEMS = ALL_METHOD_ITEMS.filter((m) => {
    if (m.value === 'check' && !hasFeature('checks')) return false;
    if (m.value === 'installment' && !hasFeature('installments')) return false;
    return true;
  });
  const divisor = currency === 'toman' ? 10 : 1;
  const unitLabel = currency === 'toman' ? 'تومان' : 'ریال';

  const sumRial = rows.reduce((acc, r) => acc + Math.round(r.amountRial || 0), 0);
  const remainingRial = Math.round(totalRial) - sumRial;
  const isBalanced = remainingRial === 0;

  const defaultCashBank = (method: SettlementMethod): number | null => {
    if (method === 'cash') return cashBanks.find((c) => c.type === 'cash')?.id ?? null;
    if (method === 'card') return cashBanks.find((c) => c.type === 'pos')?.id ?? null;
    if (method === 'transfer') return cashBanks.find((c) => c.type === 'bank')?.id ?? null;
    return null;
  };

  const addRow = (method: SettlementMethod = 'cash') => {
    const amt = remainingRial > 0 ? remainingRial : Math.max(0, totalRial);
    onChange([
      ...rows,
      {
        method,
        amountRial: amt,
        cashBankId: defaultCashBank(method),
        referenceNo: '',
        checkNumber: '',
        sayadId: '',
        bankName: '',
        dueDate: method === 'check' || method === 'installment' ? todayIsoDate() : null,
        installmentCount: method === 'installment' ? 3 : 0,
        note: '',
      },
    ]);
  };

  const updateRow = (idx: number, patch: Partial<InvoiceSettlement>) => {
    const next = [...rows];
    const current = next[idx];
    const updated = { ...current, ...patch };
    if (patch.method && patch.method !== current.method) {
      updated.cashBankId = defaultCashBank(patch.method);
      if (patch.method === 'check' || patch.method === 'installment') {
        updated.dueDate = updated.dueDate || todayIsoDate();
      }
      if (patch.method === 'installment' && !updated.installmentCount) {
        updated.installmentCount = 3;
      }
    }
    next[idx] = updated;
    onChange(next);
  };

  const removeRow = (idx: number) => {
    onChange(rows.filter((_, i) => i !== idx));
  };

  const fillRemaining = (idx: number) => {
    const otherSum = rows.reduce((acc, r, i) => (i === idx ? acc : acc + Math.round(r.amountRial || 0)), 0);
    const needed = Math.max(0, Math.round(totalRial) - otherSum);
    updateRow(idx, { amountRial: needed });
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] px-3.5 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-3 tabular-nums">
          <span>
            جمع کل: <strong className="text-[var(--lg-foreground)]">{formatMoney(totalRial, currency)}</strong>
          </span>
          <span>
            مجموع تسویه: <strong className="text-[var(--lg-foreground)]">{formatMoney(sumRial, currency)}</strong>
          </span>
          <Badge tone={isBalanced ? 'success' : remainingRial > 0 ? 'warning' : 'danger'}>
            {isBalanced
              ? 'تراز و آماده ثبت'
              : remainingRial > 0
                ? `باقیمانده: ${formatMoney(remainingRial, currency)}`
                : `مازاد: ${formatMoney(Math.abs(remainingRial), currency)}`}
          </Badge>
        </div>

        <Button
          variant="glass"
          size="sm"
          icon={<Plus className="h-3.5 w-3.5" />}
          onClick={() => addRow(rows.length === 0 ? 'card' : remainingRial > 0 ? 'cash' : 'on_account')}
        >
          افزودن روش پرداخت
        </Button>
      </div>

      {/* Quick one-click full settlement presets */}
      {totalRial > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {METHOD_ITEMS.map((m) => (
            <Button
              key={m.value}
              variant="glass"
              size="sm"
              onClick={() =>
                onChange([
                  {
                    method: m.value,
                    amountRial: Math.round(totalRial),
                    cashBankId: defaultCashBank(m.value),
                    referenceNo: '',
                    checkNumber: '',
                    sayadId: '',
                    bankName: '',
                    dueDate: m.value === 'check' || m.value === 'installment' ? todayIsoDate() : null,
                    installmentCount: m.value === 'installment' ? 3 : 0,
                    note: '',
                  },
                ])
              }
            >
              کل {m.label}
            </Button>
          ))}
        </div>
      )}

      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--app-border)] p-4 text-center text-xs text-[var(--lg-muted)]">
          هنوز روش تسویه‌ای ثبت نشده است. از دکمه‌های بالا برای تسویه نقدی، کارتخوان، چک، اقساط یا نسیه استفاده کنید.
        </div>
      ) : (
        <div className="space-y-2.5">
          {rows.map((row, idx) => (
            <div
              key={idx}
              className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3 space-y-2.5"
            >
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12 items-end">
                <div className="sm:col-span-4 space-y-1">
                  <div className="text-[12px] font-medium text-[var(--lg-muted)]">روش پرداخت</div>
                  <GlassSelect
                    size="sm"
                    value={row.method}
                    onValueChange={(v) => updateRow(idx, { method: v as SettlementMethod })}
                    items={METHOD_ITEMS}
                  />
                </div>

                <div className="sm:col-span-4 space-y-1">
                  <div className="text-[12px] font-medium text-[var(--lg-muted)]">مبلغ ({unitLabel})</div>
                  <Input
                    size="sm"
                    dir="ltr"
                    className="text-right tabular-nums"
                    value={row.amountRial ? String(Math.round(row.amountRial / divisor)) : ''}
                    onValueChange={(v) => {
                      const n = parseNumberInput(v);
                      updateRow(idx, { amountRial: Number.isFinite(n) && n >= 0 ? Math.round(n * divisor) : 0 });
                    }}
                    trailing={
                      !isBalanced ? (
                        <Button
                          variant="glass"
                          size="sm"
                          onClick={() => fillRemaining(idx)}
                          aria-label="تکمیل مانده"
                        >
                          مانده
                        </Button>
                      ) : undefined
                    }
                  />
                </div>

                <div className="sm:col-span-3 space-y-1">
                  <div className="text-[12px] font-medium text-[var(--lg-muted)]">شماره پیگیری / مرجع</div>
                  <Input
                    size="sm"
                    dir="ltr"
                    className="text-right"
                    value={row.referenceNo}
                    onValueChange={(v) => updateRow(idx, { referenceNo: v })}
                    placeholder="اختیاری"
                  />
                </div>

                <div className="sm:col-span-1 flex justify-end">
                  <Button
                    variant="glass"
                    destructive
                    size="sm"
                    aria-label="حذف روش پرداخت"
                    icon={<Trash2 className="h-3.5 w-3.5" />}
                    onClick={() => removeRow(idx)}
                  />
                </div>
              </div>

              {(row.method === 'cash' || row.method === 'card' || row.method === 'transfer') &&
                cashBanks.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <div className="text-[12px] font-medium text-[var(--lg-muted)]">صندوق / حساب مقصد</div>
                      <GlassSelect
                        size="sm"
                        value={row.cashBankId ? String(row.cashBankId) : ''}
                        onValueChange={(v) => updateRow(idx, { cashBankId: v ? Number(v) : null })}
                        items={[
                          { value: '', label: 'انتخاب حساب...' },
                          ...cashBanks.map((cb) => ({ value: String(cb.id), label: cb.name })),
                        ]}
                      />
                    </div>
                  </div>
                )}

              {row.method === 'check' && (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
                  <div className="space-y-1">
                    <div className="text-[12px] text-[var(--lg-muted)]">شماره چک</div>
                    <Input
                      size="sm"
                      dir="ltr"
                      className="text-right tabular-nums"
                      value={row.checkNumber}
                      onValueChange={(v) => updateRow(idx, { checkNumber: v })}
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="text-[12px] text-[var(--lg-muted)]">شناسه صیادی</div>
                    <Input
                      size="sm"
                      dir="ltr"
                      className="text-right tabular-nums"
                      value={row.sayadId}
                      onValueChange={(v) => updateRow(idx, { sayadId: v })}
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="text-[12px] text-[var(--lg-muted)]">نام بانک</div>
                    <Input
                      size="sm"
                      value={row.bankName}
                      onValueChange={(v) => updateRow(idx, { bankName: v })}
                    />
                  </div>
                  <JalaliDatePicker
                    label="تاریخ سررسید"
                    value={row.dueDate || todayIsoDate()}
                    onChange={(iso) => updateRow(idx, { dueDate: iso })}
                  />
                </div>
              )}

              {row.method === 'installment' && (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="space-y-1">
                    <div className="text-[12px] text-[var(--lg-muted)]">تعداد اقساط</div>
                    <Input
                      size="sm"
                      dir="ltr"
                      className="text-right tabular-nums"
                      value={String(row.installmentCount || 3)}
                      onValueChange={(v) => {
                        const n = Math.max(1, Math.round(parseNumberInput(v) || 1));
                        updateRow(idx, { installmentCount: n });
                      }}
                    />
                  </div>
                  <JalaliDatePicker
                    label="تاریخ شروع اقساط"
                    value={row.dueDate || todayIsoDate()}
                    onChange={(iso) => updateRow(idx, { dueDate: iso })}
                  />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

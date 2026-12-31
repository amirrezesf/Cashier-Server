import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Combobox, Input, Modal, SegmentedControl } from 'glisse';
import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { GlassSelect } from '../components/ui/GlassSelect.tsx';
import { CollapsibleDetails } from '../components/ui/CollapsibleDetails.tsx';
import { JalaliDatePicker } from '../components/ui/JalaliDatePicker.tsx';
import { Textarea } from '../components/ui/Textarea.tsx';
import { SettlementEditor } from '../components/invoices/SettlementEditor.tsx';
import { PartySearchSelect } from '../components/ui/EntitySearchSelect.tsx';
import { apiGet, apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { formatMoney, parseNumberInput } from '../../../shared/normalize.ts';
import { todayIsoDate } from '../../../shared/jalali.ts';
import {
  INVOICE_TYPE_LABELS,
  PRICE_LEVEL_LABELS,
  type CashBank,
  type DiscountType,
  type Invoice,
  type InvoiceSettlement,
  type InvoiceType,
  type PriceLevel,
  type Product,
  type Warehouse,
} from '../../../shared/types.ts';

interface DraftLine {
  productId: number;
  productName: string;
  productSku: string;
  tracksSerial: boolean;
  quantity: number;
  unitPriceRial: number;
  discountType: DiscountType;
  discountValue: number;
  serialText: string;
}

interface InvoiceFormModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingInvoice: Invoice | null;
  initialType?: InvoiceType;
  referenceInvoice?: Invoice | null;
  onSaved: (inv: Invoice, finalized: boolean) => void;
}

export function InvoiceFormModal({
  open,
  onOpenChange,
  editingInvoice,
  initialType = 'sale',
  referenceInvoice = null,
  onSaved,
}: InvoiceFormModalProps) {
  const { settings, user, hasFeature } = useAuth();
  const proformaOn = hasFeature('proforma');
  const consignmentOn = hasFeature('consignment');
  const serialsOn = hasFeature('serials');
  const warehousesOn = hasFeature('warehouses');
  const currency = settings.displayCurrency;
  const divisor = currency === 'toman' ? 10 : 1;
  const unitLabel = currency === 'toman' ? 'تومان' : 'ریال';
  const canPurchase = user && ['admin', 'accountant'].includes(user.role);

  const [type, setType] = useState<InvoiceType>(initialType);
  const [partyId, setPartyId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [installerId, setInstallerId] = useState('');
  const [installerCommission, setInstallerCommission] = useState('0');
  const [priceLevel, setPriceLevel] = useState<PriceLevel>('retail');
  const [invoiceDate, setInvoiceDate] = useState(todayIsoDate());
  const [totalDiscountType, setTotalDiscountType] = useState<DiscountType>('amount');
  const [totalDiscountValue, setTotalDiscountValue] = useState('0');
  const [taxRate, setTaxRate] = useState(String(settings.vatRate ?? 10));
  const [deliveryFee, setDeliveryFee] = useState('0');
  const [installationFee, setInstallationFee] = useState('0');
  const [freightCost, setFreightCost] = useState('0');
  const [otherCost, setOtherCost] = useState('0');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [settlements, setSettlements] = useState<InvoiceSettlement[]>([]);

  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [cashBanks, setCashBanks] = useState<CashBank[]>([]);
  const [productQuery, setProductQuery] = useState('');
  const [productOptions, setProductOptions] = useState<Product[]>([]);
  const [selectedProdId, setSelectedProdId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    Promise.all([
      apiGet('/api/warehouses'),
      apiGet('/api/parties/cash-banks'),
    ])
      .then(([whRes, cbs]) => {
        setWarehouses(whRes.items);
        setCashBanks(cbs);
        if (!editingInvoice && !referenceInvoice && whRes.items.length > 0) {
          setWarehouseId((prev) => prev || String(whRes.items[0].id));
        }
      })
      .catch(() => {});
  }, [open, editingInvoice, referenceInvoice]);

  useEffect(() => {
    if (!open) return;
    const qs = new URLSearchParams({ page: '1', pageSize: '30' });
    if (productQuery.trim()) qs.set('search', productQuery.trim());
    apiRequest<{ items: Product[] }>(`/api/products?${qs.toString()}`)
      .then((res) => setProductOptions(res.items))
      .catch(() => {});
  }, [open, productQuery]);

  useEffect(() => {
    if (!open) return;
    if (editingInvoice) {
      setType(editingInvoice.type);
      setPartyId(editingInvoice.partyId ? String(editingInvoice.partyId) : '');
      setWarehouseId(String(editingInvoice.warehouseId));
      setInstallerId(editingInvoice.installerId ? String(editingInvoice.installerId) : '');
      setInstallerCommission(String(Math.round((editingInvoice.installerCommissionRial || 0) / divisor)));
      setPriceLevel(editingInvoice.priceLevel);
      setInvoiceDate(editingInvoice.invoiceDate);
      setTotalDiscountType(editingInvoice.totalDiscountType);
      setTotalDiscountValue(
        editingInvoice.totalDiscountType === 'percent'
          ? String(editingInvoice.totalDiscountValue)
          : String(Math.round(editingInvoice.totalDiscountValue / divisor))
      );
      setTaxRate(String(editingInvoice.taxRate));
      setDeliveryFee(String(Math.round(editingInvoice.deliveryFeeRial / divisor)));
      setInstallationFee(String(Math.round(editingInvoice.installationFeeRial / divisor)));
      setFreightCost(String(Math.round((editingInvoice.freightCostRial || 0) / divisor)));
      setOtherCost(String(Math.round((editingInvoice.otherCostRial || 0) / divisor)));
      setNote(editingInvoice.note);
      setLines(
        (editingInvoice.items || []).map((it) => ({
          productId: it.productId,
          productName: it.productName,
          productSku: it.productSku,
          tracksSerial: it.tracksSerial,
          quantity: it.quantity,
          unitPriceRial: it.unitPriceRial,
          discountType: it.discountType,
          discountValue: it.discountValue,
          serialText: (it.serialNumbers || []).join(', '),
        }))
      );
      setSettlements(editingInvoice.settlements || []);
    } else if (referenceInvoice) {
      const returnType: InvoiceType =
        referenceInvoice.type === 'purchase' ? 'purchase_return' : 'sale_return';
      setType(returnType);
      setPartyId(referenceInvoice.partyId ? String(referenceInvoice.partyId) : '');
      setWarehouseId(String(referenceInvoice.warehouseId));
      setInstallerId('');
      setInstallerCommission('0');
      setPriceLevel(referenceInvoice.priceLevel);
      setInvoiceDate(todayIsoDate());
      setTotalDiscountType('amount');
      setTotalDiscountValue('0');
      setTaxRate(String(referenceInvoice.taxRate));
      setDeliveryFee('0');
      setInstallationFee('0');
      setFreightCost('0');
      setOtherCost('0');
      setNote(`برگشت از فاکتور ${referenceInvoice.invoiceNumber}`);
      setLines(
        (referenceInvoice.items || []).map((it) => ({
          productId: it.productId,
          productName: it.productName,
          productSku: it.productSku,
          tracksSerial: it.tracksSerial,
          quantity: it.quantity,
          unitPriceRial: it.unitPriceRial,
          discountType: 'amount',
          discountValue: 0,
          serialText: (it.serialNumbers || []).join(', '),
        }))
      );
      setSettlements([]);
    } else {
      setType(initialType);
      setPartyId('');
      setInstallerId('');
      setInstallerCommission('0');
      setPriceLevel('retail');
      setInvoiceDate(todayIsoDate());
      setTotalDiscountType('amount');
      setTotalDiscountValue('0');
      setTaxRate(String(settings.vatRate ?? 10));
      setDeliveryFee('0');
      setInstallationFee('0');
      setFreightCost('0');
      setOtherCost('0');
      setNote('');
      setLines([]);
      setSettlements([]);
    }
  }, [open, editingInvoice, referenceInvoice, initialType, divisor, settings.vatRate]);

  const isPurchaseSide = type === 'purchase' || type === 'purchase_return';

  const priceForProduct = (p: Product, lvl: PriceLevel): number => {
    if (type === 'purchase' || type === 'purchase_return') {
      return p.lastCostRial ?? p.avgCostRial ?? p.retailPriceRial;
    }
    if (lvl === 'colleague') return p.colleaguePriceRial || p.retailPriceRial;
    if (lvl === 'installer') return p.installerPriceRial || p.retailPriceRial;
    return p.retailPriceRial;
  };

  const addProductToLines = (pidStr: string | null) => {
    if (!pidStr) return;
    const p = productOptions.find((x) => String(x.id) === pidStr);
    if (!p) return;
    setLines((prev) => {
      const idx = prev.findIndex((l) => l.productId === p.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
        return next;
      }
      return [
        ...prev,
        {
          productId: p.id,
          productName: p.name,
          productSku: p.sku,
          tracksSerial: p.tracksSerial,
          quantity: 1,
          unitPriceRial: priceForProduct(p, priceLevel),
          discountType: 'amount',
          discountValue: 0,
          serialText: '',
        },
      ];
    });
    setSelectedProdId(null);
    setProductQuery('');
  };

  // Live preview calculations (server recalculates authoritatively)
  const preview = useMemo(() => {
    const subtotal = lines.reduce((acc, l) => acc + Math.round(l.quantity * l.unitPriceRial), 0);
    const lineDisc = lines.reduce((acc, l) => {
      const gross = Math.round(l.quantity * l.unitPriceRial);
      const d =
        l.discountType === 'percent'
          ? Math.round((gross * Math.min(100, l.discountValue)) / 100)
          : Math.min(gross, Math.round(l.discountValue));
      return acc + d;
    }, 0);
    const afterLine = Math.max(0, subtotal - lineDisc);
    const tdVal = parseNumberInput(totalDiscountValue) || 0;
    const totalDisc =
      totalDiscountType === 'percent'
        ? Math.round((afterLine * Math.min(100, tdVal)) / 100)
        : Math.min(afterLine, Math.round(tdVal * divisor));
    const taxable = Math.max(0, afterLine - totalDisc);
    const vatPct = Math.max(0, Math.min(100, parseNumberInput(taxRate) || 0));
    const taxRial = Math.round((taxable * vatPct) / 100);
    const delRial = isPurchaseSide ? 0 : Math.max(0, Math.round((parseNumberInput(deliveryFee) || 0) * divisor));
    const instRial = isPurchaseSide ? 0 : Math.max(0, Math.round((parseNumberInput(installationFee) || 0) * divisor));
    const freightRial = isPurchaseSide ? Math.max(0, Math.round((parseNumberInput(freightCost) || 0) * divisor)) : 0;
    const otherRial = isPurchaseSide ? Math.max(0, Math.round((parseNumberInput(otherCost) || 0) * divisor)) : 0;
    const totalRial = taxable + taxRial + delRial + instRial + freightRial + otherRial;
    const extraTotal = freightRial + otherRial;
    const lineNetSum = lines.reduce((acc, l) => {
      const gross = Math.round(l.quantity * l.unitPriceRial);
      const d =
        l.discountType === 'percent'
          ? Math.round((gross * Math.min(100, l.discountValue)) / 100)
          : Math.min(gross, Math.round(l.discountValue));
      return acc + (gross - d);
    }, 0);

    const landedPerLine = lines.map((l) => {
      if (!isPurchaseSide || l.quantity <= 0) return 0;
      const gross = Math.round(l.quantity * l.unitPriceRial);
      const d =
        l.discountType === 'percent'
          ? Math.round((gross * Math.min(100, l.discountValue)) / 100)
          : Math.min(gross, Math.round(l.discountValue));
      const net = gross - d;
      const share = lineNetSum > 0 ? Math.round((extraTotal * net) / lineNetSum) : Math.round(extraTotal / Math.max(1, lines.length));
      return Math.round((net + share) / l.quantity);
    });

    return {
      subtotal,
      discount: lineDisc + totalDisc,
      taxRial,
      delRial,
      instRial,
      freightRial,
      otherRial,
      totalRial,
      landedPerLine,
    };
  }, [
    lines,
    totalDiscountType,
    totalDiscountValue,
    taxRate,
    deliveryFee,
    installationFee,
    freightCost,
    otherCost,
    isPurchaseSide,
    divisor,
  ]);

  const savingRef = useRef(false);

  const handleSave = async (finalizeNow: boolean) => {
    if (savingRef.current) return;
    if (!warehouseId) {
      toast.error('انبار را انتخاب کنید.');
      return;
    }
    if (lines.length === 0) {
      toast.error('حداقل یک کالا به فاکتور اضافه کنید.');
      return;
    }

    const totalDiscRaw = parseNumberInput(totalDiscountValue) || 0;
    const payload = {
      type,
      partyId: partyId ? Number(partyId) : null,
      warehouseId: Number(warehouseId),
      installerId: installerId ? Number(installerId) : null,
      installerCommissionRial: Math.max(0, Math.round((parseNumberInput(installerCommission) || 0) * divisor)),
      priceLevel,
      invoiceDate,
      totalDiscountType,
      totalDiscountValue: totalDiscountType === 'percent' ? totalDiscRaw : Math.round(totalDiscRaw * divisor),
      taxRate: Math.max(0, Math.min(100, parseNumberInput(taxRate) || 0)),
      deliveryFeeRial: preview.delRial,
      installationFeeRial: preview.instRial,
      freightCostRial: preview.freightRial,
      otherCostRial: preview.otherRial,
      referenceInvoiceId: referenceInvoice?.id ?? editingInvoice?.referenceInvoiceId ?? null,
      note,
      items: lines.map((l) => ({
        productId: l.productId,
        quantity: l.quantity,
        unitPriceRial: l.unitPriceRial,
        discountType: l.discountType,
        discountValue: l.discountValue,
        serialNumbers: l.serialText
          .split(/[\s,،]+/)
          .map((s) => s.trim())
          .filter(Boolean),
      })),
      settlements,
      finalizeNow,
    };

    savingRef.current = true;
    setSaving(true);
    try {
      const saved = editingInvoice
        ? await apiRequest<Invoice>(`/api/invoices/${editingInvoice.id}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
          })
        : await apiRequest<Invoice>('/api/invoices', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
      toast.success(
        finalizeNow
          ? `${INVOICE_TYPE_LABELS[saved.type]} ${saved.invoiceNumber} نهایی و در انبار ثبت شد.`
          : `پیش‌نویس ${saved.invoiceNumber} ذخیره شد.`
      );
      onSaved(saved, finalizeNow);
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ثبت فاکتور ناموفق بود.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const allowedTypes: Array<{ value: InvoiceType; label: string }> = [
    { value: 'sale', label: 'فروش' },
    ...(proformaOn ? [{ value: 'proforma' as InvoiceType, label: 'پیش‌فاکتور' }] : []),
    ...(canPurchase ? [{ value: 'purchase' as InvoiceType, label: 'خرید' }] : []),
    { value: 'sale_return', label: 'برگشت فروش' },
    ...(canPurchase ? [{ value: 'purchase_return' as InvoiceType, label: 'برگشت خرید' }] : []),
    ...(consignmentOn ? [{ value: 'consignment' as InvoiceType, label: 'امانی' }] : []),
  ];

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={editingInvoice ? `ویرایش پیش‌نویس ${editingInvoice.invoiceNumber}` : 'ثبت فاکتور جدید'}
      footer={
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="glass" onClick={() => onOpenChange(false)}>
            انصراف
          </Button>
          <Button variant="glass" loading={saving} onClick={() => void handleSave(false)}>
            ذخیره پیش‌نویس
          </Button>
          <Button variant="filled" loading={saving} onClick={() => void handleSave(true)}>
            ذخیره و نهایی‌سازی
          </Button>
        </div>
      }
    >
      <div className="w-full max-w-4xl space-y-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <div className="text-[13px] font-medium text-[var(--lg-muted)]">نوع فاکتور</div>
            <GlassSelect
              value={type}
              onValueChange={(v) => setType(v as InvoiceType)}
              items={allowedTypes}
              disabled={Boolean(editingInvoice || referenceInvoice)}
            />
          </div>
          <div className="space-y-1">
            <div className="text-[13px] font-medium text-[var(--lg-muted)]">مشتری / فروشنده</div>
            <PartySearchSelect
              value={partyId}
              activeOnly
              emptyOptionLabel="مشتری حضوری"
              onValueChange={(v, found) => {
                setPartyId(v);
                if (found && !isPurchaseSide) setPriceLevel(found.priceLevel);
              }}
            />
          </div>
        </div>

        {/* Add Product Picker */}
        <div className="flex flex-wrap items-end gap-3 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-3">
          <div className="flex-1 min-w-[240px] space-y-1">
            <div className="text-[13px] font-medium text-[var(--lg-muted)]">افزودن کالا به فاکتور</div>
            <Combobox
              items={productOptions.map((p) => ({
                value: String(p.id),
                label: `${p.name} (${p.sku}) — موجودی: ${p.totalStock}`,
              }))}
              filter={() => true}
              value={selectedProdId}
              onValueChange={addProductToLines}
              onInputValueChange={setProductQuery}
              placeholder="نام، کد یا بارکد کالا را جستجو کنید..."
              empty="کالایی یافت نشد"
            />
          </div>
        </div>

        {/* Items Table */}
        <div className="max-h-[45vh] overflow-auto rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)]">
          <table className="w-full min-w-[700px] border-separate border-spacing-0 text-xs">
            <thead>
              <tr>
                <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-3 py-2 text-right">کالا</th>
                <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-2 py-2 text-center w-20">تعداد</th>
                <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-2 py-2 text-right w-32">فی ({unitLabel})</th>
                <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-2 py-2 text-right w-36">تخفیف ردیف</th>
                {isPurchaseSide && (
                  <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-2 py-2 text-right w-28">قیمت تمام‌شده هر عدد</th>
                )}
                <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-2 py-2 text-right w-28">جمع خالص</th>
                <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-2 py-2 w-10"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--lg-separator)]">
              {lines.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[var(--lg-muted)]">
                    کالایی انتخاب نشده است. از کادر جستجوی بالا استفاده کنید.
                  </td>
                </tr>
              ) : (
                lines.map((l, idx) => {
                  const gross = Math.round(l.quantity * l.unitPriceRial);
                  const d =
                    l.discountType === 'percent'
                      ? Math.round((gross * Math.min(100, l.discountValue)) / 100)
                      : Math.min(gross, Math.round(l.discountValue));
                  return (
                    <tr key={`${l.productId}-${idx}`}>
                      <td className="px-3 py-2 space-y-1">
                        <div className="font-semibold">{l.productName}</div>
                        {serialsOn && l.tracksSerial && (
                          <Input
                            size="sm"
                            dir="ltr"
                            className="text-right"
                            placeholder="سریال‌ها (با ویرگول جدا کنید)"
                            value={l.serialText}
                            onValueChange={(v) => {
                              const next = [...lines];
                              next[idx] = { ...next[idx], serialText: v };
                              setLines(next);
                            }}
                          />
                        )}
                      </td>
                      <td className="px-2 py-2">
                        <Input
                          size="sm"
                          dir="ltr"
                          className="text-center tabular-nums"
                          value={String(l.quantity)}
                          onValueChange={(v) => {
                            const n = parseNumberInput(v);
                            const next = [...lines];
                            next[idx] = { ...next[idx], quantity: Number.isFinite(n) && n > 0 ? n : 1 };
                            setLines(next);
                          }}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <Input
                          size="sm"
                          dir="ltr"
                          className="text-right tabular-nums"
                          value={String(Math.round(l.unitPriceRial / divisor))}
                          onValueChange={(v) => {
                            const n = parseNumberInput(v);
                            const next = [...lines];
                            next[idx] = {
                              ...next[idx],
                              unitPriceRial: Number.isFinite(n) && n >= 0 ? Math.round(n * divisor) : 0,
                            };
                            setLines(next);
                          }}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <div className="flex items-center gap-1">
                          <Input
                            size="sm"
                            dir="ltr"
                            className="text-right tabular-nums"
                            value={
                              l.discountType === 'percent'
                                ? String(l.discountValue)
                                : String(Math.round(l.discountValue / divisor))
                            }
                            onValueChange={(v) => {
                              const n = parseNumberInput(v) || 0;
                              const next = [...lines];
                              next[idx] = {
                                ...next[idx],
                                discountValue: l.discountType === 'percent' ? Math.max(0, n) : Math.max(0, Math.round(n * divisor)),
                              };
                              setLines(next);
                            }}
                          />
                          <Button
                            variant="glass"
                            size="sm"
                            onClick={() => {
                              const next = [...lines];
                              next[idx] = {
                                ...next[idx],
                                discountType: l.discountType === 'percent' ? 'amount' : 'percent',
                                discountValue: 0,
                              };
                              setLines(next);
                            }}
                          >
                            {l.discountType === 'percent' ? '٪' : unitLabel[0]}
                          </Button>
                        </div>
                      </td>
                      {isPurchaseSide && (
                        <td className="px-2 py-2 tabular-nums text-[var(--app-accent)] font-medium">
                          {formatMoney(preview.landedPerLine[idx] || 0, currency, { withUnit: false })}
                        </td>
                      )}
                      <td className="px-2 py-2 tabular-nums font-semibold">
                        {formatMoney(gross - d, currency, { withUnit: false })}
                      </td>
                      <td className="px-2 py-2 text-center">
                        <Button
                          variant="glass"
                          destructive
                          size="sm"
                          aria-label="حذف ردیف"
                          icon={<Trash2 className="h-3.5 w-3.5" />}
                          onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                        />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Live Totals Card */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-3.5 text-[13px]">
          <div className="flex flex-wrap gap-4">
            <span>جمع کالاها: <strong>{formatMoney(preview.subtotal, currency)}</strong></span>
            <span>تخفیف: <strong>{formatMoney(preview.discount, currency)}</strong></span>
            <span>مالیات: <strong>{formatMoney(preview.taxRial, currency)}</strong></span>
            {isPurchaseSide && (preview.freightRial + preview.otherRial) > 0 && (
              <span className="text-[var(--app-accent)]">
                تقسیم هزینه روی کالاها: <strong>{formatMoney(preview.freightRial + preview.otherRial, currency)}</strong>
              </span>
            )}
          </div>
          <div className="text-base font-bold text-[var(--app-accent)]">
            جمع کل: {formatMoney(preview.totalRial, currency)}
          </div>
        </div>

        {/* Split Settlements (not needed for proforma) */}
        {type !== 'proforma' && (
          <div className="space-y-2">
            <div className="text-[13px] font-semibold text-[var(--lg-foreground)]">نحوه پرداخت</div>
            <SettlementEditor
              totalRial={preview.totalRial}
              currency={currency}
              cashBanks={cashBanks}
              rows={settlements}
              onChange={setSettlements}
            />
          </div>
        )}

        <CollapsibleDetails>
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {warehousesOn && (
                <div className="space-y-1">
                  <div className="text-[13px] font-medium text-[var(--lg-muted)]">انبار</div>
                  <GlassSelect
                    value={warehouseId}
                    onValueChange={setWarehouseId}
                    items={warehouses.map((w) => ({ value: String(w.id), label: w.name }))}
                  />
                </div>
              )}
              <JalaliDatePicker label="تاریخ فاکتور" value={invoiceDate} onChange={setInvoiceDate} />
              {!isPurchaseSide && (
                <div className="space-y-1">
                  <div className="text-[13px] font-medium text-[var(--lg-muted)]">نوع قیمت</div>
                  <GlassSelect
                    value={priceLevel}
                    onValueChange={(v) => setPriceLevel(v as PriceLevel)}
                    items={(Object.entries(PRICE_LEVEL_LABELS) as Array<[PriceLevel, string]>).map(
                      ([k, l]) => ({ value: k, label: l })
                    )}
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">نوع تخفیف کل</div>
                <SegmentedControl
                  size="sm"
                  value={totalDiscountType}
                  onValueChange={(v) => {
                    setTotalDiscountType(v as DiscountType);
                    setTotalDiscountValue('0');
                  }}
                  items={[
                    { value: 'amount', label: unitLabel },
                    { value: 'percent', label: 'درصد ٪' },
                  ]}
                />
              </div>
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">
                  مقدار تخفیف کل ({totalDiscountType === 'percent' ? '٪' : unitLabel})
                </div>
                <Input
                  dir="ltr"
                  className="text-right tabular-nums"
                  value={totalDiscountValue}
                  onValueChange={setTotalDiscountValue}
                />
              </div>
              <div className="space-y-1">
                <div className="text-[13px] font-medium text-[var(--lg-muted)]">مالیات ارزش افزوده (٪)</div>
                <Input dir="ltr" className="text-right tabular-nums" value={taxRate} onValueChange={setTaxRate} />
              </div>

              {isPurchaseSide ? (
                <>
                  <div className="space-y-1">
                    <div className="text-[13px] font-medium text-[var(--lg-muted)]">کرایه حمل خرید ({unitLabel})</div>
                    <Input dir="ltr" className="text-right tabular-nums" value={freightCost} onValueChange={setFreightCost} />
                  </div>
                  <div className="space-y-1">
                    <div className="text-[13px] font-medium text-[var(--lg-muted)]">سایر هزینه‌های خرید ({unitLabel})</div>
                    <Input dir="ltr" className="text-right tabular-nums" value={otherCost} onValueChange={setOtherCost} />
                  </div>
                </>
              ) : (
                <>
                  <div className="space-y-1">
                    <div className="text-[13px] font-medium text-[var(--lg-muted)]">هزینه ارسال ({unitLabel})</div>
                    <Input dir="ltr" className="text-right tabular-nums" value={deliveryFee} onValueChange={setDeliveryFee} />
                  </div>
                  <div className="space-y-1">
                    <div className="text-[13px] font-medium text-[var(--lg-muted)]">هزینه نصب ({unitLabel})</div>
                    <Input dir="ltr" className="text-right tabular-nums" value={installationFee} onValueChange={setInstallationFee} />
                  </div>
                  <div className="space-y-1">
                    <div className="text-[13px] font-medium text-[var(--lg-muted)]">نصاب / واسطه</div>
                    <PartySearchSelect
                      value={installerId}
                      partyType="installer"
                      activeOnly
                      emptyOptionLabel="بدون نصاب"
                      onValueChange={(v) => setInstallerId(v)}
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="text-[13px] font-medium text-[var(--lg-muted)]">پورسانت نصاب ({unitLabel})</div>
                    <Input
                      dir="ltr"
                      className="text-right tabular-nums"
                      value={installerCommission}
                      onValueChange={setInstallerCommission}
                    />
                  </div>
                </>
              )}
            </div>

            <Textarea label="یادداشت فاکتور" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </CollapsibleDetails>
      </div>
    </Modal>
  );
}

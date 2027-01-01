import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PriceInput } from '../components/ui/PriceInput.tsx';
import { Button, Combobox, Input, Modal, SegmentedControl, Switch } from 'glisse';
import {
  Barcode,
  CreditCard,
  PauseCircle,
  PlayCircle,
  Printer,
  QrCode,
  Trash2,
  Truck,
} from 'lucide-react';
import { toast } from 'sonner';
import { AppLayout } from '../components/layout/AppLayout.tsx';
import { Card } from '../components/ui/Card.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { CollapsibleDetails } from '../components/ui/CollapsibleDetails.tsx';
import { GlassSelect } from '../components/ui/GlassSelect.tsx';
import { JalaliDatePicker } from '../components/ui/JalaliDatePicker.tsx';
import { SettlementEditor } from '../components/invoices/SettlementEditor.tsx';
import { InvoicePrintModal } from './InvoicePrintView.tsx';
import { PartySearchSelect } from '../components/ui/EntitySearchSelect.tsx';
import { apiGet, apiRequest, ApiError } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useScanner } from '../context/ScannerContext.tsx';
import { useKeyboardShortcuts } from '../lib/shortcuts.ts';
import { formatMoney, parseNumberInput, toPersianDigits } from '../../../shared/normalize.ts';
import { todayIsoDate } from '../../../shared/jalali.ts';
import {
  PRICE_LEVEL_LABELS,
  type CashBank,
  type DiscountType,
  type HeldCart,
  type Invoice,
  type InvoiceSettlement,
  type Party,
  type PriceLevel,
  type Product,
  type Warehouse,
} from '../../../shared/types.ts';

interface PosLine {
  productId: number;
  productName: string;
  productSku: string;
  unit: string;
  tracksSerial: boolean;
  retailPriceRial: number;
  colleaguePriceRial: number;
  installerPriceRial: number;
  quantity: number;
  unitPriceRial: number;
  discountType: DiscountType;
  discountValue: number;
  serialNumbers: string[];
}

interface CartPayload {
  lines: PosLine[];
  partyId: string;
  newCustomerName?: string;
  newCustomerMobile?: string;
  newCustomerAddress?: string;
  installerId: string;
  installerCommission: string;
  priceLevel: PriceLevel;
  totalDiscountType: DiscountType;
  totalDiscountValue: string;
  deliveryFee: string;
  installationFee: string;
  note: string;
}

export function PosPage() {
  const { settings, hasFeature } = useAuth();
  const serialsOn = hasFeature('serials');
  const deliveryOn = hasFeature('delivery');
  const warehousesOn = hasFeature('warehouses');
  const { registerCustomHandler, openCameraScanner } = useScanner();
  const currency = settings.displayCurrency;
  const divisor = currency === 'toman' ? 10 : 1;
  const unitLabel = currency === 'toman' ? 'تومان' : 'ریال';

  const productSearchRef = useRef<HTMLInputElement>(null);
  const customerRef = useRef<HTMLInputElement>(null);
  const finalizingRef = useRef(false);

  const [lines, setLines] = useState<PosLine[]>([]);
  const [partyId, setPartyId] = useState('');
  const [newCustomerName, setNewCustomerName] = useState('');
  const [newCustomerMobile, setNewCustomerMobile] = useState('');
  const [newCustomerAddress, setNewCustomerAddress] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [installerId, setInstallerId] = useState('');
  const [installerCommission, setInstallerCommission] = useState('0');
  const [priceLevel, setPriceLevel] = useState<PriceLevel>('retail');
  const [totalDiscountType, setTotalDiscountType] = useState<DiscountType>('amount');
  const [totalDiscountValue, setTotalDiscountValue] = useState('0');
  const [taxRate, setTaxRate] = useState(String(settings.vatRate ?? 10));
  const [deliveryFee, setDeliveryFee] = useState('0');
  const [installationFee, setInstallationFee] = useState('0');
  const [note, setNote] = useState('');

  // Lookups
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [selectedParty, setSelectedParty] = useState<Party | null>(null);
  const [cashBanks, setCashBanks] = useState<CashBank[]>([]);
  const [productQuery, setProductQuery] = useState('');
  const [productOptions, setProductOptions] = useState<Product[]>([]);
  const [heldCarts, setHeldCarts] = useState<HeldCart[]>([]);

  // Modals
  const [serialPrompt, setSerialPrompt] = useState<{ productId: number; productName: string; input: string } | null>(null);
  const [settleOpen, setSettleOpen] = useState(false);
  const [settlements, setSettlements] = useState<InvoiceSettlement[]>([]);
  const [needsDelivery, setNeedsDelivery] = useState(false);
  const [needsInstall, setNeedsInstall] = useState(false);
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [deliveryPhone, setDeliveryPhone] = useState('');
  const [deliveryDate, setDeliveryDate] = useState(todayIsoDate());
  const [finalizing, setFinalizing] = useState(false);

  const [holdsOpen, setHoldsOpen] = useState(false);
  const [holdLabel, setHoldLabel] = useState('');
  const [lastInvoiceId, setLastInvoiceId] = useState<number | null>(null);
  const [printId, setPrintId] = useState<number | null>(null);

  const loadHeldCarts = useCallback(async () => {
    try {
      const list = await apiRequest<HeldCart[]>('/api/held-carts');
      setHeldCarts(list);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    Promise.all([
      apiGet('/api/warehouses'),
      apiGet('/api/parties/cash-banks'),
    ])
      .then(([whRes, cbs]) => {
        setWarehouses(whRes.items);
        setCashBanks(cbs);
        if (whRes.items.length > 0) setWarehouseId(String(whRes.items[0].id));
      })
      .catch(() => {});
    void loadHeldCarts();
  }, [loadHeldCarts]);

  useEffect(() => {
    const qs = new URLSearchParams({ page: '1', pageSize: '25' });
    if (productQuery.trim()) qs.set('search', productQuery.trim());
    apiRequest<{ items: Product[] }>(`/api/products?${qs.toString()}`)
      .then((res) => setProductOptions(res.items))
      .catch(() => {});
  }, [productQuery]);

  useEffect(() => {
    setTaxRate(String(settings.vatRate ?? 10));
  }, [settings.vatRate]);

  const priceForLevel = (p: { retailPriceRial: number; colleaguePriceRial: number; installerPriceRial: number }, lvl: PriceLevel) => {
    if (lvl === 'colleague') return p.colleaguePriceRial || p.retailPriceRial;
    if (lvl === 'installer') return p.installerPriceRial || p.retailPriceRial;
    return p.retailPriceRial;
  };

  const applyPriceLevel = (lvl: PriceLevel) => {
    setPriceLevel(lvl);
    setLines((prev) =>
      prev.map((l) => ({
        ...l,
        unitPriceRial: priceForLevel(l, lvl),
      }))
    );
  };

  const addProduct = useCallback(
    (p: Product) => {
      if (serialsOn && p.tracksSerial) {
        setSerialPrompt({ productId: p.id, productName: p.name, input: '' });
      }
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
            unit: p.unit,
            tracksSerial: p.tracksSerial,
            retailPriceRial: p.retailPriceRial,
            colleaguePriceRial: p.colleaguePriceRial,
            installerPriceRial: p.installerPriceRial,
            quantity: 1,
            unitPriceRial: priceForLevel(p, priceLevel),
            discountType: 'amount',
            discountValue: 0,
            serialNumbers: [],
          },
        ];
      });
    },
    [priceLevel]
  );

  // Register POS scanner handler (USB/BT wedge + camera)
  useEffect(() => {
    registerCustomHandler((code) => {
      void (async () => {
        try {
          const product = await apiRequest<Product>(
            `/api/products/lookup/barcode/${encodeURIComponent(code)}`
          );
          addProduct(product);
          toast.success(`افزوده شد: ${product.name}`);
        } catch (err) {
          if (err instanceof ApiError && err.status === 404) {
            toast.warning(`بارکد «${code}» یافت نشد.`);
          } else {
            toast.error('خطا در جستجوی بارکد.');
          }
        }
      })();
    });
    return () => registerCustomHandler(null);
  }, [registerCustomHandler, addProduct]);

  const totals = useMemo(() => {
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
    const delRial = Math.max(0, Math.round((parseNumberInput(deliveryFee) || 0) * divisor));
    const instRial = Math.max(0, Math.round((parseNumberInput(installationFee) || 0) * divisor));
    return {
      subtotal,
      discount: lineDisc + totalDisc,
      taxRial,
      delRial,
      instRial,
      totalRial: taxable + taxRial + delRial + instRial,
    };
  }, [lines, totalDiscountType, totalDiscountValue, taxRate, deliveryFee, installationFee, divisor]);

  const openSettleModal = useCallback(() => {
    if (lines.length === 0) {
      toast.warning('سبد فروش خالی است.');
      return;
    }
    const defaultPos = cashBanks.find((c) => c.type === 'pos')?.id ?? null;
    setSettlements([
      {
        method: 'card',
        amountRial: totals.totalRial,
        cashBankId: defaultPos,
        referenceNo: '',
        checkNumber: '',
        sayadId: '',
        bankName: '',
        dueDate: null,
        installmentCount: 0,
        note: '',
      },
    ]);
    const party = selectedParty && String(selectedParty.id) === partyId ? selectedParty : null;
    setDeliveryAddress(party?.address || newCustomerAddress.trim());
    setDeliveryPhone(party?.mobile || party?.phone || newCustomerMobile.trim());
    setNeedsDelivery(totals.delRial > 0);
    setNeedsInstall(totals.instRial > 0);
    setSettleOpen(true);
  }, [
    lines.length,
    cashBanks,
    totals.totalRial,
    totals.delRial,
    totals.instRial,
    selectedParty,
    partyId,
    newCustomerAddress,
    newCustomerMobile,
  ]);

  const clearCart = () => {
    setLines([]);
    setPartyId('');
    setSelectedParty(null);
    setNewCustomerName('');
    setNewCustomerMobile('');
    setNewCustomerAddress('');
    setInstallerId('');
    setInstallerCommission('0');
    setTotalDiscountValue('0');
    setDeliveryFee('0');
    setInstallationFee('0');
    setNote('');
    setSettlements([]);
    setNeedsDelivery(false);
    setNeedsInstall(false);
  };

  const holdCurrentCart = async () => {
    if (lines.length === 0) {
      toast.warning('سبد فروش خالی است.');
      return;
    }
    const label =
      holdLabel.trim() ||
      `سبد معلق ${toPersianDigits(heldCarts.length + 1)} (${toPersianDigits(lines.length)} قلم)`;
    const payload: CartPayload = {
      lines,
      partyId,
      newCustomerName,
      newCustomerMobile,
      newCustomerAddress,
      installerId,
      installerCommission,
      priceLevel,
      totalDiscountType,
      totalDiscountValue,
      deliveryFee,
      installationFee,
      note,
    };
    try {
      await apiRequest('/api/held-carts', {
        method: 'POST',
        body: JSON.stringify({ label, payloadJson: JSON.stringify(payload) }),
      });
      toast.success(`سبد «${label}» معلق شد.`);
      setHoldLabel('');
      clearCart();
      void loadHeldCarts();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ثبت سبد معلق ناموفق بود.');
    }
  };

  const resumeCart = async (hc: HeldCart) => {
    try {
      const data = JSON.parse(hc.payloadJson) as CartPayload;
      setLines(data.lines || []);
      setPartyId(data.partyId || '');
      setNewCustomerName(data.newCustomerName || '');
      setNewCustomerMobile(data.newCustomerMobile || '');
      setNewCustomerAddress(data.newCustomerAddress || '');
      setInstallerId(data.installerId || '');
      setInstallerCommission(data.installerCommission || '0');
      setPriceLevel(data.priceLevel || 'retail');
      setTotalDiscountType(data.totalDiscountType || 'amount');
      setTotalDiscountValue(data.totalDiscountValue || '0');
      setDeliveryFee(data.deliveryFee || '0');
      setInstallationFee(data.installationFee || '0');
      setNote(data.note || '');
      await apiRequest(`/api/held-carts/${hc.id}`, { method: 'DELETE' });
      void loadHeldCarts();
      setHoldsOpen(false);
      toast.success(`سبد «${hc.label}» بازیابی شد.`);
    } catch {
      toast.error('خطا در بازیابی سبد معلق.');
    }
  };

  const deleteHeldCart = async (id: number) => {
    try {
      await apiRequest(`/api/held-carts/${id}`, { method: 'DELETE' });
      void loadHeldCarts();
    } catch {
      toast.error('حذف سبد معلق ناموفق بود.');
    }
  };

  const finalizeSale = async () => {
    if (finalizingRef.current) return;
    if (!warehouseId) {
      toast.error('انبار فروش انتخاب نشده است.');
      return;
    }
    const nameTrimmed = newCustomerName.trim();
    const mobileTrimmed = newCustomerMobile.trim();
    const addressTrimmed = newCustomerAddress.trim();
    if (!partyId && nameTrimmed.length === 1 && !mobileTrimmed) {
      toast.error('نام مشتری حداقل باید ۲ کاراکتر باشد.');
      return;
    }

    const tdRaw = parseNumberInput(totalDiscountValue) || 0;
    finalizingRef.current = true;
    setFinalizing(true);
    try {
      let resolvedPartyId: number | null = partyId ? Number(partyId) : null;
      let autoCreatedPartyName: string | null = null;

      if (!resolvedPartyId && (nameTrimmed || mobileTrimmed || addressTrimmed)) {
        if (mobileTrimmed) {
          const existing = await apiRequest<{ items: Party[] }>(
            `/api/parties?type=customer&page=1&pageSize=10&search=${encodeURIComponent(mobileTrimmed)}`
          ).catch(() => ({ items: [] as Party[] }));
          const matched = existing.items.find(
            (p) => p.mobile === mobileTrimmed || p.phone === mobileTrimmed
          );
          if (matched) {
            resolvedPartyId = matched.id;
            setPartyId(String(matched.id));
            setSelectedParty(matched);
          }
        }

        if (!resolvedPartyId) {
          const fallbackName =
            nameTrimmed.length >= 2
              ? nameTrimmed
              : mobileTrimmed
                ? `مشتری ${mobileTrimmed}`
                : 'مشتری جدید';
          const created = await apiRequest<Party>('/api/parties', {
            method: 'POST',
            body: JSON.stringify({
              type: 'customer',
              fullName: fallbackName,
              mobile: mobileTrimmed,
              address: addressTrimmed,
              priceLevel,
              isActive: true,
            }),
          });
          resolvedPartyId = created.id;
          autoCreatedPartyName = created.fullName;
          // Persist immediately so a retry on invoice failure does not create a duplicate
          setPartyId(String(created.id));
          setSelectedParty(created);
          setNewCustomerName('');
          setNewCustomerMobile('');
          setNewCustomerAddress('');
        }
      }

      const saved = await apiRequest<Invoice>('/api/invoices', {
        method: 'POST',
        body: JSON.stringify({
          type: 'sale',
          partyId: resolvedPartyId,
          warehouseId: Number(warehouseId),
          installerId: installerId ? Number(installerId) : null,
          installerCommissionRial: Math.max(0, Math.round((parseNumberInput(installerCommission) || 0) * divisor)),
          priceLevel,
          invoiceDate: todayIsoDate(),
          totalDiscountType,
          totalDiscountValue: totalDiscountType === 'percent' ? tdRaw : Math.round(tdRaw * divisor),
          taxRate: Math.max(0, Math.min(100, parseNumberInput(taxRate) || 0)),
          deliveryFeeRial: totals.delRial,
          installationFeeRial: totals.instRial,
          note,
          items: lines.map((l) => ({
            productId: l.productId,
            quantity: l.quantity,
            unitPriceRial: l.unitPriceRial,
            discountType: l.discountType,
            discountValue: l.discountValue,
            serialNumbers: l.serialNumbers,
          })),
          settlements,
          delivery:
            deliveryOn && (needsDelivery || needsInstall || totals.delRial > 0 || totals.instRial > 0)
              ? {
                  technicianId: installerId ? Number(installerId) : null,
                  address: deliveryAddress || addressTrimmed,
                  phone: deliveryPhone || mobileTrimmed,
                  scheduledDate: deliveryDate,
                  needsInstallation: needsInstall,
                  note: '',
                }
              : null,
          finalizeNow: true,
        }),
      });
      toast.success(
        autoCreatedPartyName
          ? `فروش ${saved.invoiceNumber} ثبت و مشتری «${autoCreatedPartyName}» به لیست مشتریان اضافه شد.`
          : `فروش ${saved.invoiceNumber} نهایی و از انبار کسر شد.`
      );
      setSettleOpen(false);
      setLastInvoiceId(saved.id);
      setPrintId(saved.id);
      clearCart();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ثبت فروش ناموفق بود.');
    } finally {
      finalizingRef.current = false;
      setFinalizing(false);
    }
  };

  // POS keyboard shortcuts (code-based so Persian layout works!)
  useKeyboardShortcuts([
    {
      key: 'F2',
      allowInInput: true,
      handler: () => productSearchRef.current?.focus(),
    },
    {
      key: 'F4',
      allowInInput: true,
      handler: () => customerRef.current?.focus(),
    },
    {
      key: 'F8',
      allowInInput: true,
      handler: () => void holdCurrentCart(),
    },
    {
      key: 'F9',
      allowInInput: true,
      handler: () => openSettleModal(),
    },
    {
      key: 'KeyP',
      alt: true,
      allowInInput: true,
      handler: () => {
        if (lastInvoiceId) setPrintId(lastInvoiceId);
      },
    },
  ]);

  const confirmSerialAdd = () => {
    if (!serialPrompt) return;
    const sn = serialPrompt.input.trim();
    if (!sn) {
      setSerialPrompt(null);
      return;
    }
    setLines((prev) =>
      prev.map((l) => {
        if (l.productId !== serialPrompt.productId) return l;
        if (l.serialNumbers.includes(sn)) return l;
        return { ...l, serialNumbers: [...l.serialNumbers, sn] };
      })
    );
    setSerialPrompt(null);
  };

  return (
    <AppLayout
      title="فروش (صندوق)"
      subtitle="F2 کالا · F4 مشتری · F8 نگه‌داشتن سبد · F9 پرداخت و ثبت · Alt+P چاپ قبلی"
      toolbarActions={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="filled"
            size="sm"
            icon={<QrCode className="h-4 w-4" />}
            onClick={openCameraScanner}
          >
            اسکن QR
          </Button>
          <Button
            variant="glass"
            size="sm"
            icon={<PauseCircle className="h-4 w-4" />}
            onClick={() => setHoldsOpen(true)}
          >
            سبدهای نگه‌داشته‌شده ({toPersianDigits(heldCarts.length)})
          </Button>
          {lastInvoiceId && (
            <Button
              variant="glass"
              size="sm"
              icon={<Printer className="h-4 w-4" />}
              onClick={() => setPrintId(lastInvoiceId)}
            >
              چاپ قبلی
            </Button>
          )}
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
        {/* Right / Main Cart Area */}
        <div className="lg:col-span-8 space-y-4">
          <Card padding="sm">
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex-1 min-w-[230px] space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--lg-muted)]">
                  <Barcode className="h-3.5 w-3.5" />
                  <span>اسکن بارکد یا جستجوی کالا (F2)</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex-1 min-w-0">
                    <Combobox
                      ref={productSearchRef}
                      items={productOptions.map((p) => ({
                        value: String(p.id),
                        label: `${p.name} — ${formatMoney(priceForLevel(p, priceLevel), currency, { withUnit: false })} (${p.totalStock} موجود)`,
                      }))}
                      filter={() => true}
                      value={null}
                      onValueChange={(val) => {
                        const p = productOptions.find((x) => String(x.id) === val);
                        if (p) addProduct(p);
                        setProductQuery('');
                      }}
                      onInputValueChange={setProductQuery}
                      placeholder="نام، کد یا بارکد را وارد کنید..."
                      empty="کالایی یافت نشد"
                    />
                  </div>
                  <Button
                    variant="glass"
                    size="sm"
                    icon={<QrCode className="h-4 w-4" />}
                    onClick={openCameraScanner}
                    aria-label="اسکن QR و بارکد با دوربین"
                    title="اسکن QR و بارکد با دوربین"
                  >
                    اسکن
                  </Button>
                </div>
              </div>

              {warehousesOn && (
                <div className="w-40 space-y-1">
                  <div className="text-xs font-medium text-[var(--lg-muted)]">انبار فروش</div>
                  <GlassSelect
                    value={warehouseId}
                    onValueChange={setWarehouseId}
                    items={warehouses.map((w) => ({ value: String(w.id), label: w.name }))}
                  />
                </div>
              )}

              <div className="w-36 space-y-1">
                <div className="text-xs font-medium text-[var(--lg-muted)]">سطح قیمت</div>
                <GlassSelect
                  value={priceLevel}
                  onValueChange={(v) => applyPriceLevel(v as PriceLevel)}
                  items={(Object.entries(PRICE_LEVEL_LABELS) as Array<[PriceLevel, string]>).map(
                    ([k, l]) => ({ value: k, label: l })
                  )}
                />
              </div>
            </div>
          </Card>

          {/* Cart Table */}
          <Card padding="none">
            <div className="max-h-[calc(100dvh-300px)] overflow-auto">
              <table className="w-full min-w-[620px] border-separate border-spacing-0 text-xs">
                <thead>
                  <tr>
                    <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-3.5 py-2.5 text-right">کالا</th>
                    <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-2 py-2.5 text-center w-24">تعداد</th>
                    <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-2 py-2.5 text-right w-28">فی ({unitLabel})</th>
                    <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-2 py-2.5 text-right w-32">تخفیف ردیف</th>
                    <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-3 py-2.5 text-left w-28">جمع</th>
                    <th className="sticky top-0 z-10 border-b border-[var(--lg-separator)] bg-[var(--app-surface-subtle)] px-2 py-2.5 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--lg-separator)]">
                  {lines.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-16 text-center text-[var(--lg-muted)]">
                        <Barcode className="mx-auto mb-2 h-8 w-8 opacity-40" />
                        <div className="text-sm font-medium text-[var(--lg-foreground)]">
                          آماده اسکن یا افزودن کالا
                        </div>
                        <div className="mt-1 text-xs">
                          بارکد را اسکن کنید (تکرار اسکن تعداد را افزایش می‌دهد) یا کلید F2 را بزنید.
                        </div>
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
                        <tr key={l.productId}>
                          <td className="px-3.5 py-2.5">
                            <div className="font-semibold text-[var(--lg-foreground)]">{l.productName}</div>
                            <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                              <span className="text-[12px] text-[var(--lg-muted)]">{l.productSku}</span>
                              {serialsOn && l.tracksSerial && (
                                <Button
                                  variant="glass"
                                  size="sm"
                                  onClick={() =>
                                    setSerialPrompt({
                                      productId: l.productId,
                                      productName: l.productName,
                                      input: '',
                                    })
                                  }
                                >
                                  سریال ({toPersianDigits(l.serialNumbers.length)}/{toPersianDigits(l.quantity)})
                                </Button>
                              )}
                            </div>
                          </td>
                          <td className="px-2 py-2.5">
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
                          <td className="px-2 py-2.5">
                            <PriceInput
                              size="sm"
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
                          <td className="px-2 py-2.5">
                            <div className="flex items-center gap-1">
                              <PriceInput
                                size="sm"
                                delimited={l.discountType === 'amount'}
                                allowDecimal={l.discountType === 'percent'}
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
                                    discountValue:
                                      l.discountType === 'percent' ? Math.max(0, n) : Math.max(0, Math.round(n * divisor)),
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
                          <td className="px-3 py-2.5 text-left font-bold tabular-nums">
                            {formatMoney(gross - d, currency, { withUnit: false })}
                          </td>
                          <td className="px-2 py-2.5 text-center">
                            <Button
                              variant="glass"
                              destructive
                              size="sm"
                              aria-label="حذف"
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
          </Card>
        </div>

        {/* Left / Summary & Checkout Column */}
        <div className="lg:col-span-4 space-y-4">
          <Card className="space-y-3.5">
            <div className="space-y-1">
              <div className="text-xs font-medium text-[var(--lg-muted)]">مشتری (F4)</div>
              <PartySearchSelect
                ref={customerRef}
                value={partyId}
                activeOnly
                emptyOptionLabel="مشتری حضوری (نقدی)"
                placeholder="مشتری حضوری"
                emptyText="یافت نشد"
                onValueChange={(idStr, found) => {
                  setPartyId(idStr);
                  setSelectedParty(found);
                  if (found) {
                    setNewCustomerName('');
                    setNewCustomerMobile('');
                    setNewCustomerAddress('');
                    applyPriceLevel(found.priceLevel);
                  }
                }}
              />
            </div>

            {!partyId && (
              <div className="space-y-2 rounded-xl border border-dashed border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-2.5">
                <div className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--lg-muted)]">
                  <span className="font-medium text-[var(--app-text)]">مشخصات مشتری جدید (اختیاری)</span>
                  <span>افزودن خودکار به لیست</span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <Input
                    size="sm"
                    placeholder="نام و نام خانوادگی"
                    value={newCustomerName}
                    onValueChange={setNewCustomerName}
                  />
                  <Input
                    size="sm"
                    dir="ltr"
                    className="text-right tabular-nums"
                    placeholder="شماره موبایل"
                    value={newCustomerMobile}
                    onValueChange={setNewCustomerMobile}
                  />
                </div>
                <Input
                  size="sm"
                  placeholder="نشانی (اختیاری)"
                  value={newCustomerAddress}
                  onValueChange={setNewCustomerAddress}
                />
              </div>
            )}

            <CollapsibleDetails>
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <div className="text-[12px] font-medium text-[var(--lg-muted)]">نصاب / معرف</div>
                    <PartySearchSelect
                      size="sm"
                      value={installerId}
                      partyType="installer"
                      activeOnly
                      emptyOptionLabel="ندارد"
                      onValueChange={(v) => setInstallerId(v)}
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="text-[12px] font-medium text-[var(--lg-muted)]">پورسانت ({unitLabel})</div>
                    <PriceInput
                      size="sm"
                      value={installerCommission}
                      onValueChange={setInstallerCommission}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="text-[var(--lg-muted)]">تخفیف کل</span>
                    <SegmentedControl
                      size="sm"
                      value={totalDiscountType}
                      onValueChange={(v) => {
                        setTotalDiscountType(v as DiscountType);
                        setTotalDiscountValue('0');
                      }}
                      items={[
                        { value: 'amount', label: unitLabel },
                        { value: 'percent', label: '٪' },
                      ]}
                    />
                  </div>
                  <PriceInput
                    size="sm"
                    delimited={totalDiscountType === 'amount'}
                    allowDecimal={totalDiscountType === 'percent'}
                    value={totalDiscountValue}
                    onValueChange={setTotalDiscountValue}
                  />
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <div className="text-[12px] text-[var(--lg-muted)]">مالیات (٪)</div>
                    <Input size="sm" dir="ltr" className="text-right tabular-nums" value={taxRate} onValueChange={setTaxRate} />
                  </div>
                  <div className="space-y-1">
                    <div className="text-[12px] text-[var(--lg-muted)]">ارسال</div>
                    <PriceInput size="sm" value={deliveryFee} onValueChange={setDeliveryFee} />
                  </div>
                  <div className="space-y-1">
                    <div className="text-[12px] text-[var(--lg-muted)]">نصب</div>
                    <PriceInput size="sm" value={installationFee} onValueChange={setInstallationFee} />
                  </div>
                </div>
              </div>
            </CollapsibleDetails>

            {/* Totals Breakdown */}
            <div className="space-y-1.5 border-t border-[var(--lg-separator)] pt-3 text-[13px]">
              <div className="flex justify-between">
                <span className="text-[var(--lg-muted)]">جمع کالاها:</span>
                <span>{formatMoney(totals.subtotal, currency)}</span>
              </div>
              {totals.discount > 0 && (
                <div className="flex justify-between text-[var(--app-danger)]">
                  <span>تخفیف:</span>
                  <span>- {formatMoney(totals.discount, currency)}</span>
                </div>
              )}
              {totals.taxRial > 0 && (
                <div className="flex justify-between">
                  <span className="text-[var(--lg-muted)]">مالیات:</span>
                  <span>{formatMoney(totals.taxRial, currency)}</span>
                </div>
              )}
              {(totals.delRial > 0 || totals.instRial > 0) && (
                <div className="flex justify-between">
                  <span className="text-[var(--lg-muted)]">ارسال و نصب:</span>
                  <span>{formatMoney(totals.delRial + totals.instRial, currency)}</span>
                </div>
              )}
              <div className="flex justify-between items-center border-t border-[var(--lg-separator)] pt-2.5 text-base font-bold">
                <span>قابل پرداخت:</span>
                <span className="text-[var(--app-accent)]">{formatMoney(totals.totalRial, currency)}</span>
              </div>
            </div>

            <div className="flex flex-col gap-2 pt-1">
              <Button
                variant="filled"
                size="lg"
                icon={<CreditCard className="h-4 w-4" />}
                onClick={openSettleModal}
                disabled={lines.length === 0}
              >
                پرداخت و ثبت نهایی (F9)
              </Button>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  variant="glass"
                  icon={<PauseCircle className="h-4 w-4" />}
                  onClick={() => void holdCurrentCart()}
                  disabled={lines.length === 0}
                >
                  نگه‌داشتن سبد
                </Button>
                <Button
                  variant="glass"
                  destructive
                  onClick={clearCart}
                  disabled={lines.length === 0}
                >
                  پاک‌سازی
                </Button>
              </div>
            </div>
          </Card>
        </div>
      </div>

      {/* Serial Number Prompt */}
      <Modal
        open={Boolean(serialPrompt)}
        onOpenChange={(o) => {
          if (!o) setSerialPrompt(null);
        }}
        title={`ثبت شماره سریال: ${serialPrompt?.productName || ''}`}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setSerialPrompt(null)}>
              بستن
            </Button>
            <Button variant="filled" onClick={confirmSerialAdd}>
              افزودن سریال
            </Button>
          </div>
        }
      >
        <div className="w-full max-w-md space-y-2">
          <div className="text-xs text-[var(--lg-muted)]">
            شماره سریال دستگاه را اسکن یا تایپ کنید:
          </div>
          <Input
            autoFocus
            dir="ltr"
            className="text-right"
            value={serialPrompt?.input || ''}
            onValueChange={(v) =>
              setSerialPrompt((prev) => (prev ? { ...prev, input: v } : null))
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter') confirmSerialAdd();
            }}
          />
          {serialPrompt && (
            <div className="flex flex-wrap gap-1.5 pt-2">
              {lines
                .find((l) => l.productId === serialPrompt.productId)
                ?.serialNumbers.map((sn) => (
                  <Badge key={sn} tone="accent">
                    {sn}
                  </Badge>
                ))}
            </div>
          )}
        </div>
      </Modal>

      {/* Settlement & Delivery Finalize Modal */}
      <Modal
        open={settleOpen}
        onOpenChange={setSettleOpen}
        title={`تسویه نهایی — ${formatMoney(totals.totalRial, currency)}`}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setSettleOpen(false)}>
              انصراف
            </Button>
            <Button variant="filled" loading={finalizing} onClick={finalizeSale}>
              ثبت نهایی و چاپ فیش
            </Button>
          </div>
        }
      >
        <div className="w-full max-w-3xl space-y-4">
          <SettlementEditor
            totalRial={totals.totalRial}
            currency={currency}
            cashBanks={cashBanks}
            rows={settlements}
            onChange={setSettlements}
          />

          {deliveryOn && (
            <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-1.5 font-semibold">
                  <Truck className="h-4 w-4 text-[var(--lg-muted)]" />
                  <span>هماهنگی ارسال و نصب</span>
                </div>
                <div className="flex items-center gap-4">
                  <label className="flex items-center gap-2">
                    <span>ارسال</span>
                    <Switch checked={needsDelivery} onCheckedChange={setNeedsDelivery} />
                  </label>
                  <label className="flex items-center gap-2">
                    <span>نصب</span>
                    <Switch checked={needsInstall} onCheckedChange={setNeedsInstall} />
                  </label>
                </div>
              </div>

              {(needsDelivery || needsInstall) && (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div className="sm:col-span-2 space-y-1">
                    <div className="text-[12px] text-[var(--lg-muted)]">نشانی تحویل</div>
                    <Input size="sm" value={deliveryAddress} onValueChange={setDeliveryAddress} />
                  </div>
                  <div className="space-y-1">
                    <div className="text-[12px] text-[var(--lg-muted)]">تلفن هماهنگی</div>
                    <Input size="sm" dir="ltr" className="text-right tabular-nums" value={deliveryPhone} onValueChange={setDeliveryPhone} />
                  </div>
                  <JalaliDatePicker label="تاریخ تحویل / نصب" value={deliveryDate} onChange={setDeliveryDate} />
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>

      {/* Held Carts Modal */}
      <Modal
        open={holdsOpen}
        onOpenChange={setHoldsOpen}
        title="سبدهای نگه‌داشته‌شده"
        footer={
          <Button variant="glass" onClick={() => setHoldsOpen(false)}>
            بستن
          </Button>
        }
      >
        <div className="w-full max-w-md space-y-3">
          {heldCarts.length === 0 ? (
            <div className="py-8 text-center text-[13px] text-[var(--lg-muted)]">
              هیچ سبد نگه‌داشته‌شده‌ای وجود ندارد.
            </div>
          ) : (
            heldCarts.map((hc) => (
              <div
                key={hc.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold truncate">{hc.label}</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    variant="filled"
                    size="sm"
                    icon={<PlayCircle className="h-3.5 w-3.5" />}
                    onClick={() => void resumeCart(hc)}
                  >
                    بازیابی
                  </Button>
                  <Button
                    variant="glass"
                    destructive
                    size="sm"
                    aria-label="حذف"
                    icon={<Trash2 className="h-3.5 w-3.5" />}
                    onClick={() => void deleteHeldCart(hc.id)}
                  />
                </div>
              </div>
            ))
          )}
        </div>
      </Modal>

      <InvoicePrintModal
        invoiceId={printId}
        onClose={() => setPrintId(null)}
      />
    </AppLayout>
  );
}

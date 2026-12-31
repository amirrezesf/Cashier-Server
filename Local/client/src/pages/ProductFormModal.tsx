import { useEffect, useState } from 'react';
import { Button, Input, Modal, Switch } from 'glisse';
import { GlassSelect } from '../components/ui/GlassSelect.tsx';
import { CollapsibleDetails } from '../components/ui/CollapsibleDetails.tsx';
import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { Textarea } from '../components/ui/Textarea.tsx';
import { parseMoneyToRial, parseNumberInput, rialToDisplayAmount } from '../../../shared/normalize.ts';
import type { Category, Product } from '../../../shared/types.ts';

interface ProductFormModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  product: Product | null;
  prefillBarcode?: string;
  categories: Category[];
  onSaved: (product: Product) => void;
}

export function ProductFormModal({
  open,
  onOpenChange,
  product,
  prefillBarcode,
  categories,
  onSaved,
}: ProductFormModalProps) {
  const { settings, hasFeature } = useAuth();
  const serialsOn = hasFeature('serials');
  const unitLabel = settings.displayCurrency === 'toman' ? 'تومان' : 'ریال';

  const [saving, setSaving] = useState(false);

  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState<string>('');
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [color, setColor] = useState('');
  const [unit, setUnit] = useState('عدد');
  const [secondaryUnit, setSecondaryUnit] = useState('');
  const [secondaryUnitRatio, setSecondaryUnitRatio] = useState('');
  const [retailPrice, setRetailPrice] = useState('');
  const [colleaguePrice, setColleaguePrice] = useState('');
  const [installerPrice, setInstallerPrice] = useState('');
  const [minStock, setMinStock] = useState('0');
  const [maxStock, setMaxStock] = useState('0');
  const [warrantyMonths, setWarrantyMonths] = useState('0');
  const [tracksSerial, setTracksSerial] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [description, setDescription] = useState('');
  const [barcodes, setBarcodes] = useState<Array<{ barcode: string; label: string; isPrimary: boolean }>>([]);
  const [specs, setSpecs] = useState<Array<{ key: string; value: string }>>([]);

  useEffect(() => {
    if (!open) return;
    if (product) {
      setSku(product.sku);
      setName(product.name);
      setCategoryId(product.categoryId ? String(product.categoryId) : '');
      setBrand(product.brand);
      setModel(product.model);
      setColor(product.color);
      setUnit(product.unit);
      setSecondaryUnit(product.secondaryUnit);
      setSecondaryUnitRatio(product.secondaryUnitRatio ? String(product.secondaryUnitRatio) : '');
      setRetailPrice(String(rialToDisplayAmount(product.retailPriceRial, settings.displayCurrency)));
      setColleaguePrice(String(rialToDisplayAmount(product.colleaguePriceRial, settings.displayCurrency)));
      setInstallerPrice(String(rialToDisplayAmount(product.installerPriceRial, settings.displayCurrency)));
      setMinStock(String(product.minStock));
      setMaxStock(String(product.maxStock));
      setWarrantyMonths(String(product.warrantyMonths));
      setTracksSerial(product.tracksSerial);
      setIsActive(product.isActive);
      setDescription(product.description);
      setBarcodes(
        product.barcodes?.map((b) => ({
          barcode: b.barcode,
          label: b.label,
          isPrimary: b.isPrimary,
        })) || []
      );
      setSpecs(product.specs?.map((s) => ({ key: s.key, value: s.value })) || []);
    } else {
      setSku('');
      setName('');
      setCategoryId('');
      setBrand('');
      setModel('');
      setColor('');
      setUnit('عدد');
      setSecondaryUnit('');
      setSecondaryUnitRatio('');
      setRetailPrice('');
      setColleaguePrice('');
      setInstallerPrice('');
      setMinStock('0');
      setMaxStock('0');
      setWarrantyMonths('24');
      setTracksSerial(false);
      setIsActive(true);
      setDescription('');
      setBarcodes(
        prefillBarcode ? [{ barcode: prefillBarcode, label: 'بارکد اصلی', isPrimary: true }] : []
      );
      setSpecs([]);
    }
  }, [open, product, prefillBarcode, settings.displayCurrency]);

  const handleSave = async () => {
    if (!sku.trim() || !name.trim()) {
      toast.warning('نام کالا و کد کالا (SKU) الزامی هستند.');
      return;
    }

    const retailRial = retailPrice.trim()
      ? parseMoneyToRial(retailPrice, settings.displayCurrency)
      : 0;
    const colleagueRial = colleaguePrice.trim()
      ? parseMoneyToRial(colleaguePrice, settings.displayCurrency)
      : retailRial;
    const installerRial = installerPrice.trim()
      ? parseMoneyToRial(installerPrice, settings.displayCurrency)
      : retailRial;

    if (Number.isNaN(retailRial) || Number.isNaN(colleagueRial) || Number.isNaN(installerRial)) {
      toast.error('مبالغ وارد شده نامعتبر است.');
      return;
    }

    const payload = {
      sku: sku.trim(),
      name: name.trim(),
      categoryId: categoryId ? Number(categoryId) : null,
      brand: brand.trim(),
      model: model.trim(),
      color: color.trim(),
      unit: unit.trim() || 'عدد',
      secondaryUnit: secondaryUnit.trim(),
      secondaryUnitRatio: secondaryUnitRatio ? parseNumberInput(secondaryUnitRatio) || 0 : 0,
      retailPriceRial: retailRial,
      colleaguePriceRial: colleagueRial,
      installerPriceRial: installerRial,
      minStock: parseNumberInput(minStock) || 0,
      maxStock: parseNumberInput(maxStock) || 0,
      warrantyMonths: Math.max(0, Math.round(parseNumberInput(warrantyMonths) || 0)),
      tracksSerial,
      isActive,
      description: description.trim(),
      barcodes: barcodes.filter((b) => b.barcode.trim()),
      specs: specs.filter((s) => s.key.trim() && s.value.trim()),
    };

    setSaving(true);
    try {
      const saved = product
        ? await apiRequest<Product>(`/api/products/${product.id}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
          })
        : await apiRequest<Product>('/api/products', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
      toast.success(product ? 'مشخصات کالا با موفقیت ویرایش شد.' : 'کالای جدید با موفقیت ثبت شد.');
      onSaved(saved);
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ذخیره کالا ناموفق بود.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={product ? `ویرایش کالا: ${product.name}` : 'تعریف کالای جدید'}
      footer={
        <div className="flex items-center gap-2">
          <Button variant="glass" onClick={() => onOpenChange(false)}>
            انصراف
          </Button>
          <Button variant="filled" loading={saving} onClick={handleSave}>
            {product ? 'ذخیره تغییرات' : 'ثبت کالا'}
          </Button>
        </div>
      }
    >
      <div className="w-full max-w-2xl space-y-5">
        {/* Essential fields */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2 space-y-1">
            <div className="text-[13px] font-medium text-[var(--lg-muted)]">نام کالا *</div>
            <Input value={name} onValueChange={setName} placeholder="مثلاً هود مورب آکس مدل H900" />
          </div>

          <div className="space-y-1">
            <div className="text-[13px] font-medium text-[var(--lg-muted)]">کد کالا (SKU) *</div>
            <Input value={sku} onValueChange={setSku} dir="ltr" className="text-right" placeholder="HD-AX-900" />
          </div>

          <div className="space-y-1">
            <div className="text-[13px] font-medium text-[var(--lg-muted)]">قیمت فروش ({unitLabel})</div>
            <Input
              value={retailPrice}
              onValueChange={setRetailPrice}
              dir="ltr"
              className="text-right"
              placeholder="0"
            />
          </div>

          <div className="space-y-1">
            <div className="text-[13px] font-medium text-[var(--lg-muted)]">دسته‌بندی</div>
            <GlassSelect
              value={categoryId}
              onValueChange={setCategoryId}
              items={[
                { value: '', label: 'بدون دسته‌بندی' },
                ...categories.map((c) => ({ value: String(c.id), label: c.name })),
              ]}
            />
          </div>

          <div className="space-y-1">
            <div className="text-[13px] font-medium text-[var(--lg-muted)]">واحد</div>
            <Input value={unit} onValueChange={setUnit} placeholder="عدد / دستگاه" />
          </div>
        </div>

        {/* Progressive disclosure */}
        <CollapsibleDetails label="جزئیات بیشتر">
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">برند</div>
              <Input value={brand} onValueChange={setBrand} placeholder="آکس، بیمکث، کن، اخوان..." />
            </div>

            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">مدل</div>
              <Input value={model} onValueChange={setModel} placeholder="H900" />
            </div>

            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">رنگ / پوشش</div>
              <Input value={color} onValueChange={setColor} placeholder="مشکی مات، استیل..." />
            </div>

            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">مدت گارانتی (ماه)</div>
              <Input
                value={warrantyMonths}
                onValueChange={setWarrantyMonths}
                dir="ltr"
                className="text-right"
              />
            </div>

            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">
                قیمت همکار ({unitLabel})
              </div>
              <Input
                value={colleaguePrice}
                onValueChange={setColleaguePrice}
                dir="ltr"
                className="text-right"
                placeholder="0"
              />
            </div>

            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">
                قیمت نصاب ({unitLabel})
              </div>
              <Input
                value={installerPrice}
                onValueChange={setInstallerPrice}
                dir="ltr"
                className="text-right"
                placeholder="0"
              />
            </div>

            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">حداقل موجودی (برای هشدار)</div>
              <Input
                value={minStock}
                onValueChange={setMinStock}
                dir="ltr"
                className="text-right"
              />
            </div>

            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">حداکثر موجودی</div>
              <Input
                value={maxStock}
                onValueChange={setMaxStock}
                dir="ltr"
                className="text-right"
              />
            </div>

            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">واحد فرعی</div>
              <Input value={secondaryUnit} onValueChange={setSecondaryUnit} placeholder="کارتن" />
            </div>

            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--lg-muted)]">تعداد در واحد فرعی</div>
              <Input
                value={secondaryUnitRatio}
                onValueChange={setSecondaryUnitRatio}
                dir="ltr"
                className="text-right"
                placeholder="مثلاً 6"
              />
            </div>

            <div className="sm:col-span-2 grid grid-cols-1 gap-2 sm:grid-cols-2 pt-1">
              {serialsOn && (
                <label className="flex items-center justify-between rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] px-3 py-2 text-[13px]">
                  <span>پیگیری با شماره سریال</span>
                  <Switch checked={tracksSerial} onCheckedChange={setTracksSerial} />
                </label>
              )}
              <label className="flex items-center justify-between rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] px-3 py-2 text-[13px]">
                <span>کالا فعال است</span>
                <Switch checked={isActive} onCheckedChange={setIsActive} />
              </label>
            </div>

            <div className="sm:col-span-2">
              <Textarea
                label="توضیحات"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="یادداشت درباره نصب یا اقلام همراه..."
              />
            </div>
          </div>

          <div className="border-t border-[var(--app-border)] pt-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-medium text-[var(--lg-muted)]">بارکدها</span>
              <Button
                variant="glass"
                size="sm"
                icon={<Plus className="h-3.5 w-3.5" />}
                onClick={() =>
                  setBarcodes((prev) => [
                    ...prev,
                    { barcode: '', label: prev.length === 0 ? 'بارکد اصلی' : 'بارکد فرعی', isPrimary: prev.length === 0 },
                  ])
                }
              >
                افزودن بارکد
              </Button>
            </div>
            {barcodes.map((b, idx) => (
              <div key={idx} className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-2">
                <div className="flex-1 min-w-[150px]">
                  <Input
                    value={b.barcode}
                    onValueChange={(v) =>
                      setBarcodes((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, barcode: v } : item))
                      )
                    }
                    dir="ltr"
                    className="text-right"
                    placeholder="شماره بارکد"
                  />
                </div>
                <div className="w-32">
                  <Input
                    value={b.label}
                    onValueChange={(v) =>
                      setBarcodes((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, label: v } : item))
                      )
                    }
                    placeholder="برچسب"
                  />
                </div>
                <Button
                  variant={b.isPrimary ? 'filled' : 'glass'}
                  size="sm"
                  onClick={() =>
                    setBarcodes((prev) =>
                      prev.map((item, i) => ({ ...item, isPrimary: i === idx }))
                    )
                  }
                >
                  {b.isPrimary ? 'اصلی' : 'انتخاب اصلی'}
                </Button>
                <Button
                  variant="glass"
                  destructive
                  size="sm"
                  aria-label="حذف بارکد"
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                  onClick={() => setBarcodes((prev) => prev.filter((_, i) => i !== idx))}
                />
              </div>
            ))}
          </div>

          <div className="border-t border-[var(--app-border)] pt-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-medium text-[var(--lg-muted)]">مشخصات فنی</span>
              <Button
                variant="glass"
                size="sm"
                icon={<Plus className="h-3.5 w-3.5" />}
                onClick={() => setSpecs((prev) => [...prev, { key: '', value: '' }])}
              >
                افزودن ویژگی
              </Button>
            </div>
            {specs.map((s, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <div className="w-1/3">
                  <Input
                    value={s.key}
                    onValueChange={(v) =>
                      setSpecs((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, key: v } : item))
                      )
                    }
                    placeholder="نام ویژگی"
                  />
                </div>
                <div className="flex-1">
                  <Input
                    value={s.value}
                    onValueChange={(v) =>
                      setSpecs((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, value: v } : item))
                      )
                    }
                    placeholder="مقدار"
                  />
                </div>
                <Button
                  variant="glass"
                  destructive
                  size="sm"
                  aria-label="حذف ویژگی"
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                  onClick={() => setSpecs((prev) => prev.filter((_, i) => i !== idx))}
                />
              </div>
            ))}
          </div>

          <p className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3 text-[12px] text-[var(--lg-muted)]">
            قیمت خرید میانگین به‌صورت خودکار از رسیدهای ورود کالا محاسبه می‌شود.
          </p>
        </CollapsibleDetails>
      </div>
    </Modal>
  );
}

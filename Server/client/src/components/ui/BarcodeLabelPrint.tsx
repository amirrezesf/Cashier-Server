import { useEffect, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import { Button, Modal, Stepper, Switch } from 'glisse';
import { GlassSelect } from './GlassSelect.tsx';
import { Printer } from 'lucide-react';
import { formatMoney, toPersianDigits } from '../../../../shared/normalize.ts';
import type { Product } from '../../../../shared/types.ts';

type LabelSize = '40x25' | '50x30' | '58x40';

const LABEL_DIMENSIONS: Record<LabelSize, { label: string; widthMm: number; heightMm: number; barHeight: number }> = {
  '40x25': { label: '۴۰ × ۲۵ میلی‌متر (کوچک)', widthMm: 40, heightMm: 25, barHeight: 28 },
  '50x30': { label: '۵۰ × ۳۰ میلی‌متر (استاندارد)', widthMm: 50, heightMm: 30, barHeight: 36 },
  '58x40': { label: '۵۸ × ۴۰ میلی‌متر (بزرگ)', widthMm: 58, heightMm: 40, barHeight: 46 },
};

function BarcodeSvg({ value, height }: { value: string; height: number }) {
  const ref = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (!ref.current || !value) return;
    try {
      JsBarcode(ref.current, value, {
        format: 'CODE128',
        width: 1.6,
        height,
        displayValue: true,
        fontSize: 11,
        margin: 2,
        background: '#ffffff',
        lineColor: '#000000',
      });
    } catch {
      // ignore invalid barcode chars
    }
  }, [value, height]);

  return <svg ref={ref} className="max-w-full" />;
}

interface BarcodeLabelPrintProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  product: Product | null;
  displayCurrency: 'toman' | 'rial';
  defaultLabelSize: LabelSize;
  shopName: string;
}

export function BarcodeLabelPrintModal({
  open,
  onOpenChange,
  product,
  displayCurrency,
  defaultLabelSize,
  shopName,
}: BarcodeLabelPrintProps) {
  const [size, setSize] = useState<LabelSize>(defaultLabelSize);
  const [copies, setCopies] = useState(4);
  const [showPrice, setShowPrice] = useState(true);
  const [showShop, setShowShop] = useState(true);

  useEffect(() => {
    if (open) setSize(defaultLabelSize);
  }, [open, defaultLabelSize]);

  if (!product) return null;
  const barcodeValue = product.primaryBarcode || product.sku;
  const dim = LABEL_DIMENSIONS[size];

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="چاپ برچسب بارکد (CODE128)"
      footer={
        <div className="flex items-center gap-2">
          <Button variant="glass" onClick={() => onOpenChange(false)}>
            بستن
          </Button>
          <Button
            variant="filled"
            icon={<Printer className="h-4 w-4" />}
            onClick={() => window.print()}
          >
            چاپ برچسب‌ها
          </Button>
        </div>
      }
    >
      <div className="space-y-4 w-full max-w-2xl">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <div className="text-[13px] font-medium text-[var(--lg-muted)]">اندازه برچسب</div>
            <GlassSelect
              value={size}
              onValueChange={(v) => setSize(v as LabelSize)}
              items={Object.entries(LABEL_DIMENSIONS).map(([k, d]) => ({
                value: k,
                label: d.label,
              }))}
            />
          </div>

          <div className="space-y-1">
            <div className="text-[13px] font-medium text-[var(--lg-muted)]">تعداد چاپ</div>
            <div className="flex items-center gap-3">
              <Stepper value={copies} onValueChange={setCopies} min={1} max={60} step={1} />
              <span className="text-sm font-semibold">{toPersianDigits(copies)} عدد</span>
            </div>
          </div>

          <div className="flex flex-col justify-center gap-2">
            <label className="flex items-center justify-between text-[13px] text-[var(--lg-foreground)]">
              <span>نمایش قیمت</span>
              <Switch checked={showPrice} onCheckedChange={setShowPrice} />
            </label>
            <label className="flex items-center justify-between text-[13px] text-[var(--lg-foreground)]">
              <span>نمایش نام فروشگاه</span>
              <Switch checked={showShop} onCheckedChange={setShowShop} />
            </label>
          </div>
        </div>

        <div className="max-h-[380px] overflow-auto rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-4">
          <div
            id="barcode-print-area"
            className="flex flex-wrap justify-center gap-3"
          >
            {Array.from({ length: copies }).map((_, idx) => (
              <div
                key={idx}
                className="barcode-label-item flex flex-col items-center justify-between rounded-lg border border-neutral-300 bg-white p-1.5 text-center text-neutral-900"
                style={{
                  width: `${dim.widthMm}mm`,
                  minHeight: `${dim.heightMm}mm`,
                }}
              >
                {showShop && (
                  <div className="w-full truncate text-[8.5px] font-medium text-neutral-600">
                    {shopName}
                  </div>
                )}
                <div className="w-full truncate text-[9.5px] font-bold leading-tight">
                  {product.name}
                </div>
                <BarcodeSvg value={barcodeValue} height={dim.barHeight} />
                {showPrice && (
                  <div className="text-[9.5px] font-bold tabular-nums">
                    {formatMoney(product.retailPriceRial, displayCurrency)}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}

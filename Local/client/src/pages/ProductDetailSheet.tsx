import { useEffect, useRef, useState } from 'react';
import { Button, Sheet, Spinner } from 'glisse';
import { Barcode, Edit, ImagePlus, Printer, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { ImageWithFallback } from '../components/ui/ImageWithFallback.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { formatMoney, formatNumber } from '../../../shared/normalize.ts';
import { WAREHOUSE_TYPE_LABELS, type Product, type WarehouseStockSummary } from '../../../shared/types.ts';

interface ProductDetailSheetProps {
  productId: number | null;
  onClose: () => void;
  onEdit: (product: Product) => void;
  onPrintLabels: (product: Product) => void;
  onChanged: () => void;
}

export function ProductDetailSheet({
  productId,
  onClose,
  onEdit,
  onPrintLabels,
  onChanged,
}: ProductDetailSheetProps) {
  const { settings, canSeeCost, user, hasFeature } = useAuth();
  const barcodeLabelsOn = hasFeature('barcodeLabels');
  const serialsOn = hasFeature('serials');
  const [loading, setLoading] = useState(false);
  const [product, setProduct] = useState<Product | null>(null);
  const [stockByWh, setStockByWh] = useState<WarehouseStockSummary[]>([]);
  const [generatingBarcode, setGeneratingBarcode] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const canManage = user && ['admin', 'warehouse', 'accountant'].includes(user.role);

  const load = async (id: number) => {
    setLoading(true);
    try {
      const res = await apiRequest<{
        product: Product;
        stockByWarehouse: WarehouseStockSummary[];
      }>(`/api/products/${id}`);
      setProduct(res.product);
      setStockByWh(res.stockByWarehouse);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت جزئیات کالا ناموفق بود.');
      onClose();
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (productId) {
      void load(productId);
    } else {
      setProduct(null);
      setStockByWh([]);
    }
  }, [productId]);

  const handleGenerateBarcode = async () => {
    if (!product) return;
    setGeneratingBarcode(true);
    try {
      await apiRequest(`/api/products/${product.id}/generate-barcode`, { method: 'POST' });
      toast.success('بارکد داخلی CODE128 تولید و ثبت شد.');
      await load(product.id);
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'تولید بارکد انجام نشد.');
    } finally {
      setGeneratingBarcode(false);
    }
  };

  const handleUploadImage = async (file: File) => {
    if (!product) return;
    setUploadingImage(true);
    try {
      const fd = new FormData();
      fd.append('image', file);
      fd.append('isPrimary', String(!product.primaryImageUrl));
      await apiRequest(`/api/products/${product.id}/images`, {
        method: 'POST',
        body: fd,
      });
      toast.success('تصویر کالا با موفقیت بارگذاری شد.');
      await load(product.id);
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'بارگذاری تصویر انجام نشد.');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleDeleteImage = async (imageId: number) => {
    if (!product) return;
    try {
      await apiRequest(`/api/products/${product.id}/images/${imageId}`, { method: 'DELETE' });
      toast.success('تصویر حذف شد.');
      await load(product.id);
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'حذف تصویر ناموفق بود.');
    }
  };

  return (
    <Sheet
      open={Boolean(productId)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={product?.name || 'جزئیات کالا'}
      closeButton
      handle
      snapPoints={[0.82, 0.94]}
    >
      <div className="p-4 sm:p-5 space-y-5 max-w-2xl mx-auto">
        {loading || !product ? (
          <div className="flex items-center justify-center py-12 gap-2 text-sm text-[var(--lg-muted)]">
            <Spinner />
            <span>در حال بارگذاری...</span>
          </div>
        ) : (
          <>
            {/* Top summary & actions */}
            <div className="flex flex-wrap items-start gap-4">
              <ImageWithFallback
                src={product.primaryImageUrl}
                alt={product.name}
                className="h-24 w-24 shrink-0"
                iconClassName="h-8 w-8"
              />
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-[var(--lg-muted)]" dir="ltr">
                    {product.sku}
                  </span>
                  <Badge tone={product.isActive ? 'success' : 'neutral'}>
                    {product.isActive ? 'فعال' : 'غیرفعال'}
                  </Badge>
                  {serialsOn && product.tracksSerial && <Badge tone="accent">سریال‌دار</Badge>}
                </div>
                <div className="text-sm text-[var(--lg-muted)]">
                  {[product.categoryName, product.brand, product.model, product.color]
                    .filter(Boolean)
                    .join(' · ') || 'بدون دسته‌بندی'}
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  {canManage && (
                    <Button
                      variant="filled"
                      size="sm"
                      icon={<Edit className="h-3.5 w-3.5" />}
                      onClick={() => onEdit(product)}
                    >
                      ویرایش
                    </Button>
                  )}
                  {barcodeLabelsOn && (
                    <Button
                      variant="glass"
                      size="sm"
                      icon={<Printer className="h-3.5 w-3.5" />}
                      onClick={() => onPrintLabels(product)}
                    >
                      چاپ برچسب
                    </Button>
                  )}
                  {canManage && (
                    <Button
                      variant="glass"
                      size="sm"
                      loading={generatingBarcode}
                      icon={<Barcode className="h-3.5 w-3.5" />}
                      onClick={handleGenerateBarcode}
                    >
                      تولید بارکد
                    </Button>
                  )}
                  {canManage && (
                    <>
                      <input
                        ref={fileRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleUploadImage(f);
                          e.target.value = '';
                        }}
                      />
                      <Button
                        variant="glass"
                        size="sm"
                        loading={uploadingImage}
                        icon={<ImagePlus className="h-3.5 w-3.5" />}
                        onClick={() => fileRef.current?.click()}
                      >
                        افزودن تصویر
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Price Levels (cost hidden from cashier & warehouse) */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3">
                <div className="text-[12px] text-[var(--lg-muted)]">مصرف‌کننده</div>
                <div className="mt-1 text-sm font-bold tabular-nums">
                  {formatMoney(product.retailPriceRial, settings.displayCurrency)}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3">
                <div className="text-[12px] text-[var(--lg-muted)]">همکار</div>
                <div className="mt-1 text-sm font-bold tabular-nums">
                  {formatMoney(product.colleaguePriceRial, settings.displayCurrency)}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3">
                <div className="text-[12px] text-[var(--lg-muted)]">نصاب</div>
                <div className="mt-1 text-sm font-bold tabular-nums">
                  {formatMoney(product.installerPriceRial, settings.displayCurrency)}
                </div>
              </div>
              {canSeeCost && (
                <>
                  <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3">
                    <div className="text-[12px] text-[var(--lg-muted)]">آخرین قیمت خرید</div>
                    <div className="mt-1 text-sm font-bold tabular-nums">
                      {formatMoney(product.lastCostRial ?? 0, settings.displayCurrency)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3">
                    <div className="text-[12px] text-[var(--lg-muted)]">میانگین موزون خرید</div>
                    <div className="mt-1 text-sm font-bold tabular-nums">
                      {formatMoney(product.avgCostRial ?? 0, settings.displayCurrency)}
                    </div>
                  </div>
                </>
              )}
              <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3">
                <div className="text-[12px] text-[var(--lg-muted)]">موجودی کل</div>
                <div className="mt-1 text-sm font-bold tabular-nums">
                  {formatNumber(product.totalStock)} {product.unit}
                </div>
              </div>
            </div>

            {/* Stock per warehouse */}
            <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
              <div className="mb-2.5 text-xs font-semibold text-[var(--lg-foreground)]">
                موجودی به تفکیک انبار
              </div>
              <div className="divide-y divide-[var(--lg-separator)]">
                {stockByWh.map((w) => (
                  <div key={w.warehouseId} className="flex items-center justify-between py-2 text-xs">
                    <div>
                      <span className="font-medium text-[var(--lg-foreground)]">{w.warehouseName}</span>
                      <span className="mr-2 text-[var(--lg-muted)]">
                        {WAREHOUSE_TYPE_LABELS[w.warehouseType]}
                      </span>
                    </div>
                    <span className="font-semibold tabular-nums">
                      {formatNumber(w.quantity)} {product.unit}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Barcodes */}
            <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
              <div className="mb-2 text-xs font-semibold text-[var(--lg-foreground)]">بارکدهای ثبت‌شده</div>
              {product.barcodes && product.barcodes.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {product.barcodes.map((b) => (
                    <div
                      key={b.id}
                      className="flex items-center gap-2 rounded-lg border border-[var(--app-border)] bg-[var(--app-surface-subtle)] px-2.5 py-1.5 text-xs"
                    >
                      <span className="font-semibold tabular-nums" dir="ltr">
                        {b.barcode}
                      </span>
                      <span className="text-[var(--lg-muted)]">
                        {b.label || (b.isPrimary ? 'اصلی' : 'فرعی')}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-[var(--lg-muted)]">
                  بارکدی برای این کالا ثبت نشده است.
                </div>
              )}
            </div>

            {/* Technical specs */}
            {product.specs && product.specs.length > 0 && (
              <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
                <div className="mb-2 text-xs font-semibold text-[var(--lg-foreground)]">مشخصات فنی</div>
                <div className="divide-y divide-[var(--lg-separator)]">
                  {product.specs.map((s, idx) => (
                    <div key={idx} className="flex items-center justify-between py-1.5 text-xs">
                      <span className="text-[var(--lg-muted)]">{s.key}</span>
                      <span className="font-medium text-[var(--lg-foreground)]">{s.value}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Gallery */}
            {product.images && product.images.length > 0 && (
              <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
                <div className="mb-2 text-xs font-semibold text-[var(--lg-foreground)]">تصاویر کالا</div>
                <div className="flex flex-wrap gap-3">
                  {product.images.map((img) => (
                    <div key={img.id} className="relative group">
                      <ImageWithFallback src={img.url} alt={product.name} className="h-20 w-20" />
                      {canManage && (
                        <div className="absolute -top-2 -left-2">
                          <Button
                            variant="filled"
                            destructive
                            size="sm"
                            aria-label="حذف تصویر"
                            icon={<Trash2 className="h-3 w-3" />}
                            onClick={() => handleDeleteImage(img.id)}
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}

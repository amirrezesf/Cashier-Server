import { useEffect, useState } from 'react';
import { Button, Combobox, Input, Modal } from 'glisse';
import { Link2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { apiRequest, buildQueryString } from '../../lib/api.ts';
import type { PaginatedResult, Product } from '../../../../shared/types.ts';

interface UnknownBarcodeModalProps {
  barcode: string | null;
  onClose: () => void;
  onCreateNew: (barcode: string) => void;
  onAttached: (product: Product) => void;
}

export function UnknownBarcodeModal({
  barcode,
  onClose,
  onCreateNew,
  onAttached,
}: UnknownBarcodeModalProps) {
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<Product[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [label, setLabel] = useState('بارکد فرعی');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!barcode) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const res = await apiRequest<PaginatedResult<Product>>(
          `/api/products${buildQueryString({ search, pageSize: 15 })}`
        );
        if (active) setItems(res.items);
      } catch {
        // ignore transient search error
      }
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [barcode, search]);

  const handleAttach = async () => {
    if (!barcode || !selectedId) {
      toast.warning('ابتدا یک کالا را از لیست انتخاب کنید.');
      return;
    }
    setSaving(true);
    try {
      await apiRequest(`/api/products/${selectedId}/barcodes`, {
        method: 'POST',
        body: JSON.stringify({ barcode, label, isPrimary: false }),
      });
      const chosen = items.find((i) => String(i.id) === selectedId);
      if (chosen) {
        onAttached(chosen);
      } else {
        onClose();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'اتصال بارکد انجام نشد.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={Boolean(barcode)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="بارکد ناشناخته"
      footer={
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="glass" onClick={onClose}>
            انصراف
          </Button>
          <Button
            variant="glass"
            icon={<Link2 className="h-4 w-4" />}
            loading={saving}
            disabled={!selectedId}
            onClick={handleAttach}
          >
            اتصال به کالای انتخاب‌شده
          </Button>
          <Button
            variant="filled"
            icon={<Plus className="h-4 w-4" />}
            onClick={() => barcode && onCreateNew(barcode)}
          >
            تعریف کالای جدید
          </Button>
        </div>
      }
    >
      <div className="space-y-4 w-full max-w-md">
        <p className="text-sm text-[var(--lg-foreground)]">
          بارکد <span className="font-semibold tabular-nums" dir="ltr">{barcode}</span> در
          فروشگاه ثبت نشده است. می‌توانید یک کالای جدید با این بارکد بسازید یا آن را به یکی از کالاهای موجود متصل کنید.
        </p>

        <div className="space-y-3 border-t border-[var(--lg-separator)] pt-3">
          <div className="text-xs font-medium text-[var(--lg-muted)]">اتصال به کالای موجود</div>
          <Combobox
            items={items.map((p) => ({
              value: String(p.id),
              label: `${p.name} (${p.sku})`,
            }))}
            value={selectedId}
            onValueChange={setSelectedId}
            onInputValueChange={setSearch}
            placeholder="جستجوی نام یا کد کالا..."
            empty="کالایی با این عبارت یافت نشد."
          />
          <Input
            value={label}
            onValueChange={setLabel}
            placeholder="برچسب بارکد (مثلاً کارتن، سری جدید)"
          />
        </div>
      </div>
    </Modal>
  );
}

import { useEffect, useState } from 'react';
import { Button, Modal } from 'glisse';
import { CheckCircle2, Hash } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '../ui/Badge.tsx';
import { Textarea } from '../ui/Textarea.tsx';
import { apiRequest } from '../../lib/api.ts';
import { formatNumber } from '../../../../shared/normalize.ts';
import type { MissingSerialProduct } from '../../../../shared/features.ts';

interface MissingSerialsModalProps {
  open: boolean;
  onClose: () => void;
  items: MissingSerialProduct[];
  onSaved?: () => void;
}

export function MissingSerialsModal({
  open,
  onClose,
  items,
  onSaved,
}: MissingSerialsModalProps) {
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [savedKeys, setSavedKeys] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (open) {
      setInputs({});
      setSavedKeys(new Set());
    }
  }, [open, items]);

  const rowKey = (item: MissingSerialProduct) => `${item.productId}-${item.warehouseId ?? 0}`;

  const handleSaveItem = async (item: MissingSerialProduct) => {
    const key = rowKey(item);
    const raw = inputs[key] || '';
    const serialNumbers = raw
      .split(/[\n,;،]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (serialNumbers.length === 0) {
      toast.warning('حداقل یک شماره سریال وارد کنید.');
      return;
    }

    setSavingKey(key);
    try {
      await apiRequest('/api/serials/bulk', {
        method: 'POST',
        body: JSON.stringify({
          productId: item.productId,
          warehouseId: item.warehouseId,
          serialNumbers,
          enableTracking: true,
        }),
      });
      toast.success(`${formatNumber(serialNumbers.length)} شماره سریال برای «${item.name}» ثبت شد.`);
      setSavedKeys((prev) => new Set(prev).add(key));
      setInputs((prev) => ({ ...prev, [key]: '' }));
      onSaved?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ثبت شماره سریال‌ها ناموفق بود.');
    } finally {
      setSavingKey(null);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title="ثبت شماره سریال کالاهای موجود در انبار"
      closeButton
      footer={
        <Button variant="filled" onClick={onClose}>
          انجام شد / بعداً تکمیل می‌کنم
        </Button>
      }
    >
      <div className="w-full max-w-2xl space-y-4">
        <p className="text-[13px] leading-6 text-[var(--lg-muted)]">
          ردیابی سریال فعال شد. می‌توانید شماره سریال دستگاه‌های موجود را همین‌جا وارد کنید یا بعداً از بخش سریال‌ها تکمیل نمایید.
        </p>
        {items.length === 0 ? (
          <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-6 text-center text-[14px] text-[var(--lg-muted)]">
            همه کالاهای موجود شماره سریال دارند.
          </div>
        ) : (
          <div className="space-y-3 max-h-[60dvh] overflow-y-auto pl-1">
            {items.map((item) => {
              const key = rowKey(item);
              const done = savedKeys.has(key);
              return (
                <div
                  key={key}
                  className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--lg-foreground)]">
                        <Hash className="h-4 w-4 text-[var(--lg-muted)] shrink-0" />
                        <span className="truncate">{item.name}</span>
                      </div>
                      <div className="mt-1 text-[13px] text-[var(--lg-muted)]">
                        کد: {item.sku}
                        {item.warehouseName ? ` · انبار: ${item.warehouseName}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {done ? (
                        <Badge tone="success">
                          <span className="inline-flex items-center gap-1">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            ثبت شد
                          </span>
                        </Badge>
                      ) : (
                        <Badge tone="warning">
                          نیاز به {formatNumber(item.missingQty)} سریال (موجودی {formatNumber(item.stockQty)})
                        </Badge>
                      )}
                    </div>
                  </div>

                  {!done && (
                    <div className="space-y-2">
                      <Textarea
                        rows={2}
                        dir="ltr"
                        className="text-right"
                        placeholder={`هر شماره سریال را در یک خط یا با ویرگول وارد کنید (تعداد مورد نیاز: ${item.missingQty})`}
                        value={inputs[key] || ''}
                        onChange={(e) => setInputs((prev) => ({ ...prev, [key]: e.target.value }))}
                      />
                      <div className="flex justify-end">
                        <Button
                          variant="glass"
                          size="sm"
                          loading={savingKey === key}
                          onClick={() => void handleSaveItem(item)}
                        >
                          ثبت سریال‌های این کالا
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Modal, SegmentedControl, Spinner } from 'glisse';
import { Printer } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { formatMoney, formatNumber, toPersianDigits } from '../../../shared/normalize.ts';
import { formatJalali } from '../../../shared/jalali.ts';
import {
  INVOICE_TYPE_LABELS,
  SETTLEMENT_METHOD_LABELS,
  type Invoice,
} from '../../../shared/types.ts';

export type PrintTemplate = 'a4' | 'a5' | 'thermal80' | 'delivery' | 'warranty';
type PaperSize = 'a4' | 'a5' | 'thermal80';

const PAGE_STYLE_ELEMENT_ID = 'invoice-page-print-style';

const PAPER_SIZE_LABELS: Record<PaperSize, string> = {
  a4: 'A4 (۲۱۰ × ۲۹۷)',
  a5: 'A5 (۱۴۸ × ۲۱۰)',
  thermal80: 'حرارتی ۸۰ میلی‌متر',
};

function getPageCss(paperSize: PaperSize): string {
  if (paperSize === 'thermal80') {
    return '@page { size: 80mm auto; margin: 2mm; }';
  }
  if (paperSize === 'a5') {
    return '@page { size: A5 portrait; margin: 6mm; }';
  }
  return '@page { size: A4 portrait; margin: 8mm; }';
}

function triggerInvoicePrint(): void {
  const cleanup = () => {
    if (document.body.dataset.printMode === 'invoice') {
      delete document.body.dataset.printMode;
    }
    window.removeEventListener('afterprint', cleanup);
  };
  document.body.dataset.printMode = 'invoice';
  window.addEventListener('afterprint', cleanup);
  window.setTimeout(() => {
    window.print();
  }, 80);
}

interface InvoicePrintModalProps {
  invoiceId: number | null;
  initialTemplate?: PrintTemplate;
  onClose: () => void;
}

export function InvoicePrintModal({
  invoiceId,
  initialTemplate,
  onClose,
}: InvoicePrintModalProps) {
  const { settings } = useAuth();
  const currency = settings.displayCurrency;
  const defaultPaper: PaperSize = settings.defaultInvoicePaperSize || 'a4';
  const resolvedInitial: PrintTemplate = initialTemplate ?? defaultPaper;

  const [template, setTemplate] = useState<PrintTemplate>(resolvedInitial);
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setTemplate(initialTemplate ?? (settings.defaultInvoicePaperSize || 'a4'));
  }, [initialTemplate, settings.defaultInvoicePaperSize, invoiceId]);

  useEffect(() => {
    if (!invoiceId) {
      setInvoice(null);
      return;
    }
    setLoading(true);
    apiRequest<Invoice>(`/api/invoices/${invoiceId}`)
      .then((res) => setInvoice(res))
      .catch(() => setInvoice(null))
      .finally(() => setLoading(false));
  }, [invoiceId]);

  const effectivePaperSize: PaperSize =
    template === 'thermal80'
      ? 'thermal80'
      : template === 'a5'
        ? 'a5'
        : template === 'a4'
          ? 'a4'
          : defaultPaper === 'a5'
            ? 'a5'
            : 'a4';

  // Keep a dynamic @page rule synchronized with the selected template while the modal is open
  // so Chrome's print popup automatically presets A4 / A5 / 80mm paper size.
  useEffect(() => {
    if (!invoiceId) {
      document.getElementById(PAGE_STYLE_ELEMENT_ID)?.remove();
      if (document.body.dataset.printMode === 'invoice') {
        delete document.body.dataset.printMode;
      }
      return;
    }
    let styleEl = document.getElementById(PAGE_STYLE_ELEMENT_ID) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = PAGE_STYLE_ELEMENT_ID;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = getPageCss(effectivePaperSize);

    return () => {
      document.getElementById(PAGE_STYLE_ELEMENT_ID)?.remove();
      if (document.body.dataset.printMode === 'invoice') {
        delete document.body.dataset.printMode;
      }
    };
  }, [invoiceId, effectivePaperSize]);

  const widthClass =
    template === 'thermal80'
      ? 'max-w-[302px] text-[11px]'
      : effectivePaperSize === 'a5'
        ? 'max-w-[559px] text-[11.5px]'
        : 'max-w-[794px] text-xs';

  const serialItems = (invoice?.items || []).filter((it) => it.serialNumbers.length > 0 || it.warrantyMonths > 0);

  const invoiceSheet = invoice ? (
    <div
      data-print-template={template}
      dir="rtl"
      className={`invoice-print-surface mx-auto bg-white text-black ${
        effectivePaperSize === 'a5' ? 'p-4' : template === 'thermal80' ? 'p-3' : 'p-5'
      } shadow-sm ${widthClass}`}
    >
      {/* Shop Header */}
      <div className={`invoice-print-avoid-break border-b border-black/20 pb-3 mb-3 ${template === 'thermal80' ? 'text-center' : 'flex items-start justify-between gap-4'}`}>
        <div className={template === 'thermal80' ? 'space-y-1' : 'flex items-start gap-3'}>
                  {settings.shopLogoUrl && (
                    <img
                      src={settings.shopLogoUrl}
                      alt={settings.shopName}
                      className={template === 'thermal80' ? 'mx-auto h-12 w-12 object-contain' : 'h-14 w-14 object-contain'}
                    />
                  )}
                  <div>
                    <div className="text-base font-bold">{settings.shopName}</div>
                    {settings.invoiceHeader && (
                      <div className="text-[11px] text-neutral-700 mt-0.5">{settings.invoiceHeader}</div>
                    )}
                    {settings.address && <div className="text-[10px] text-neutral-600 mt-0.5">{settings.address}</div>}
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-neutral-600 mt-0.5 tabular-nums">
                      {settings.phone && <span>تلفن: {toPersianDigits(settings.phone)}</span>}
                      {settings.economicCode && <span>کد اقتصادی: {toPersianDigits(settings.economicCode)}</span>}
                      {settings.nationalId && <span>شناسه ملی: {toPersianDigits(settings.nationalId)}</span>}
                      {settings.postalCode && <span>کد پستی: {toPersianDigits(settings.postalCode)}</span>}
                    </div>
                  </div>
                </div>

                <div className={`${template === 'thermal80' ? 'mt-2 border-t border-dashed border-black/30 pt-2' : 'text-left shrink-0'} space-y-0.5 text-[11px]`}>
                  <div className="font-bold text-sm">
                    {template === 'delivery'
                      ? 'حواله تحویل کالا'
                      : template === 'warranty'
                        ? 'برگه ضمانت و گارانتی'
                        : invoice.isReversal
                          ? `سند معکوس ${INVOICE_TYPE_LABELS[invoice.type]}`
                          : INVOICE_TYPE_LABELS[invoice.type]}
                  </div>
                  <div className="">شماره: {invoice.invoiceNumber}</div>
                  <div className="tabular-nums">تاریخ: {formatJalali(invoice.invoiceDate)}</div>
                  {invoice.referenceInvoiceNumber && (
                    <div className="text-[10px]">مرجع: {invoice.referenceInvoiceNumber}</div>
                  )}
                </div>
              </div>

              {/* Customer / Party block */}
              <div className={`invoice-print-avoid-break mb-3 rounded border border-black/15 bg-neutral-50 p-2.5 text-[11px] grid gap-1.5 ${template === 'thermal80' ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
                <div>
                  <strong>طرف حساب:</strong> {invoice.partyName || 'مشتری حضوری (نقدی)'}
                  {invoice.partyCompany ? ` (${invoice.partyCompany})` : ''}
                </div>
                {(invoice.partyMobile || invoice.partyPhone || invoice.delivery?.phone) && (
                  <div className="tabular-nums">
                    <strong>تلفن:</strong>{' '}
                    {toPersianDigits(invoice.delivery?.phone || invoice.partyMobile || invoice.partyPhone || '')}
                  </div>
                )}
                {(invoice.delivery?.address || invoice.partyAddress) && (
                  <div className="sm:col-span-2">
                    <strong>نشانی:</strong> {invoice.delivery?.address || invoice.partyAddress}
                  </div>
                )}
                {template !== 'thermal80' && invoice.partyNationalId && (
                  <div className="tabular-nums">
                    <strong>کد/شناسه ملی:</strong> {toPersianDigits(invoice.partyNationalId)}
                  </div>
                )}
                {template !== 'thermal80' && invoice.partyEconomicCode && (
                  <div className="tabular-nums">
                    <strong>کد اقتصادی:</strong> {toPersianDigits(invoice.partyEconomicCode)}
                  </div>
                )}
                {invoice.installerName && (
                  <div>
                    <strong>نصاب / معرف:</strong> {invoice.installerName}
                  </div>
                )}
                {invoice.delivery?.scheduledDate && template === 'delivery' && (
                  <div className="tabular-nums">
                    <strong>تاریخ تحویل:</strong> {formatJalali(invoice.delivery.scheduledDate)}
                  </div>
                )}
              </div>

              {/* WARRANTY SLIP MODE */}
              {template === 'warranty' ? (
                <div className="space-y-3">
                  <table className="w-full border-collapse border border-black/25 text-[11px]">
                    <thead className="bg-neutral-100">
                      <tr>
                        <th className="border border-black/25 p-1.5 text-center w-8">#</th>
                        <th className="border border-black/25 p-1.5 text-right">نام کالا و مدل</th>
                        <th className="border border-black/25 p-1.5 text-center">مدت گارانتی</th>
                        <th className="border border-black/25 p-1.5 text-right">شماره سریال‌ها</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(serialItems.length > 0 ? serialItems : invoice.items || []).map((it, idx) => (
                        <tr key={it.id}>
                          <td className="border border-black/25 p-1.5 text-center tabular-nums">
                            {toPersianDigits(idx + 1)}
                          </td>
                          <td className="border border-black/25 p-1.5">
                            <div className="font-semibold">{it.productName}</div>
                            <div className="text-[10px] text-neutral-600">{it.productSku}</div>
                          </td>
                          <td className="border border-black/25 p-1.5 text-center tabular-nums">
                            {it.warrantyMonths > 0 ? `${toPersianDigits(it.warrantyMonths)} ماه` : '—'}
                          </td>
                          <td className="border border-black/25 p-1.5 text-[10px]" dir="ltr">
                            {it.serialNumbers.length > 0 ? it.serialNumbers.join(' , ') : 'ثبت نشده'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="rounded border border-black/20 p-2.5 text-[11px] leading-6">
                    <strong>شرایط گارانتی:</strong>
                    <p className="mt-1">{settings.warrantyTerms}</p>
                  </div>
                </div>
              ) : template === 'delivery' ? (
                /* DELIVERY NOTE MODE (no prices!) */
                <div className="space-y-3">
                  <table className="w-full border-collapse border border-black/25 text-[11px]">
                    <thead className="bg-neutral-100">
                      <tr>
                        <th className="border border-black/25 p-1.5 text-center w-8">#</th>
                        <th className="border border-black/25 p-1.5 text-right">شرح کالا</th>
                        <th className="border border-black/25 p-1.5 text-center">تعداد</th>
                        <th className="border border-black/25 p-1.5 text-center">واحد</th>
                        <th className="border border-black/25 p-1.5 text-right">شماره سریال</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(invoice.items || []).map((it, idx) => (
                        <tr key={it.id}>
                          <td className="border border-black/25 p-1.5 text-center tabular-nums">
                            {toPersianDigits(idx + 1)}
                          </td>
                          <td className="border border-black/25 p-1.5 font-medium">{it.productName}</td>
                          <td className="border border-black/25 p-1.5 text-center tabular-nums font-semibold">
                            {formatNumber(it.quantity)}
                          </td>
                          <td className="border border-black/25 p-1.5 text-center">{it.unit}</td>
                          <td className="border border-black/25 p-1.5 text-[10px]" dir="ltr">
                            {it.serialNumbers.join(', ') || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {invoice.delivery?.needsInstallation && (
                    <div className="rounded border border-black/20 p-2 text-[11px] font-medium">
                      نیاز به نصب توسط نصاب مجاز: {invoice.delivery.technicianName || 'هماهنگ شود'}
                    </div>
                  )}
                </div>
              ) : (
                /* INVOICE & THERMAL 80MM MODE */
                <div className="space-y-3">
                  <table className={`w-full border-collapse ${template === 'thermal80' ? 'text-[10px]' : 'border border-black/25 text-[11px]'}`}>
                    <thead className={template === 'thermal80' ? 'border-b border-dashed border-black/40' : 'bg-neutral-100'}>
                      <tr>
                        {template !== 'thermal80' && <th className="border border-black/25 p-1.5 text-center w-8">#</th>}
                        <th className={template === 'thermal80' ? 'py-1 text-right' : 'border border-black/25 p-1.5 text-right'}>
                          شرح کالا
                        </th>
                        <th className={template === 'thermal80' ? 'py-1 text-center w-10' : 'border border-black/25 p-1.5 text-center w-16'}>
                          تعداد
                        </th>
                        <th className={template === 'thermal80' ? 'py-1 text-left' : 'border border-black/25 p-1.5 text-left'}>
                          فی
                        </th>
                        {template !== 'thermal80' && (
                          <th className="border border-black/25 p-1.5 text-left">تخفیف</th>
                        )}
                        <th className={template === 'thermal80' ? 'py-1 text-left' : 'border border-black/25 p-1.5 text-left'}>
                          جمع
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {(invoice.items || []).map((it, idx) => (
                        <tr key={it.id} className={template === 'thermal80' ? 'border-b border-dashed border-black/15' : ''}>
                          {template !== 'thermal80' && (
                            <td className="border border-black/25 p-1.5 text-center tabular-nums">
                              {toPersianDigits(idx + 1)}
                            </td>
                          )}
                          <td className={template === 'thermal80' ? 'py-1.5' : 'border border-black/25 p-1.5'}>
                            <div className="font-medium">{it.productName}</div>
                            {it.serialNumbers.length > 0 && (
                              <div className="text-[9px] text-neutral-600" dir="ltr">
                                SN: {it.serialNumbers.join(', ')}
                              </div>
                            )}
                          </td>
                          <td className={template === 'thermal80' ? 'py-1.5 text-center tabular-nums' : 'border border-black/25 p-1.5 text-center tabular-nums'}>
                            {formatNumber(it.quantity)}
                          </td>
                          <td className={template === 'thermal80' ? 'py-1.5 text-left tabular-nums' : 'border border-black/25 p-1.5 text-left tabular-nums'}>
                            {formatMoney(it.unitPriceRial, currency, { withUnit: false })}
                          </td>
                          {template !== 'thermal80' && (
                            <td className="border border-black/25 p-1.5 text-left tabular-nums">
                              {it.discountRial > 0 ? formatMoney(it.discountRial, currency, { withUnit: false }) : '۰'}
                            </td>
                          )}
                          <td className={template === 'thermal80' ? 'py-1.5 text-left tabular-nums font-semibold' : 'border border-black/25 p-1.5 text-left tabular-nums font-semibold'}>
                            {formatMoney(it.lineTotalRial, currency, { withUnit: false })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  {/* Totals Summary */}
                  <div className={`invoice-print-avoid-break space-y-1 text-[11px] ${template === 'thermal80' ? '' : 'mr-auto max-w-xs border border-black/20 rounded p-2.5 bg-neutral-50'}`}>
                    <div className="flex justify-between tabular-nums">
                      <span>جمع اقلام:</span>
                      <span>{formatMoney(invoice.subtotalRial, currency)}</span>
                    </div>
                    {invoice.discountRial > 0 && (
                      <div className="flex justify-between tabular-nums">
                        <span>تخفیف کل:</span>
                        <span>- {formatMoney(invoice.discountRial, currency)}</span>
                      </div>
                    )}
                    {invoice.taxRial > 0 && (
                      <div className="flex justify-between tabular-nums">
                        <span>مالیات ارزش افزوده ({toPersianDigits(invoice.taxRate)}٪):</span>
                        <span>{formatMoney(invoice.taxRial, currency)}</span>
                      </div>
                    )}
                    {invoice.deliveryFeeRial > 0 && (
                      <div className="flex justify-between tabular-nums">
                        <span>هزینه ارسال:</span>
                        <span>{formatMoney(invoice.deliveryFeeRial, currency)}</span>
                      </div>
                    )}
                    {invoice.installationFeeRial > 0 && (
                      <div className="flex justify-between tabular-nums">
                        <span>هزینه نصب:</span>
                        <span>{formatMoney(invoice.installationFeeRial, currency)}</span>
                      </div>
                    )}
                    {(invoice.freightCostRial || 0) > 0 && (
                      <div className="flex justify-between tabular-nums">
                        <span>کرایه حمل خرید:</span>
                        <span>{formatMoney(invoice.freightCostRial || 0, currency)}</span>
                      </div>
                    )}
                    {(invoice.otherCostRial || 0) > 0 && (
                      <div className="flex justify-between tabular-nums">
                        <span>سایر هزینه‌های خرید:</span>
                        <span>{formatMoney(invoice.otherCostRial || 0, currency)}</span>
                      </div>
                    )}
                    <div className="flex justify-between border-t border-black/25 pt-1.5 font-bold text-sm tabular-nums">
                      <span>جمع قابل پرداخت:</span>
                      <span>{formatMoney(invoice.totalRial, currency)}</span>
                    </div>
                  </div>

                  {/* Settlements */}
                  {invoice.settlements && invoice.settlements.length > 0 && (
                    <div className="invoice-print-avoid-break text-[10px] border-t border-dashed border-black/25 pt-2 space-y-0.5">
                      <div className="font-semibold">نحوه تسویه:</div>
                      {invoice.settlements.map((s, idx) => (
                        <div key={idx} className="flex justify-between tabular-nums">
                          <span>
                            {SETTLEMENT_METHOD_LABELS[s.method]}
                            {s.checkNumber ? ` (چک ${s.checkNumber})` : ''}
                          </span>
                          <span>{formatMoney(s.amountRial, currency)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Footer & signatures */}
              <div className="invoice-print-avoid-break mt-5 border-t border-black/20 pt-3 text-[10px] text-neutral-700 space-y-3">
                {settings.invoiceFooter && <div className="text-center">{settings.invoiceFooter}</div>}
                {template !== 'thermal80' && (
                  <div className="grid grid-cols-2 gap-8 pt-6 text-center font-medium">
                    <div className="border-t border-black/30 pt-1.5">امضا و مهر فروشنده</div>
                    <div className="border-t border-black/30 pt-1.5">
                      {template === 'delivery' ? 'امضا تحویل‌گیرنده (تحویل صحیح و سالم)' : 'امضا خریدار'}
                    </div>
                  </div>
                )}
              </div>
    </div>
  ) : null;

  return (
    <>
      <Modal
        open={invoiceId !== null}
        onOpenChange={(o) => {
          if (!o) onClose();
        }}
        title={invoice ? `چاپ ${INVOICE_TYPE_LABELS[invoice.type]} ${invoice.invoiceNumber}` : 'پیش‌نمایش چاپ'}
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <span className="text-[11.5px] text-[var(--lg-muted)] tabular-nums">
              کاغذ پیش‌فرض چاپ: {PAPER_SIZE_LABELS[effectivePaperSize]}
            </span>
            <div className="flex items-center gap-2">
              <Button variant="glass" onClick={onClose}>
                بستن
              </Button>
              <Button
                variant="filled"
                icon={<Printer className="h-4 w-4" />}
                disabled={!invoice}
                onClick={triggerInvoicePrint}
              >
                چاپ سند
              </Button>
            </div>
          </div>
        }
      >
        <div className="w-full max-w-4xl space-y-4">
          <div className="flex flex-wrap items-center justify-center">
            <SegmentedControl
              size="sm"
              value={template}
              onValueChange={(v) => setTemplate(v as PrintTemplate)}
              items={[
                { value: 'a4', label: 'A4 رسمی' },
                { value: 'a5', label: 'A5' },
                { value: 'thermal80', label: 'فیش حرارتی ۸۰' },
                { value: 'delivery', label: 'حواله تحویل' },
                { value: 'warranty', label: 'برگه گارانتی' },
              ]}
            />
          </div>

          {loading || !invoice ? (
            <div className="flex items-center justify-center py-12 gap-2 text-sm text-[var(--lg-muted)]">
              <Spinner size="md" />
              <span>در حال آماده‌سازی نسخه چاپی...</span>
            </div>
          ) : (
            <div className="max-h-[65vh] overflow-auto rounded-xl border border-[var(--app-border)] bg-neutral-100 p-4 dark:bg-neutral-900">
              {invoiceSheet}
            </div>
          )}
        </div>
      </Modal>

      {invoiceId !== null && invoice && typeof document !== 'undefined'
        ? createPortal(
            <div
              className="invoice-print-portal"
              data-print-template={template}
              data-paper-size={effectivePaperSize}
              dir="rtl"
            >
              {invoiceSheet}
            </div>,
            document.body
          )
        : null}
    </>
  );
}

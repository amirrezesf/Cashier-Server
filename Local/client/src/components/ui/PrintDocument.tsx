import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { formatJalali, todayIsoDate } from '../../../../shared/jalali.ts';

export interface PrintSummaryItem {
  label: string;
  value: string;
}

interface PrintDocumentProps {
  shopName: string;
  shopLogoUrl?: string;
  title: string;
  subtitle?: string;
  currencyUnit: 'تومان' | 'ریال';
  summary?: PrintSummaryItem[];
  children: ReactNode;
}

function isSafeLogoSrc(url: string | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  return (
    trimmed.startsWith('/api/uploads/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://')
  );
}

/**
 * Triggers browser print using normal-flow A4 RTL document mode via PrintDocument portal.
 * Cleans up the body flag on afterprint (with a safe fallback timer).
 */
export function triggerDocumentPrint(): void {
  const cleanup = () => {
    delete document.body.dataset.printMode;
    window.removeEventListener('afterprint', cleanup);
  };
  document.body.dataset.printMode = 'document';
  window.addEventListener('afterprint', cleanup);
  window.setTimeout(() => {
    window.print();
    // Fallback cleanup in environments where afterprint does not fire reliably
    window.setTimeout(cleanup, 1500);
  }, 80);
}

/**
 * Dedicated A4 RTL printable portal rendered directly under document.body
 * so multi-page tables paginate cleanly with repeated thead on every page
 * and are never clipped by AppLayout overflow or height constraints.
 */
export function PrintDocument({
  shopName,
  shopLogoUrl,
  title,
  subtitle,
  currencyUnit,
  summary,
  children,
}: PrintDocumentProps) {
  if (typeof document === 'undefined') return null;

  return createPortal(
    <div className="print-doc-portal" dir="rtl">
      <div className="print-doc-header">
        <div className="print-doc-brand">
          {isSafeLogoSrc(shopLogoUrl) && (
            <img src={shopLogoUrl} alt={shopName} className="print-doc-logo" />
          )}
          <div>
            <div className="print-doc-shop">{shopName}</div>
            <h1 className="print-doc-title">{title}</h1>
            {subtitle && <div className="print-doc-subtitle">{subtitle}</div>}
          </div>
        </div>
        <div className="print-doc-meta">
          <div>تاریخ چاپ: {formatJalali(todayIsoDate())}</div>
          <div>واحد مبلغ: {currencyUnit}</div>
        </div>
      </div>

      {summary && summary.length > 0 && (
        <div className="print-doc-summary">
          {summary.map((item, idx) => (
            <div key={idx} className="print-doc-summary-item">
              <div className="print-doc-summary-label">{item.label}</div>
              <div className="print-doc-summary-value">{item.value}</div>
            </div>
          ))}
        </div>
      )}

      <div className="print-doc-body">{children}</div>
    </div>,
    document.body
  );
}

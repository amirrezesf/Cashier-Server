import type { ReactNode } from 'react';
import { Button, Spinner } from 'glisse';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, AlertCircle, Inbox } from 'lucide-react';
import { toPersianDigits } from '../../../../shared/normalize.ts';

export interface ColumnDef<T> {
  key: string;
  header: ReactNode;
  sortable?: boolean;
  align?: 'right' | 'center' | 'left';
  width?: string;
  className?: string;
  render: (row: T) => ReactNode;
}

interface DataTableProps<T> {
  columns: ColumnDef<T>[];
  rows: T[];
  rowKey: (row: T) => string | number;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  page?: number;
  pageSize?: number;
  total?: number;
  totalPages?: number;
  onPageChange?: (page: number) => void;
  sortBy?: string;
  sortDir?: 'ASC' | 'DESC';
  onSortChange?: (key: string) => void;
  onRowClick?: (row: T) => void;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  loading = false,
  error = null,
  onRetry,
  emptyTitle = 'موردی برای نمایش وجود ندارد',
  emptyDescription = 'با تغییر فیلترها یا افزودن مورد جدید می‌توانید این لیست را تکمیل کنید.',
  emptyAction,
  page = 1,
  pageSize = 20,
  total = rows.length,
  totalPages = 1,
  onPageChange,
  sortBy,
  sortDir = 'DESC',
  onSortChange,
  onRowClick,
}: DataTableProps<T>) {
  const alignClass = (align?: 'right' | 'center' | 'left') =>
    align === 'center' ? 'text-center' : align === 'left' ? 'text-left' : 'text-right';

  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);

  return (
    <div className="overflow-hidden rounded-[16px] border border-[var(--app-border)] bg-[var(--app-surface)] text-[var(--app-text)] shadow-[var(--app-card-shadow)]">
      {error ? (
        <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
          <AlertCircle className="h-9 w-9 text-[var(--app-danger)]" strokeWidth={1.6} />
          <div className="text-[15px] font-semibold text-[var(--app-text)]">خطا در دریافت اطلاعات</div>
          <p className="max-w-md text-[13px] text-[var(--app-text-muted)]">{error}</p>
          {onRetry && (
            <Button variant="glass" size="sm" onClick={onRetry}>
              تلاش مجدد
            </Button>
          )}
        </div>
      ) : (
        <div className="max-h-[calc(100dvh-250px)] overflow-auto">
          <table className="w-full min-w-[680px] border-separate border-spacing-0 bg-[var(--app-surface)] text-[14px]">
            <thead>
              <tr>
                {columns.map((col) => {
                  const isSorted = sortBy === col.key;
                  return (
                    <th
                      key={col.key}
                      style={{ width: col.width }}
                      className={`sticky top-0 z-10 border-b border-[var(--app-divider)] bg-[var(--app-surface-subtle)] px-5 py-3.5 text-[12.5px] font-semibold text-[var(--app-text-muted)] whitespace-nowrap ${alignClass(col.align)}`}
                    >
                      {col.sortable && onSortChange ? (
                        <button
                          type="button"
                          onClick={() => onSortChange(col.key)}
                          className={`inline-flex items-center gap-1 hover:text-[var(--app-text)] transition-colors cursor-pointer ${
                            isSorted ? 'text-[var(--app-text)]' : ''
                          }`}
                        >
                          <span>{col.header}</span>
                          {isSorted ? (
                            sortDir === 'ASC' ? (
                              <ArrowUp className="h-3.5 w-3.5" />
                            ) : (
                              <ArrowDown className="h-3.5 w-3.5" />
                            )
                          ) : (
                            <ArrowUpDown className="h-3.5 w-3.5 opacity-40" />
                          )}
                        </button>
                      ) : (
                        col.header
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="bg-[var(--app-surface)]">
              {loading ? (
                Array.from({ length: 6 }).map((_, idx) => (
                  <tr key={`skeleton-${idx}`} className="group h-[56px]">
                    {columns.map((col) => (
                      <td key={col.key} className="border-b border-[var(--app-divider)] px-5 py-4 group-last:border-b-0">
                        <div className="h-3.5 w-4/5 animate-pulse rounded-full bg-[var(--app-divider)]" />
                      </td>
                    ))}
                  </tr>
                ))
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={columns.length} className="px-6 py-16 text-center">
                    <div className="flex flex-col items-center gap-2.5">
                      <Inbox className="h-9 w-9 text-[var(--app-text-muted)] opacity-60" strokeWidth={1.5} />
                      <div className="text-[15px] font-semibold text-[var(--app-text)]">{emptyTitle}</div>
                      <p className="max-w-sm text-[13px] text-[var(--app-text-muted)]">{emptyDescription}</p>
                      {emptyAction && <div className="mt-2">{emptyAction}</div>}
                    </div>
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr
                    key={rowKey(row)}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    className={`group bg-[var(--app-surface)] transition-colors hover:bg-[var(--app-table-hover)] ${
                      onRowClick ? 'cursor-pointer' : ''
                    }`}
                  >
                    {columns.map((col) => (
                      <td
                        key={col.key}
                        className={`border-b border-[var(--app-divider)] px-5 py-4 align-middle group-last:border-b-0 ${alignClass(col.align)} ${col.className || ''}`}
                      >
                        {col.render(row)}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {!error && onPageChange && total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--app-divider)] bg-[var(--app-surface)] px-5 py-3.5 text-[13px] text-[var(--app-text-muted)]">
          <div className="flex items-center gap-2">
            {loading && <Spinner size="sm" />}
            <span>
              نمایش {toPersianDigits(start)} تا {toPersianDigits(end)} از {toPersianDigits(total)} مورد
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="glass"
              size="sm"
              disabled={page <= 1 || loading}
              onClick={() => onPageChange(page - 1)}
              icon={<ChevronRight className="h-3.5 w-3.5" />}
            >
              قبلی
            </Button>
            <span className="px-2 font-medium text-[var(--app-text)]">
              صفحه {toPersianDigits(page)} از {toPersianDigits(totalPages)}
            </span>
            <Button
              variant="glass"
              size="sm"
              disabled={page >= totalPages || loading}
              onClick={() => onPageChange(page + 1)}
            >
              <span>بعدی</span>
              <ChevronLeft className="h-3.5 w-3.5 mr-1 inline" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

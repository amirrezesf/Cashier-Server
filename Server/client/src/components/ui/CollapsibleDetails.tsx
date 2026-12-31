import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

export function CollapsibleDetails({
  label = 'جزئیات بیشتر',
  defaultOpen = false,
  children,
  className = '',
}: {
  label?: string;
  defaultOpen?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className={`rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)]/50 ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-[13px] font-medium text-[var(--lg-muted)] hover:text-[var(--lg-foreground)] transition-colors cursor-pointer"
      >
        <span>{label}</span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && <div className="border-t border-[var(--app-border)] p-3.5 space-y-3.5">{children}</div>}
    </div>
  );
}

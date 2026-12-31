import type { ReactNode } from 'react';

export type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger' | 'accent';

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: 'text-[var(--app-text-muted)] bg-[var(--app-surface-subtle)]',
  success: 'text-[var(--app-success)] bg-[var(--app-success-bg)]',
  warning: 'text-[var(--app-warning)] bg-[var(--app-warning-bg)]',
  danger: 'text-[var(--app-danger)] bg-[var(--app-danger-bg)]',
  accent: 'text-[var(--app-accent)] bg-[var(--app-accent)]/12',
};

export function Badge({
  children,
  tone = 'neutral',
  className = '',
}: {
  children: ReactNode;
  tone?: BadgeTone;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-medium leading-4 ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

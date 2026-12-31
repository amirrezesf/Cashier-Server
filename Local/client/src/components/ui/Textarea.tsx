import { forwardRef, type TextareaHTMLAttributes } from 'react';

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className = '', label, id, ...props }, ref) => {
    const el = (
      <textarea
        ref={ref}
        id={id}
        className={`w-full rounded-xl border border-[var(--lg-separator)] bg-[var(--app-surface)] px-3 py-2 text-[13.5px] text-[var(--lg-foreground)] placeholder:text-[var(--lg-muted)] outline-none transition-shadow focus:border-[var(--lg-fill)] focus:ring-2 focus:ring-[var(--lg-fill)]/20 disabled:opacity-50 ${className}`}
        {...props}
      />
    );
    if (!label) return el;
    return (
      <label className="block space-y-1.5">
        <span className="text-xs font-medium text-[var(--lg-muted)]">{label}</span>
        {el}
      </label>
    );
  }
);
Textarea.displayName = 'Textarea';

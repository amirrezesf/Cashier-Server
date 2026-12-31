import { useState } from 'react';
import { Package } from 'lucide-react';

export function ImageWithFallback({
  src,
  alt,
  className = '',
  iconClassName = 'h-5 w-5',
}: {
  src?: string | null;
  alt: string;
  className?: string;
  iconClassName?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`flex items-center justify-center rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] text-[var(--lg-muted)] ${className}`}
        aria-label={alt}
      >
        <Package className={iconClassName} strokeWidth={1.5} />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`rounded-xl border border-[var(--app-border)] object-cover bg-[var(--app-surface-subtle)] ${className}`}
    />
  );
}

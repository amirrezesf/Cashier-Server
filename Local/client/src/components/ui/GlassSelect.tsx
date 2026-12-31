import { Combobox } from 'glisse';

export interface GlassSelectItem {
  value: string;
  label: string;
  disabled?: boolean;
}

interface GlassSelectProps {
  items: GlassSelectItem[];
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  'aria-label'?: string;
}

/**
 * Liquid Glass dropdown built on Glisse's Combobox (portal + popover glass menu card)
 * instead of Glisse's Select which falls back to the browser's native OS <select> popup.
 */
export function GlassSelect({
  items,
  value,
  onValueChange,
  placeholder = 'انتخاب کنید...',
  disabled,
  size,
  className,
  'aria-label': ariaLabel,
}: GlassSelectProps) {
  return (
    <Combobox
      items={items}
      value={value}
      onValueChange={(next) => {
        if (next !== null) {
          onValueChange(next);
        }
      }}
      readOnly
      disabled={disabled}
      size={size}
      placeholder={placeholder}
      empty="موردی یافت نشد"
      className={className}
      aria-label={ariaLabel}
    />
  );
}

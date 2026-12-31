import { useLayoutEffect, useRef, type ComponentProps } from 'react';
import { Input } from 'glisse';
import { formatPriceInput } from '../../../../shared/normalize.ts';

type BaseInputProps = Omit<ComponentProps<typeof Input>, 'value' | 'onValueChange'>;

export interface PriceInputProps extends BaseInputProps {
  value: string | number | null | undefined;
  onValueChange: (value: string) => void;
  allowNegative?: boolean;
  allowDecimal?: boolean;
  /** When false, behaves like a plain numeric input without thousands delimiters (e.g. percentage mode). */
  delimited?: boolean;
}

/**
 * Count how many meaningful numeric characters (digits, optional minus/dot) appear
 * before a given caret index so cursor position stays stable as commas shift.
 */
function countSignificantChars(text: string, endIndex: number): number {
  let count = 0;
  for (let i = 0; i < Math.min(endIndex, text.length); i++) {
    const ch = text[i];
    if (ch !== ',' && ch !== '٬' && ch !== '،' && ch !== ' ') {
      count++;
    }
  }
  return count;
}

function findIndexForSignificantCount(text: string, targetCount: number): number {
  if (targetCount <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch !== ',' && ch !== '٬' && ch !== '،' && ch !== ' ') {
      seen++;
      if (seen === targetCount) return i + 1;
    }
  }
  return text.length;
}

export function PriceInput({
  value,
  onValueChange,
  allowNegative = false,
  allowDecimal = false,
  delimited = true,
  dir = 'ltr',
  className = 'text-right tabular-nums',
  inputMode,
  ...rest
}: PriceInputProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pendingCaretRef = useRef<number | null>(null);

  const displayValue = delimited
    ? formatPriceInput(value, { allowNegative, allowDecimal })
    : value === null || value === undefined
      ? ''
      : String(value);

  useLayoutEffect(() => {
    const el = inputRef.current;
    const targetCount = pendingCaretRef.current;
    if (!el || targetCount === null) return;
    pendingCaretRef.current = null;
    if (document.activeElement !== el) return;
    const nextPos = findIndexForSignificantCount(el.value, targetCount);
    try {
      el.setSelectionRange(nextPos, nextPos);
    } catch {
      // Ignore selection errors on unsupported input types
    }
  }, [displayValue]);

  const handleChange = (raw: string) => {
    if (!delimited) {
      onValueChange(raw);
      return;
    }
    const el = inputRef.current;
    if (el && el.selectionStart !== null) {
      pendingCaretRef.current = countSignificantChars(raw, el.selectionStart);
    }
    const formatted = formatPriceInput(raw, { allowNegative, allowDecimal });
    onValueChange(formatted);
  };

  return (
    <Input
      ref={inputRef}
      value={displayValue}
      onValueChange={handleChange}
      dir={dir}
      className={className}
      inputMode={inputMode ?? (allowDecimal || !delimited ? 'decimal' : 'numeric')}
      {...rest}
    />
  );
}

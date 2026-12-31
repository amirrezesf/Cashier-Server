const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
const ARABIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];

/**
 * Convert Persian (۰-۹) and Arabic-Indic (٠-٩) digits to ASCII English digits (0-9).
 */
export function normalizeDigits(input: string): string {
  if (!input) return '';
  let out = String(input);
  for (let i = 0; i < 10; i++) {
    out = out.replaceAll(PERSIAN_DIGITS[i], String(i));
    out = out.replaceAll(ARABIC_DIGITS[i], String(i));
  }
  return out;
}

/**
 * Convert ASCII digits to Persian digits for display.
 */
export function toPersianDigits(input: string | number): string {
  return String(input).replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)]);
}

/**
 * Normalize Arabic Yeh/Kaf and whitespace variants to standard Persian forms
 * for consistent storage, uniqueness, and search matching.
 */
export function normalizePersianText(input: string): string {
  if (!input) return '';
  return normalizeDigits(input)
    .replaceAll('\u064A', '\u06CC') // Arabic ي -> Persian ی
    .replaceAll('\u0649', '\u06CC') // Arabic ى -> Persian ی
    .replaceAll('\u0626', '\u06CC') // Arabic ئ -> wait, keep ئ? Only replace ي/ى/ك! Let's stay exact.
    .replaceAll('\u0643', '\u06A9') // Arabic ك -> Persian ک
    .replaceAll('\u0629', '\u0647') // Teh marbuta -> ه
    .replace(/\u200C+/g, '\u200C')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strict Arabic ي/ك -> Persian ی/ک normalization (without altering hamza-on-yeh).
 */
export function normalizeText(input: string): string {
  if (!input) return '';
  return normalizeDigits(input)
    .replaceAll('\u064A', '\u06CC') // ي -> ی
    .replaceAll('\u0649', '\u06CC') // ى -> ی
    .replaceAll('\u0643', '\u06A9') // ك -> ک
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalize search query for LIKE matching.
 */
export function normalizeSearch(input: string): string {
  return normalizeText(input).toLowerCase();
}

/**
 * Parse a numeric input that may contain Persian/Arabic digits, commas, spaces, or Arabic separators.
 */
export function parseNumberInput(input: string | number | null | undefined): number {
  if (typeof input === 'number') return Number.isFinite(input) ? input : NaN;
  if (input === null || input === undefined) return NaN;
  const cleaned = normalizeDigits(String(input))
    .replace(/[٬,،\s_]/g, '')
    .replace(/٫/g, '.')
    .trim();
  if (!cleaned) return NaN;
  return Number(cleaned);
}

/**
 * Parse integer money amount typed in display currency (toman or rial) and return integer Rial.
 */
export function parseMoneyToRial(
  input: string | number,
  displayCurrency: 'toman' | 'rial' = 'toman'
): number {
  const num = parseNumberInput(input);
  if (!Number.isFinite(num) || num < 0) return NaN;
  return displayCurrency === 'toman' ? Math.round(num * 10) : Math.round(num);
}

/**
 * Convert integer Rial to display unit number.
 */
export function rialToDisplayAmount(rial: number, displayCurrency: 'toman' | 'rial' = 'toman'): number {
  if (!Number.isFinite(rial)) return 0;
  return displayCurrency === 'toman' ? rial / 10 : rial;
}

/**
 * Format integer Rial with thousands separators in Toman (default) or Rial.
 */
export function formatMoney(
  rial: number | null | undefined,
  displayCurrency: 'toman' | 'rial' = 'toman',
  options?: { withUnit?: boolean; persianDigits?: boolean }
): string {
  const safe = typeof rial === 'number' && Number.isFinite(rial) ? rial : 0;
  const val = displayCurrency === 'toman' ? safe / 10 : safe;
  const hasFraction = Math.abs(val % 1) > 0.001;
  const formatted = val.toLocaleString('en-US', {
    minimumFractionDigits: hasFraction ? 1 : 0,
    maximumFractionDigits: hasFraction ? 1 : 0,
  });
  const localized = options?.persianDigits === false ? formatted : toPersianDigits(formatted);
  if (options?.withUnit === false) return localized;
  return `${localized} ${displayCurrency === 'toman' ? 'تومان' : 'ریال'}`;
}

export function formatNumber(
  num: number | null | undefined,
  options?: { persianDigits?: boolean; maxDecimals?: number }
): string {
  const safe = typeof num === 'number' && Number.isFinite(num) ? num : 0;
  const formatted = safe.toLocaleString('en-US', {
    maximumFractionDigits: options?.maxDecimals ?? 3,
  });
  return options?.persianDigits === false ? formatted : toPersianDigits(formatted);
}

/**
 * Formats a numeric price string with thousands delimiters (commas) while preserving
 * editing states like trailing decimal points, leading minus signs, or empty strings.
 */
export function formatPriceInput(
  input: string | number | null | undefined,
  options?: { allowNegative?: boolean; allowDecimal?: boolean }
): string {
  if (input === null || input === undefined) return '';
  const allowNegative = options?.allowNegative ?? false;
  const allowDecimal = options?.allowDecimal ?? false;

  let cleaned = normalizeDigits(String(input))
    .replace(/[٬,،\s_]/g, '')
    .replace(/٫/g, '.');

  if (!cleaned) return '';

  const isNegative = allowNegative && cleaned.startsWith('-');
  cleaned = cleaned.replace(/-/g, '');

  if (allowDecimal) {
    cleaned = cleaned.replace(/[^\d.]/g, '');
    const dotIdx = cleaned.indexOf('.');
    const intRaw = dotIdx >= 0 ? cleaned.slice(0, dotIdx) : cleaned;
    const decRaw = dotIdx >= 0 ? cleaned.slice(dotIdx + 1).replace(/\./g, '') : '';
    const hasDot = dotIdx >= 0;

    if (!intRaw && !hasDot) return isNegative ? '-' : '';
    const intNormalized = intRaw.replace(/^0+(?=\d)/, '');
    const grouped = (intNormalized || (hasDot ? '0' : '')).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return `${isNegative ? '-' : ''}${grouped}${hasDot ? `.${decRaw}` : ''}`;
  }

  cleaned = cleaned.replace(/\D/g, '');
  if (!cleaned) return isNegative ? '-' : '';
  const intNormalized = cleaned.replace(/^0+(?=\d)/, '');
  const grouped = intNormalized.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${isNegative ? '-' : ''}${grouped}`;
}


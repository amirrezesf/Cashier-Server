/**
 * Prevent Excel formula injection when writing user-controlled strings into cells.
 * Values starting with =, +, -, @, tab, or CR are prefixed with a single quote.
 */
export function safeExcelText(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (str.length > 0 && /^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Only allow relative upload paths or http(s) image URLs for shop logos in print views.
 */
export function isSafeImageUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  return (
    trimmed.startsWith('/api/uploads/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://')
  );
}

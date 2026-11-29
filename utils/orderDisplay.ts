/**
 * How order numbers and dates are shown to retailers.
 *
 * Full order numbers ("ORD1787257041321590", "ORD-2026-08-27-xrmwqkgek") are
 * too long to read out on a call and wrap badly. Lists show the last 6
 * characters in capitals (the same short id the order tracker uses); the
 * seller's order search matches it. Order details still show the full number.
 */
export function shortOrderNumber(orderNumber?: string | number | null, fallbackId?: string | null): string {
  const raw = String(orderNumber ?? '').trim() || String(fallbackId ?? '').trim();
  return raw ? raw.slice(-6).toUpperCase() : '';
}

/** "19 Nov 2026" in the app language (Latin digits), en-IN if the locale is missing. */
export function formatShortDate(dateString: string | null | undefined, language = 'en'): string {
  if (!dateString) return '';
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return '';
  const options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
  try {
    return date.toLocaleDateString(`${language}-IN-u-nu-latn`, options);
  } catch {
    try {
      return date.toLocaleDateString('en-IN', options);
    } catch {
      return `${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}`;
    }
  }
}

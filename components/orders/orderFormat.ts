/**
 * Small display helpers shared by the order list, order detail and home widget.
 */

/** Order total the retailer pays: goods subtotal (total_amount) plus delivery_fee. */
export function orderPayableTotal(order: {
  total_amount?: number | string | null;
  delivery_fee?: number | string | null;
  items?: Array<{ quantity?: number | string; price?: number | string }> | null;
}): number {
  let subtotal = Number(order.total_amount);
  if (order.total_amount === null || order.total_amount === undefined || isNaN(subtotal)) {
    // Very old rows may lack total_amount; fall back to the line items.
    subtotal = (order.items || []).reduce(
      (sum, item) => sum + (Number(item.quantity) || 0) * (Number(item.price) || 0),
      0
    );
  }
  const fee = Number(order.delivery_fee);
  return subtotal + (isNaN(fee) ? 0 : fee);
}

/** "₹450" for whole amounts, "₹12.50" otherwise. */
export function formatRupees(amount: number | string | null | undefined): string {
  const value = Number(amount);
  if (!isFinite(value)) return '₹0';
  return Number.isInteger(value) ? `₹${value}` : `₹${value.toFixed(2)}`;
}

/**
 * Format a date in the user's language (e.g. "hi-IN"). Falls back to en-IN when
 * the JS engine's Intl data does not support that locale.
 */
export function formatOrderDate(
  iso: string | null | undefined,
  language: string | null | undefined,
  options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }
): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (isNaN(date.getTime())) return '';
  const locale = `${language || 'en'}-IN`;
  try {
    return date.toLocaleString(locale, options);
  } catch {
    try {
      return date.toLocaleString('en-IN', options);
    } catch {
      return date.toDateString();
    }
  }
}

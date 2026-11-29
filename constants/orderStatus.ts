/**
 * One place for turning order/payment status codes into plain labels.
 *
 * Use with useInstantTranslation or translateNow (utils/userFacingError): the
 * English labels below all have bundled translations in
 * constants/translations/common.ts (search "Order status labels").
 * Never render the raw code (e.g. "OUT_FOR_DELIVERY") to users.
 */
export const ORDER_STATUS_LABELS: Record<string, string> = {
  pending: 'Order placed',
  placed: 'Order placed',
  confirmed: 'Confirmed by seller',
  accepted: 'Confirmed by seller',
  processing: 'Being packed',
  ready: 'Ready for pickup',
  picked_up: 'Picked up',
  shipped: 'On the way',
  in_transit: 'On the way',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  completed: 'Delivered',
  cancelled: 'Cancelled',
  rejected: 'Rejected by seller',
  failed: 'Failed',
  payment_failed: 'Payment failed',
};

export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  paid: 'Paid online',
  completed: 'Paid online',
  pending: 'Payment pending',
  failed: 'Payment failed',
  refunded: 'Refunded',
  cod: 'Cash on delivery',
};

/** Non-cash methods: the order is only real once payment_status is paid. */
export const ONLINE_PAYMENT_METHODS = new Set(['online', 'upi', 'card', 'netbanking', 'razorpay', 'wallet']);

export function isOnlinePaymentMethod(method: string | null | undefined): boolean {
  return !!method && ONLINE_PAYMENT_METHODS.has(method.toLowerCase());
}

/** English label for an order status; unknown codes become "Title case" text. */
export function orderStatusLabel(status: string | null | undefined): string {
  const key = (status ?? '').toLowerCase().trim();
  if (ORDER_STATUS_LABELS[key]) return ORDER_STATUS_LABELS[key];
  if (!key) return ORDER_STATUS_LABELS.pending;
  const words = key.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * English payment label for an order: "Cash on delivery", "Paid online" or
 * "Payment pending"/"Payment failed".
 */
export function paymentLabel(paymentMethod: string | null | undefined, paymentStatus: string | null | undefined): string {
  const method = (paymentMethod ?? '').toLowerCase();
  const status = (paymentStatus ?? '').toLowerCase();
  if (method === 'cod' || method === 'cash') return PAYMENT_STATUS_LABELS.cod;
  return PAYMENT_STATUS_LABELS[status] ?? PAYMENT_STATUS_LABELS.pending;
}

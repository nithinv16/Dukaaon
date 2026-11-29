import React from 'react';
import { View, StyleSheet, StyleProp, ViewStyle } from 'react-native';
import { Text } from 'react-native-paper';
import { useLanguage } from '../../contexts/LanguageContext';
import { isOnlinePaymentMethod, orderStatusLabel, paymentLabel } from '../../constants/orderStatus';
import { translateNow } from '../../utils/userFacingError';
import { RADIUS, SF } from '../../constants/shopfront';

type Colors = { bg: string; text: string };
// Status pills (Shopfront). Text/background contrast, WCAG AA:
// awning on cream 4.74:1, #1F4E9A on #EAF2FF 7.1:1, save on #E6F4EA 4.74:1,
// danger on #FBE9E7 5.6:1, ink on wash 9.2:1.
const WARNING: Colors = { bg: SF.cream, text: SF.awning };
const PROGRESS: Colors = { bg: '#EAF2FF', text: '#1F4E9A' };
const DONE: Colors = { bg: '#E6F4EA', text: SF.save };
const STOPPED: Colors = { bg: '#FBE9E7', text: SF.danger };
const NEUTRAL: Colors = { bg: SF.wash, text: SF.ink };
export function orderStatusColors(status: string | null | undefined): Colors {
  switch ((status || '').toLowerCase()) {
    case 'delivered':
    case 'completed':
      return DONE;
    case 'cancelled':
    case 'failed':
    case 'rejected':
    case 'payment_failed':
      return STOPPED;
    case 'confirmed':
    case 'accepted':
    case 'processing':
    case 'picked_up':
    case 'ready':
    case 'shipped':
    case 'in_transit':
    case 'out_for_delivery':
      return PROGRESS;
    default:
      return WARNING;
  }
}
/** Orders paid by a non-cash method that is still unpaid are not real orders yet. */
export function isAwaitingOnlinePayment(order: {
  status?: string | null;
  payment_method?: string | null;
  payment_status?: string | null;
}): boolean {
  const status = (order.status || '').toLowerCase();
  return (
    isOnlinePaymentMethod(order.payment_method) &&
    (order.payment_status || '').toLowerCase() === 'pending' &&
    (status === 'pending' || status === 'placed' || status === '')
  );
}

/** English status label for an order, taking unpaid online payments into account. */
export function orderDisplayStatus(order: {
  status?: string | null;
  payment_method?: string | null;
  payment_status?: string | null;
}): { label: string; colors: Colors } {
  if (isAwaitingOnlinePayment(order)) return { label: 'Payment pending', colors: WARNING };
  return { label: orderStatusLabel(order.status), colors: orderStatusColors(order.status) };
}

/** English payment label. Orders without a method are cash on delivery (legacy rows). */
export function orderPaymentLabel(method: string | null | undefined, status: string | null | undefined): string {
  return paymentLabel(method || 'cod', status);
}

function paymentColors(label: string): Colors {
  switch (label) {
    case 'Paid online':
      return DONE;
    case 'Payment failed':
      return STOPPED;
    case 'Refunded':
      return PROGRESS;
    case 'Cash on delivery':
      return NEUTRAL;
    default:
      return WARNING;
  }
}
interface BadgeOrder {
  status?: string | null;
  payment_method?: string | null;
  payment_status?: string | null;
}

export function OrderStatusBadge({ order, style }: { order: BadgeOrder; style?: StyleProp<ViewStyle> }) {
  useLanguage(); // re-render when the language changes
  const { label, colors } = orderDisplayStatus(order);
  return (
    <View style={[styles.badge, { backgroundColor: colors.bg }, style]}>
      <Text style={[styles.badgeText, { color: colors.text }]}>{translateNow(label)}</Text>
    </View>
  );
}

export function PaymentBadge({ order, style }: { order: BadgeOrder; style?: StyleProp<ViewStyle> }) {
  useLanguage();
  const label = orderPaymentLabel(order.payment_method, order.payment_status);
  const colors = paymentColors(label);
  return (
    <View style={[styles.badge, { backgroundColor: colors.bg }, style]}>
      <Text style={[styles.badgeText, { color: colors.text }]}>{translateNow(label)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // Small pill; minHeight (not height) so it grows at 1.3x text and in Indic scripts.
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    minHeight: 26,
    borderRadius: RADIUS.pill,
    alignSelf: 'flex-start',
    justifyContent: 'center',
  },
  badgeText: {
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: '700',
  },
});

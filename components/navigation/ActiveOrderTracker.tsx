import React, { useState, useEffect, useRef, useCallback } from 'react';
import { View, StyleSheet, Text, Pressable, Platform, Modal, ScrollView } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { supabase } from '../../services/supabase/supabase';
import { useAuthStore } from '../../store/auth';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { orderStatusLabel } from '../../constants/orderStatus';
import { translateNow } from '../../utils/userFacingError';
import { SF } from '../../constants/shopfront';
import { useLanguage } from '../../contexts/LanguageContext';
import { useReducedMotion } from '../../hooks/useReducedMotion';

// "View all orders" pill straddles the card's top edge: half above, half inside.
// PILL_H is the pill's minimum height (it may grow at large text sizes).
const PILL_H = 34;
const PILL_SLOP = 7; // transparent band above the pill so its touch area reaches 48dp

// Original texts for translation
const ORIGINAL_TEXTS = {
  otherActiveOrders: "Other Active Orders",
  viewAllOrders: "View All Orders",
  order: "Order",
  hideTracker: "Hide order tracker",
  close: "Close",
};

interface Order {
  id: string;
  order_number: string;
  status: string;
  total_amount: number;
  created_at: string;
  updated_at?: string;
  payment_status?: string;
  payment_method?: string;
}

/**
 * An online payment that was started but not paid within this time is treated
 * as abandoned. The server's cleanup job deletes or cancels such orders later;
 * until then the buyer should not see them as real orders.
 */
export const ABANDONED_ONLINE_PAYMENT_MS = 15 * 60 * 1000;

// Paid on delivery or on credit: these orders are real without an online payment.
const PAY_LATER_METHODS = new Set(['cod', 'cash', 'credit']);

/**
 * True for an unpaid online-payment order older than 15 minutes. Cash, COD,
 * credit and paid orders are never abandoned. Shared by the orders list and
 * this tracker so both hide the same orders.
 */
export function isAbandonedOnlinePayment(
  order: { payment_method?: string | null; payment_status?: string | null; created_at?: string | null },
  now: number = Date.now()
): boolean {
  const method = String(order.payment_method || '').toLowerCase().trim();
  // No method recorded: old rows, which default to cash on delivery.
  if (!method || PAY_LATER_METHODS.has(method)) return false;
  if (String(order.payment_status || '').toLowerCase().trim() === 'paid') return false;
  const createdAt = Date.parse(order.created_at || '');
  if (Number.isNaN(createdAt)) return false;
  return now - createdAt > ABANDONED_ONLINE_PAYMENT_MS;
}

/** Orders the buyer should see: everything except abandoned online payments. */
export function filterVisibleOrders<T extends Parameters<typeof isAbandonedOnlinePayment>[0]>(
  rows: T[] | null | undefined,
  now: number = Date.now()
): T[] {
  return (rows || []).filter((order) => !isAbandonedOnlinePayment(order, now));
}

const ACTIVE_STATUSES = ['pending', 'placed', 'confirmed', 'accepted', 'processing', 'picked_up', 'in_transit', 'out_for_delivery', 'shipped'];
// Note: 'delivered' and 'completed' are NOT in ACTIVE_STATUSES, so delivered orders won't show
// 'placed' status is added to show orders that have been placed but not yet confirmed by seller


// Progress step for a status code: 0 placed, 1 confirmed, 2 picked up, 3 on the way, 4 delivered.
const getStepIndex = (s: string) => {
  const st = s?.toLowerCase()?.trim();
  if (['pending', 'placed', 'draft'].includes(st)) return 0;
  if (['confirmed', 'accepted', 'preparing', 'ready'].includes(st)) return 1;
  if (['processing', 'picked_up'].includes(st)) return 2;
  if (['shipped', 'in_transit', 'out_for_delivery', 'intransit'].includes(st)) return 3;
  if (['delivered', 'completed'].includes(st)) return 4;
  return 0;
};

const STEP_ICONS = ['cart-outline', 'check-circle-outline', 'package-variant', 'truck-delivery', 'check-circle'];

/** Five progress dots. The status in words is shown above, so the dots carry no tiny labels. */
const StepDots = ({ currentStatus }: { currentStatus: string }) => {
  const currentIdx = getStepIndex(currentStatus);
  return (
    <View style={styles.dotsRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {[0, 1, 2, 3, 4].map((i) => (
        <React.Fragment key={i}>
          <View style={[styles.dot, i <= currentIdx && styles.dotDone, i === currentIdx && styles.dotCurrent]} />
          {i < 4 && <View style={[styles.dotLine, i < currentIdx && styles.dotLineDone]} />}
        </React.Fragment>
      ))}
    </View>
  );
};

// Orders whose tracker the user closed. Module scope, so it survives the tracker
// unmounting when the user leaves Home, and resets only when the app process
// restarts (close and reopen). A NEW order is not in this set, so it still shows.
const sessionDismissedOrderIds = new Set<string>();

/**
 * Order time in the app language's own format (e.g. "4:05 pm" / "अपराह्न 4:05"),
 * with Latin digits to match prices. Falls back to en-IN when the locale is missing.
 */
function formatOrderTime(dateString: string, language: string): string {
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return '';
  // Only the time for today's orders; older ones also get the date, so a
  // week-old order doesn't look like it was placed this morning.
  const today = new Date();
  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  const options: Intl.DateTimeFormatOptions = sameDay
    ? { hour: 'numeric', minute: '2-digit' }
    : { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' };
  try {
    return date.toLocaleString(`${language}-IN-u-nu-latn`, options);
  } catch {
    try {
      return date.toLocaleString('en-IN', options);
    } catch {
      const h = date.getHours();
      const time = `${h % 12 || 12}:${date.getMinutes().toString().padStart(2, '0')} ${h >= 12 ? 'pm' : 'am'}`;
      return sameDay ? time : `${date.getDate()}/${date.getMonth() + 1}, ${time}`;
    }
  }
}

export function ActiveOrderTracker({ onViewOtherOrdersRef, onVisibilityChangeRef }: { onViewOtherOrdersRef?: React.MutableRefObject<(() => void) | null>, onVisibilityChangeRef?: React.MutableRefObject<((isVisible: boolean) => void) | null> }) {
  const router = useRouter();
  const user = useAuthStore((state) => state.user);
  const [activeOrders, setActiveOrders] = useState<Order[]>([]);
  const [currentOrderIndex, setCurrentOrderIndex] = useState(0);
  const [showOtherOrders, setShowOtherOrders] = useState(false);
  const [isDismissed, setIsDismissed] = useState(sessionDismissedOrderIds.size > 0);
  // Track which orders were dismissed, so a NEW order still shows the tracker
  // even if the user previously dismissed an older one.
  const [dismissedOrderIds, setDismissedOrderIds] = useState<Set<string>>(() => new Set(sessionDismissedOrderIds));

  // Translation hook for order tracking labels
  const { t } = useInstantTranslation(ORIGINAL_TEXTS);
  const { currentLanguage } = useLanguage();
  const reduceMotion = useReducedMotion();

  // (No reset on mount: a closed tracker stays closed when the user comes back to
  // Home, until the app is closed and reopened.)

  const fetchActiveOrders = useCallback(async () => {
    if (!user?.id) {
      return;
    }

    try {
      const { data, error } = await supabase
        .from('orders')
        .select('id, order_number, status, total_amount, created_at, updated_at, payment_status, payment_method')
        .eq('user_id', user.id)
        .in('status', ACTIVE_STATUSES)
        .order('created_at', { ascending: false });

      if (error) {
        console.error('[ActiveOrderTracker] Error fetching active orders:', error);
        return;
      }


      if (data) {
        // Delivered/completed orders are done; abandoned online payments
        // (unpaid for 15 minutes) are not real orders.
        const trulyActiveOrders = filterVisibleOrders(data).filter(
          (order) => !['delivered', 'completed'].includes(order.status?.toLowerCase()?.trim())
        );

        // If the user dismissed the tracker, check whether a NEW order has come
        // in that they haven't seen yet. If so, un-dismiss automatically.
        if (isDismissed && trulyActiveOrders.length > 0) {
          const hasNewOrder = trulyActiveOrders.some(o => !dismissedOrderIds.has(o.id));
          if (hasNewOrder) {
            setIsDismissed(false);
          }
        }

        setActiveOrders(trulyActiveOrders);
        // Reset to first order if current index is out of bounds
        if (trulyActiveOrders.length > 0) {
          setCurrentOrderIndex(prev =>
            prev >= trulyActiveOrders.length ? 0 : prev
          );
        } else {
          setCurrentOrderIndex(0);
        }
      }
    } catch (error) {
      console.error('[ActiveOrderTracker] Error fetching active orders:', error);
    }
  }, [user?.id, isDismissed]);

  useEffect(() => {
    if (!user?.id) return;

    fetchActiveOrders();

    // Subscribe to order changes
    const subscription = supabase
      .channel('active_order_tracker')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'orders',
          filter: `user_id=eq.${user.id}`
        },
        () => {
          fetchActiveOrders();
        }
      )
      .subscribe();

    return () => {
      subscription.unsubscribe();
    };
  }, [user?.id, fetchActiveOrders]);


  const handleOrderPress = () => {
    if (activeOrders.length > 0 && activeOrders[currentOrderIndex]) {
      router.push(`/(main)/orders/${activeOrders[currentOrderIndex].id}`);
    }
  };

  const handleOtherOrderPress = (orderId: string) => {
    setShowOtherOrders(false);
    router.push(`/(main)/orders/${orderId}`);
  };

  const handleViewOtherOrders = () => {
    setShowOtherOrders(true);
  };

  const handleDismiss = () => {
    // Track which orders were showing when the user dismissed.
    // If a brand-new order arrives later that wasn't in this set, the tracker
    // should re-appear for it.
    const currentIds = new Set(activeOrders.map(o => o.id));
    currentIds.forEach((id) => sessionDismissedOrderIds.add(id));
    setDismissedOrderIds(currentIds);
    setIsDismissed(true);
    // Immediately notify parent about visibility change
    if (onVisibilityChangeRef?.current) {
      onVisibilityChangeRef.current(false);
    }
  };

  // Expose handleViewOtherOrders to parent via ref
  useEffect(() => {
    if (onViewOtherOrdersRef) {
      onViewOtherOrdersRef.current = handleViewOtherOrders;
    }
    return () => {
      if (onViewOtherOrdersRef) {
        onViewOtherOrdersRef.current = null;
      }
    };
  }, [onViewOtherOrdersRef]);

  const formatTime = (dateString: string) => formatOrderTime(dateString, currentLanguage);

  // Notify parent about visibility changes
  useEffect(() => {
    if (onVisibilityChangeRef) {
      const isVisible = activeOrders.length > 0 && !isDismissed;
      onVisibilityChangeRef.current?.(isVisible);
    }
  }, [activeOrders.length, isDismissed, onVisibilityChangeRef]);

  // Don't render if no active orders or if dismissed
  if (activeOrders.length === 0 || isDismissed) {
    return null;
  }


  const currentOrder = activeOrders[currentOrderIndex];
  const otherOrders = activeOrders.filter((_, index) => index !== currentOrderIndex);

  // Get short order ID
  const shortOrderId = currentOrder.order_number
    ? currentOrder.order_number.slice(-6).toUpperCase()
    : currentOrder.id.slice(-6).toUpperCase();

  // Get order time
  const orderTime = formatTime(currentOrder.updated_at || currentOrder.created_at);


  const statusText = translateNow(orderStatusLabel(currentOrder.status));
  const stepIcon = STEP_ICONS[getStepIndex(currentOrder.status)] as any;

  const hasOthers = otherOrders.length > 0;
  return (
    <>
      {/* Root is box-none so the empty area around the card does not swallow taps. */}
      <View style={[styles.container, hasOthers && styles.containerWithPill]} pointerEvents="box-none">
        <View style={styles.card}>
          <Pressable
            onPress={handleOrderPress}
            style={[styles.cardMain, hasOthers && styles.cardMainUnderPill]}
            accessibilityRole="button"
            accessibilityLabel={`${statusText}. ${t.order} #${shortOrderId}, ${orderTime}`}
          >
            <View style={styles.statusRow}>
              <View style={styles.statusIcon}>
                <MaterialCommunityIcons name={stepIcon} size={26} color={SF.awning} />
              </View>
              <View style={styles.statusTextBox}>
                <Text style={styles.statusText}>{statusText}</Text>
                <Text style={styles.metaText}>
                  {t.order} #{shortOrderId} · {orderTime}
                </Text>
              </View>
              <MaterialCommunityIcons name="chevron-right" size={28} color={SF.ink} />
            </View>
            <StepDots currentStatus={currentOrder.status} />
          </Pressable>
          <Pressable
            onPress={handleDismiss}
            style={styles.closeButton}
            accessibilityRole="button"
            accessibilityLabel={t.hideTracker}
            hitSlop={4}
          >
            <MaterialCommunityIcons name="close" size={22} color={SF.ink} />
          </Pressable>
        </View>

        {hasOthers && (
          <View style={styles.pillRow} pointerEvents="box-none">
            <Pressable
              onPress={handleViewOtherOrders}
              style={styles.viewAllButton}
              hitSlop={{ top: PILL_SLOP, bottom: PILL_SLOP, left: 6, right: 6 }}
              accessibilityRole="button"
              accessibilityLabel={`${t.viewAllOrders} (${activeOrders.length})`}
            >
              <Text style={styles.viewAllText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
                {t.viewAllOrders} ({activeOrders.length})
              </Text>
              <MaterialCommunityIcons name="chevron-up" size={18} color={SF.paper} />
            </Pressable>
          </View>
        )}
      </View>

      {/* Other Orders Modal */}
      <Modal
        visible={showOtherOrders}
        transparent={true}
        animationType={reduceMotion ? 'none' : 'slide'}
        onRequestClose={() => setShowOtherOrders(false)}
      >
        <Pressable style={styles.modalOverlay} onPress={() => setShowOtherOrders(false)}>
          <Pressable style={styles.modalContent} onPress={(e) => e.stopPropagation()}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{t.otherActiveOrders}</Text>
              <Pressable
                onPress={() => setShowOtherOrders(false)}
                style={styles.modalCloseButton}
                accessibilityRole="button"
                accessibilityLabel={t.close}
              >
                <MaterialCommunityIcons name="close" size={24} color={SF.ink} />
              </Pressable>
            </View>

            <ScrollView style={styles.modalScrollView} showsVerticalScrollIndicator={false}>
              {otherOrders.map((order) => {
                const orderShortId = order.order_number
                  ? order.order_number.slice(-6).toUpperCase()
                  : order.id.slice(-6).toUpperCase();
                const orderTimeStr = formatTime(order.updated_at || order.created_at);
                const orderStatusText = translateNow(orderStatusLabel(order.status));

                return (
                  <Pressable
                    key={order.id}
                    onPress={() => handleOtherOrderPress(order.id)}
                    style={styles.otherOrderItem}
                    accessibilityRole="button"
                  >
                    <View style={styles.statusRow}>
                      <View style={styles.statusTextBox}>
                        <Text style={styles.statusText}>{orderStatusText}</Text>
                        <Text style={styles.metaText}>
                          {t.order} #{orderShortId} · {orderTimeStr}
                        </Text>
                      </View>
                      <MaterialCommunityIcons name="chevron-right" size={28} color={SF.ink} />
                    </View>
                    <StepDots currentStatus={order.status} />
                  </Pressable>
                );
              })}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    marginHorizontal: 12,
  },
  containerWithPill: {
    paddingTop: PILL_SLOP + PILL_H / 2,
  },
  pillRow: {
    position: 'absolute',
    top: PILL_SLOP,
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 2,
    elevation: 8,
  },
  cardMainUnderPill: {
    paddingTop: PILL_H / 2 + 8,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: SF.paper,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: SF.line,
    elevation: 6,
    shadowColor: SF.cocoa,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.14,
    shadowRadius: 8,
  },
  cardMain: {
    flex: 1,
    minHeight: 64,
    paddingVertical: 10,
    paddingLeft: 12,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  statusIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  statusTextBox: {
    flex: 1,
  },
  statusText: {
    fontSize: 16,
    fontWeight: '700',
    color: SF.cocoa,
  },
  metaText: {
    fontSize: 14,
    color: SF.ink2,
    marginTop: 2,
  },
  closeButton: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 10,
    paddingRight: 12,
  },
  dot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: SF.line,
  },
  dotDone: {
    backgroundColor: SF.awning,
  },
  dotCurrent: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 3,
    borderColor: SF.cream,
  },
  dotLine: {
    flex: 1,
    height: 3,
    backgroundColor: SF.line,
    marginHorizontal: 2,
  },
  dotLineDone: {
    backgroundColor: SF.awning,
  },
  viewAllButton: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: PILL_H,
    maxWidth: '92%',
    paddingHorizontal: 14,
    paddingVertical: 4,
    borderRadius: PILL_H / 2,
    backgroundColor: SF.awning,
    borderWidth: 2,
    borderColor: SF.paper,
    elevation: 8,
    shadowColor: SF.cocoa,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 4,
  },
  viewAllText: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '700',
    color: SF.paper,
    marginRight: 2,
    flexShrink: 1,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: SF.paper,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '75%',
    paddingBottom: 24,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 16,
    paddingRight: 4,
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: SF.cocoa,
    flex: 1,
  },
  modalCloseButton: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalScrollView: {
    paddingHorizontal: 12,
  },
  otherOrderItem: {
    minHeight: 72,
    paddingVertical: 12,
    paddingHorizontal: 12,
    marginTop: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: SF.line,
    backgroundColor: SF.paper,
  },
});

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { View, StyleSheet, FlatList, RefreshControl, Pressable, Text, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';
// (main)/_layout already pads this route by the safe-area insets (it is not
// one of its full-screen paths), so the screen adds no inset of its own.
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { supabase } from '../../../services/supabase/supabase';
import { useAuthStore } from '../../../store/auth';
import { Order } from '../../../types/orders';
import { useLanguage } from '../../../contexts/LanguageContext';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { SystemStatusBar } from '../../../components/SystemStatusBar';
import { userFacingError, withTimeout } from '../../../utils/userFacingError';
import { warningHaptic } from '../../../utils/haptics';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import { MIN_TOUCH, RADIUS, SF, SPACE, TYPE } from '../../../constants/shopfront';
import { orderAgain } from '../../../components/orders/reorder';
import { CancelOrderDialog, canCancelOrder } from '../../../components/orders/CancelOrderDialog';
import { OrderStatusBadge, PaymentBadge } from '../../../components/orders/OrderBadges';
import { formatOrderDate, formatRupees, orderPayableTotal } from '../../../components/orders/orderFormat';
import { PendingPaymentBanner } from '../../../components/payment/PendingPaymentBanner';
// Hides unpaid online payments older than 15 minutes (shared with the home tracker).
import { filterVisibleOrders } from '../../../components/navigation/ActiveOrderTracker';

// Space under the list so the last row clears the floating bottom nav.
const NAV_CLEARANCE = 120;

const PAGE_SIZE = 30;
const LIST_TIMEOUT_MS = 15000;

const ORDER_SELECT = `
  *,
  master_orders!fk_orders_master_order_id(
    id,
    order_number,
    delivery_batches(
      batch_number
    )
  )
`;

const TEXTS = {
  myOrders: 'My orders',
  noOrders: 'No orders yet',
  noOrdersSub: 'Orders you place will show here.',
  startShopping: 'Start shopping',
  orderLabel: 'Order',
  total: 'Total',
  cancelOrder: 'Cancel order',
  orderAgain: 'Order again',
  adding: 'Adding…',
  moreItems: '+ {count} more items',
  loadMore: 'Show more orders',
  loadMoreError: 'Could not load more orders.',
  tryAgain: 'Try again',
  errorTitle: 'Something went wrong',
  goBack: 'Go back',
};

export default function Orders() {
  const router = useRouter();
  const userId = useAuthStore(state => state.user?.id);
  const { currentLanguage } = useLanguage();
  const { t } = useInstantTranslation(TEXTS);

  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Order | null>(null);
  const [reorderingId, setReorderingId] = useState<string | null>(null);

  const nextOffsetRef = useRef(0);
  const loadingMoreRef = useRef(false);

  const fetchPage = useCallback(async (offset: number) => {
    const { data, error } = await withTimeout(
      supabase
        .from('orders')
        .select(ORDER_SELECT)
        .eq('user_id', userId as string)
        .order('created_at', { ascending: false })
        .range(offset, offset + PAGE_SIZE - 1),
      LIST_TIMEOUT_MS
    );
    if (error) throw error;
    return (data || []) as any[];
  }, [userId]);

  const loadFirstPage = useCallback(async () => {
    if (!userId) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    try {
      setLoadError(null);
      const rows = await fetchPage(0);
      nextOffsetRef.current = rows.length;
      setHasMore(rows.length === PAGE_SIZE);
      setLoadMoreError(null);
      setOrders(filterVisibleOrders(rows) as Order[]);
    } catch (error) {
      console.error('Error fetching orders:', error);
      setLoadError(userFacingError(error, 'Could not load your orders. Please try again.'));
      warningHaptic();
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [userId, fetchPage]);

  const loadMore = useCallback(async () => {
    if (!userId || !hasMore || loadingMoreRef.current || loading || refreshing) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const rows = await fetchPage(nextOffsetRef.current);
      nextOffsetRef.current += rows.length;
      setHasMore(rows.length === PAGE_SIZE);
      const visible = filterVisibleOrders(rows) as Order[];
      setOrders(prev => {
        const seen = new Set(prev.map(o => o.id));
        return [...prev, ...visible.filter(o => !seen.has(o.id))];
      });
    } catch (error) {
      console.error('Error fetching more orders:', error);
      setLoadMoreError(userFacingError(error, TEXTS.loadMoreError));
      warningHaptic();
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [userId, hasMore, loading, refreshing, fetchPage]);

  // Coming back from an order (edited, cancelled, paid) must not show old
  // totals or statuses. Realtime updates don't always arrive, so reload the
  // first page quietly whenever the list is focused again.
  const focusedOnceRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!focusedOnceRef.current) {
        focusedOnceRef.current = true; // the first load is done by the effect below
        return;
      }
      loadFirstPage();
    }, [loadFirstPage])
  );
  useEffect(() => {
    if (!userId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    loadFirstPage();

    const subscription = supabase
      .channel(`orders-list-updates-${userId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'orders',
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          // Merge the changed row in place so loaded pages are kept.
          const updated = payload.new as Partial<Order> & { id?: string };
          if (!updated?.id) return;
          setOrders(prev =>
            prev.map(o => (o.id === updated.id ? { ...o, ...updated, master_orders: o.master_orders } as Order : o))
          );
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'orders',
          filter: `user_id=eq.${userId}`,
        },
        () => {
          loadFirstPage();
        }
      )
      .subscribe();

    return () => {
      subscription.unsubscribe();
    };
  }, [userId, loadFirstPage]);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    loadFirstPage();
  }, [loadFirstPage]);

  const handleOrderAgain = useCallback(async (order: Order) => {
    if (reorderingId) return;
    setReorderingId(order.id);
    try {
      await orderAgain(order.items as any[], router);
    } finally {
      setReorderingId(null);
    }
  }, [reorderingId, router]);

  const handleCancelled = useCallback(() => {
    const cancelledId = cancelTarget?.id;
    setCancelTarget(null);
    if (!cancelledId) return;
    setOrders(prev => prev.map(o => (o.id === cancelledId ? { ...o, status: 'cancelled' } : o)));
  }, [cancelTarget]);

  const renderOrderCard = useCallback(({ item: order }: { item: Order }) => {
    const items = Array.isArray(order.items) ? order.items : [];
    const date = formatOrderDate(order.created_at, currentLanguage);
    const total = orderPayableTotal(order);
    const isReordering = reorderingId === order.id;
    const orderNumber = `${t.orderLabel} #${order.order_number}`;
    const sellerName = sellerNameOf(order);
    const itemSummary = items.length > 0
      ? items.slice(0, 2).map((item) => item.name).filter(Boolean).join(', ') +
        (items.length > 2 ? ` ${t.moreItems.replace('{count}', String(items.length - 2))}` : '')
      : '';
    const mainLine = sellerName || itemSummary || orderNumber;

    return (
      <View style={styles.row}>
        <Pressable
          style={styles.rowMain}
          onPress={() => router.push(`/(main)/orders/${order.id}`)}
          android_ripple={{ color: SF.cream2 }}
          accessibilityRole="button"
          accessibilityLabel={[mainLine, orderNumber, date, formatRupees(total)].filter(Boolean).join(', ')}
        >
          <View style={styles.topLine}>
            <Text style={styles.metaText} numberOfLines={1}>
              {[date, orderNumber].filter(Boolean).join(' · ')}
            </Text>
            <MaterialCommunityIcons name="chevron-right" size={24} color={SF.ink2} />
          </View>
          <View style={styles.mainLine}>
            <Text style={styles.mainText} numberOfLines={2}>
              {mainLine}
            </Text>
            <DisplayText style={styles.totalPrice}>{formatRupees(total)}</DisplayText>
          </View>
          {!!sellerName && !!itemSummary && (
            <Text style={styles.metaText} numberOfLines={1}>
              {itemSummary}
            </Text>
          )}
          <View style={styles.badgeRow}>
            <OrderStatusBadge order={order} />
            <PaymentBadge order={order} />
          </View>
        </Pressable>

        {/* Actions */}
        <View style={styles.actionsContainer}>
          <Pressable
            style={[styles.reorderButton, !!reorderingId && !isReordering && styles.buttonDisabled]}
            onPress={() => handleOrderAgain(order)}
            disabled={!!reorderingId}
            android_ripple={{ color: SF.cream2 }}
            hitSlop={{ top: 2, bottom: 2 }}
            accessibilityRole="button"
            accessibilityLabel={isReordering ? t.adding : t.orderAgain}
            accessibilityState={{ disabled: !!reorderingId, busy: isReordering }}
          >
            {isReordering ? (
              <ActivityIndicator size="small" color={SF.awning} style={styles.buttonIcon} />
            ) : (
              <MaterialCommunityIcons name="replay" size={20} color={SF.cocoa} style={styles.buttonIcon} />
            )}
            <Text style={styles.reorderButtonText}>{isReordering ? t.adding : t.orderAgain}</Text>
          </Pressable>
          {canCancelOrder(order) && (
            <Pressable
              style={styles.cancelButton}
              onPress={() => setCancelTarget(order)}
              android_ripple={{ color: SF.cream2 }}
              hitSlop={{ top: 2, bottom: 2 }}
              accessibilityRole="button"
            >
              <Text style={styles.cancelButtonText}>{t.cancelOrder}</Text>
            </Pressable>
          )}
        </View>
      </View>
    );
  }, [router, handleOrderAgain, t, currentLanguage, reorderingId]);

  const renderFooter = () => {
    if (orders.length === 0) return null;
    if (loadingMore) {
      return (
        <View style={styles.footer}>
          <ActivityIndicator size="small" color={SF.awning} />
        </View>
      );
    }
    if (loadMoreError) {
      return (
        <View style={styles.footer}>
          <Text style={styles.footerError}>{loadMoreError}</Text>
          <SecondaryButton label={t.tryAgain} onPress={loadMore} />
        </View>
      );
    }
    if (hasMore) {
      return (
        <View style={styles.footer}>
          <SecondaryButton label={t.loadMore} onPress={loadMore} />
        </View>
      );
    }
    return null;
  };

  const renderContent = () => {
    if (loading) {
      return (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color={SF.awning} />
        </View>
      );
    }

    if (loadError && orders.length === 0) {
      return (
        <View style={styles.centerContainer}>
          <StateMessage
            icon="cloud-off-outline"
            title={t.errorTitle}
            body={loadError}
            actionLabel={t.tryAgain}
            onAction={() => {
              setLoading(true);
              loadFirstPage();
            }}
          />
        </View>
      );
    }

    return (
      <FlatList
        data={orders}
        renderItem={renderOrderCard}
        keyExtractor={item => item.id}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        onEndReached={loadMore}
        onEndReachedThreshold={0.4}
        ListHeaderComponent={
          loadError ? (
            <View style={styles.inlineError}>
              <Text style={styles.inlineErrorText}>{loadError}</Text>
              <Pressable
                onPress={handleRefresh}
                style={styles.textButton}
                android_ripple={{ color: SF.cream2 }}
                accessibilityRole="button"
              >
                <Text style={styles.textButtonLabel}>{t.tryAgain}</Text>
              </Pressable>
            </View>
          ) : null
        }
        ListFooterComponent={renderFooter}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            colors={[SF.awning]}
            tintColor={SF.awning}
          />
        }
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <StateMessage
              icon="shopping-outline"
              title={t.noOrders}
              body={t.noOrdersSub}
              actionLabel={t.startShopping}
              onAction={() => router.push('/(main)/home')}
            />
          </View>
        }
      />
    );
  };

  return (
    <View style={styles.mainContainer}>
      <SystemStatusBar style="dark" />

      {/* Header */}
      <View style={styles.header}>
        <Pressable
          style={styles.backButton}
          onPress={() => router.back()}
          android_ripple={{ color: SF.cream2, borderless: true }}
          accessibilityRole="button"
          accessibilityLabel={t.goBack}
        >
          <MaterialCommunityIcons name="arrow-left" size={26} color={SF.cocoa} />
        </Pressable>
        <DisplayText style={styles.headerTitle} accessibilityRole="header" numberOfLines={1}>
          {t.myOrders}
        </DisplayText>
      </View>

      {/* Online payment not yet confirmed: lets the user re-check instead of paying twice. */}
      <PendingPaymentBanner />

      {renderContent()}

      <CancelOrderDialog
        order={cancelTarget}
        visible={!!cancelTarget}
        onDismiss={() => setCancelTarget(null)}
        onCancelled={handleCancelled}
      />
    </View>
  );
}

/** Seller name when the row carries one (the list query does not join profiles). */
function sellerNameOf(order: Order): string {
  const row = order as any;
  const name = row?.seller?.name ?? row?.seller_name ?? row?.business_name;
  return typeof name === 'string' && name.trim() && name !== 'Unknown Seller' ? name.trim() : '';
}

function SecondaryButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={styles.secondaryButton}
      android_ripple={{ color: SF.cream2 }}
      accessibilityRole="button"
    >
      <Text style={styles.secondaryButtonLabel}>{label}</Text>
    </Pressable>
  );
}

/** Centred empty / error state: cream icon well, title, body, primary button. */
function StateMessage({
  icon,
  title,
  body,
  actionLabel,
  onAction,
}: {
  icon: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
  title: string;
  body: string;
  actionLabel: string;
  onAction: () => void;
}) {
  return (
    <View style={styles.state}>
      <View style={styles.stateIcon}>
        <MaterialCommunityIcons name={icon} size={34} color={SF.awning} />
      </View>
      <DisplayText style={styles.stateTitle} accessibilityRole="header">
        {title}
      </DisplayText>
      <Text style={styles.stateBody}>{body}</Text>
      <Pressable
        onPress={onAction}
        style={styles.primaryButton}
        android_ripple={{ color: SF.cream2 }}
        accessibilityRole="button"
      >
        <DisplayText style={styles.primaryButtonLabel}>{actionLabel}</DisplayText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  mainContainer: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: SPACE.xl,
  },

  // Task header: white, 48dp back button, display title.
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 60,
    paddingLeft: SPACE.xs,
    paddingRight: SPACE.lg,
    backgroundColor: SF.paper,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
    zIndex: 10,
  },
  headerTitle: {
    flex: 1,
    fontSize: 21,
    lineHeight: 28,
    color: SF.cocoa,
    marginLeft: SPACE.xs,
  },
  backButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    justifyContent: 'center',
    alignItems: 'center',
  },

  listContent: {
    paddingBottom: NAV_CLEARANCE,
    flexGrow: 1,
  },

  // Order rows: hairline-separated, no cards.
  row: {
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
    paddingBottom: SPACE.md,
  },
  rowMain: {
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.md,
  },
  topLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginRight: -SPACE.xs,
  },
  metaText: {
    ...TYPE.meta,
    flexShrink: 1,
    color: SF.ink2,
  },
  mainLine: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: 2,
    marginBottom: 2,
  },
  mainText: {
    ...TYPE.bodyStrong,
    flex: 1,
    color: SF.cocoa,
    marginRight: SPACE.md,
  },
  totalPrice: {
    ...TYPE.price,
    color: SF.cocoa,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACE.sm,
    marginTop: SPACE.sm,
  },
  actionsContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: SPACE.sm,
    paddingHorizontal: SPACE.lg,
    marginTop: SPACE.md,
  },
  // Secondary button, 44dp visual (hitSlop brings it to 48).
  reorderButton: {
    flexDirection: 'row',
    minHeight: 44,
    paddingHorizontal: SPACE.lg,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    borderColor: SF.line,
    backgroundColor: SF.paper,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  buttonIcon: {
    marginRight: 6,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  reorderButtonText: {
    ...TYPE.label,
    color: SF.cocoa,
  },
  cancelButton: {
    minHeight: 44,
    paddingHorizontal: SPACE.md,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  cancelButtonText: {
    ...TYPE.label,
    color: SF.danger,
  },

  // Footer / errors
  footer: {
    paddingVertical: SPACE.lg,
    paddingHorizontal: SPACE.lg,
    alignItems: 'center',
    gap: SPACE.sm,
  },
  footerError: {
    ...TYPE.meta,
    color: SF.danger,
    textAlign: 'center',
  },
  secondaryButton: {
    minHeight: 52,
    alignSelf: 'stretch',
    paddingHorizontal: SPACE.lg,
    borderRadius: RADIUS.lg,
    borderWidth: 1.5,
    borderColor: SF.line,
    backgroundColor: SF.paper,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  secondaryButtonLabel: {
    ...TYPE.label,
    fontSize: 16,
    color: SF.cocoa,
  },
  inlineError: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.sm,
    borderBottomWidth: 6,
    borderBottomColor: SF.wash,
  },
  inlineErrorText: {
    ...TYPE.meta,
    flex: 1,
    minWidth: 160,
    color: SF.danger,
  },
  textButton: {
    minHeight: MIN_TOUCH,
    justifyContent: 'center',
    paddingHorizontal: SPACE.sm,
    borderRadius: RADIUS.sm,
    overflow: 'hidden',
  },
  textButtonLabel: {
    ...TYPE.label,
    color: SF.awning,
  },

  // Empty / error state
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    paddingVertical: 40,
  },
  state: {
    alignItems: 'center',
    paddingHorizontal: SPACE.xl,
  },
  stateIcon: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: SF.cream,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: SPACE.lg,
  },
  stateTitle: {
    ...TYPE.section,
    color: SF.cocoa,
    textAlign: 'center',
    marginBottom: SPACE.sm,
  },
  stateBody: {
    ...TYPE.body,
    color: SF.ink2,
    textAlign: 'center',
    marginBottom: SPACE.xl,
  },
  primaryButton: {
    minHeight: 52,
    minWidth: 220,
    paddingHorizontal: SPACE.xl,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.awning,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  primaryButtonLabel: {
    ...TYPE.button,
    color: SF.paper,
    textAlign: 'center',
  },
});

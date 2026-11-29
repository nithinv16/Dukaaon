import React, { useState, useEffect } from 'react';
import { View, StyleSheet, ScrollView, Platform, TouchableOpacity, Alert } from 'react-native';
import { Text, Card, Button, Chip, Divider, IconButton, ActivityIndicator } from 'react-native-paper';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { SystemStatusBar } from '../../../../components/SystemStatusBar';
import { supabase } from '../../../../services/supabase/supabase';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useInstantTranslation } from '../../../../hooks/useInstantTranslation';
import { orderStatusLabel, paymentLabel, isOnlinePaymentMethod } from '../../../../constants/orderStatus';
import { userFacingError, translateNow } from '../../../../utils/userFacingError';

// --- Wholesaler Premium Theme ---
// --- Wholesaler Premium Theme (Navy/Teal) ---
const THEME = {
  primary: '#001F3F',    // Navy Blue
  secondary: '#39CCCC',  // Teal
  accent: '#7FDBFF',     // Sky Blue
  success: '#39CCCC',    // Teal used for positive/success
  warning: '#FF851B',    // Orange
  error: '#FF4136',      // Red
  background: 'transparent',
  card: '#FFFFFF',
  textPrimary: '#111111',
  textSecondary: '#666666',
  divider: '#E0E0E0',
  inputBackground: '#F8F9FA',
};

interface OrderItem {
  product_id: string;
  name: string;
  quantity: number;
  price: number;
  unit: string;
  outOfStock?: boolean;
}

interface Order {
  id: string;
  order_number: string;
  user_id: string;
  items: OrderItem[];
  total_amount: number;
  // Any orders_status_check value (pending, placed, confirmed, ... rejected).
  status: string;
  payment_status: string | null;
  payment_method: string | null;
  // jsonb: usually a string, sometimes {}.
  delivery_address: unknown;
  created_at: string;
  buyer: {
    id: string;
    business_details?: {
      shopName?: string;
      address?: string;
    };
  } | null;
  out_of_stock_items: OrderItem[];
  delivery_fee?: number;
}

// Cart COD orders start 'pending', Checkout orders start 'placed'.
const ACTIONABLE_STATUSES = ['pending', 'placed'];
const STATUS_GROUPS = {
  pending: ['pending', 'placed'],
  confirmed: ['confirmed', 'accepted', 'processing'],
  shipped: ['picked_up', 'in_transit', 'out_for_delivery', 'shipped'],
  delivered: ['delivered', 'completed'],
  cancelled: ['cancelled', 'rejected'],
};
const STALE_ORDER_MESSAGE = 'This order was already cancelled or changed. Refreshing.';
const UPDATE_FAILED_MESSAGE = 'Could not update the order. Please try again.';

/** Readable text for a jsonb address that may be a string, {} or an object. */
const addressText = (value: unknown): string => {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const v = value as Record<string, unknown>;
    for (const key of ['address', 'full_address', 'formatted_address', 'location_address']) {
      if (typeof v[key] === 'string' && (v[key] as string).trim()) return (v[key] as string).trim();
    }
    return ['line1', 'address_line1', 'street', 'area', 'city', 'pincode']
      .map(key => v[key])
      .filter((part): part is string | number => (typeof part === 'string' && part.trim() !== '') || typeof part === 'number')
      .join(', ');
  }
  return '';
};

// In-app notices for the buyer. The insert is allowed by RLS (policy
// notifications_seller_all: seller_id = auth.uid(), and seller_id defaults to
// auth.uid()), but it stays OFF for now: store/notifications.ts reads every
// row without a user_id filter and the "Authenticated users can read all
// notifications" policy is USING (true), so every retailer would see these.
// Turn on once the retailer list filters by user_id.
// store/notifications.ts now reads only the signed-in user's rows.
const NOTIFY_BUYER_ENABLED = true;
const notifyBuyer = async (
  order: Pick<Order, 'id' | 'order_number' | 'user_id'>,
  kind: 'confirmed' | 'rejected' | 'out_of_stock',
  itemName?: string
) => {
  if (!NOTIFY_BUYER_ENABLED || !order.user_id) return;
  try {
    const ref = typeof order.order_number === 'string' && order.order_number ? ` #${order.order_number}` : '';
    const content =
      kind === 'confirmed'
        ? { title: 'Order confirmed', message: `Your order${ref} was confirmed by the seller.` }
        : kind === 'rejected'
          ? { title: 'Order rejected', message: `The seller could not take your order${ref}.` }
          : {
            title: 'Item out of stock',
            message: `"${itemName || 'An item'}" in your order${ref} is out of stock. It was removed and your total was updated.`,
          };
    const { error } = await supabase.from('notifications').insert({
      user_id: order.user_id,
      title: content.title,
      message: content.message,
      type: kind === 'out_of_stock' ? 'out_of_stock' : 'order_update',
      category: 'order',
      reference_type: 'order',
      reference_id: order.id,
      data: { order_id: order.id, order_number: order.order_number ?? null, status: kind, item_name: itemName ?? null },
    });
    if (error) console.warn('notifyBuyer failed:', error.message);
  } catch (e) {
    console.warn('notifyBuyer failed:', e);
  }
};

const TEXTS = {
  back: 'Back',
  retry: 'Retry',
  notFound: 'Order not found',
  payment: 'Payment',
  buyerDetails: 'Buyer Details',
  shop: 'Shop',
  noAddress: 'No address available',
  items: 'Items',
  outOfStockItems: 'Out of Stock Items',
  removed: 'Removed',
  subtotal: 'Subtotal',
  deliveryFee: 'Delivery Fee',
  totalAmount: 'Total Amount',
  reject: 'Reject',
  acceptOrder: 'Accept Order',
  cancel: 'Cancel',
  rejectTitle: 'Reject this order?',
  rejectBody: 'The shop will be told that you rejected this order. This cannot be undone.',
  rejectOrder: 'Reject order',
  oosTitle: 'Mark as out of stock?',
  oosBody: 'This item will be removed from the order and the total will be reduced. This cannot be undone.',
  oosConfirm: 'Mark out of stock',
};

// --- Helper Components ---

const StatusBadge = ({ status }: { status: string }) => {
  let color = THEME.primary;
  let icon: any = 'circle-outline';

  const code = String(status ?? '').toLowerCase();

  if (STATUS_GROUPS.pending.includes(code)) {
    color = THEME.warning;
    icon = 'clock-outline';
  } else if (STATUS_GROUPS.confirmed.includes(code)) {
    color = THEME.secondary;
    icon = 'check-circle-outline';
  } else if (STATUS_GROUPS.shipped.includes(code)) {
    color = '#707EAE';
    icon = 'truck-delivery-outline';
  } else if (STATUS_GROUPS.delivered.includes(code)) {
    color = THEME.success;
    icon = 'check-decagram';
  } else if (STATUS_GROUPS.cancelled.includes(code)) {
    color = THEME.error;
    icon = 'close-circle-outline';
  }

  return (
    <View style={[styles.statusBadge, { backgroundColor: color + '15' }]}>
      <MaterialCommunityIcons name={icon} size={16} color={color} />
      <Text style={[styles.statusText, { color: color }]}>
        {translateNow(orderStatusLabel(code))}
      </Text>
    </View>
  );
};

const OrderItem = ({ item, isPending, onMarkOutOfStock, disabled }: {
  item: OrderItem;
  isPending?: boolean;
  onMarkOutOfStock?: () => void;
  disabled?: boolean;
}) => {
  const getPrice = () => {
    const rawPrice = (item as any)?.price ?? (item as any)?.unit_price ?? 0;
    if (typeof rawPrice === 'number') return rawPrice;
    if (typeof rawPrice === 'string') return parseFloat(rawPrice) || 0;
    return 0;
  };

  const getQuantity = () => {
    if (typeof item?.quantity === 'number') return item.quantity;
    if (typeof item?.quantity === 'string') return parseInt(item.quantity) || 0;
    return 0;
  };

  const price = getPrice();
  const quantity = getQuantity();

  return (
    <View style={[styles.itemRow, item.outOfStock && styles.itemOutOfStock]}>
      <View style={[styles.itemIcon, { backgroundColor: item.outOfStock ? '#FFEEEE' : '#F4F7FE' }]}>
        <MaterialCommunityIcons
          name={item.outOfStock ? "close" : "package-variant-closed"}
          size={20}
          color={item.outOfStock ? THEME.error : THEME.secondary}
        />
      </View>

      <View style={styles.itemInfo}>
        <Text style={styles.itemName} numberOfLines={2}>
          {typeof item?.name === 'string' ? item.name : (item as any)?.product_name || 'Product'}
        </Text>
        <View style={styles.itemMetaRow}>
          <Text style={styles.itemPrice}>₹{price.toFixed(2)}</Text>
          <Text style={styles.itemQuantity}>× {quantity}</Text>
        </View>
      </View>

      <View style={styles.itemTotalContainer}>
        <Text style={[styles.itemTotal, item.outOfStock && { textDecorationLine: 'line-through', opacity: 0.5 }]}>
          ₹{(price * quantity).toFixed(2)}
        </Text>
        {item.outOfStock && <Text style={styles.outOfStockLabel}>{translateNow('Out of Stock')}</Text>}
      </View>

      {isPending && !item.outOfStock && (
        <IconButton
          icon="cart-off"
          iconColor={THEME.error}
          size={20}
          onPress={onMarkOutOfStock}
          disabled={disabled}
          accessibilityLabel={translateNow('Mark out of stock')}
          style={styles.removeButton}
        />
      )}
    </View>
  );
};

export default function OrderDetails() {
  const router = useRouter();
  const { t } = useInstantTranslation(TEXTS);
  const { id } = useLocalSearchParams<{ id: string }>();
  const [order, setOrder] = useState<Order | null>(null);
  // Start loading: false showed "Order not found" until the fetch began.
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Blocks double taps while an accept/reject/out-of-stock update runs.
  const [acting, setActing] = useState(false);

  useEffect(() => {
    fetchOrderDetails();
  }, [id]);

  const fetchOrderDetails = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      // First, let's check if we can get the order without joins
      const { data: orderData, error: orderError } = await supabase
        .from('orders')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (orderError) throw orderError;
      if (!orderData) {
        setOrder(null);
        return;
      }

      // Then get the buyer details
      const { data: buyerData, error: buyerError } = await supabase
        .from('profiles')
        .select('id, business_details')
        .eq('id', orderData.user_id)
        .maybeSingle();

      if (buyerError) console.warn('Error fetching buyer:', buyerError);

      // Combine the data
      setOrder({
        ...orderData,
        items: Array.isArray(orderData.items) ? orderData.items : [],
        out_of_stock_items: Array.isArray(orderData.out_of_stock_items) ? orderData.out_of_stock_items : [],
        buyer: buyerData ?? null,
      });
    } catch (error) {
      console.warn('Error in fetchOrderDetails:', error);
      setOrder(null);
      setLoadError(userFacingError(error, 'Could not load this order. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  const handleStaleOrder = () => {
    Alert.alert('', translateNow(STALE_ORDER_MESSAGE));
    fetchOrderDetails();
  };

  const markItemOutOfStock = async (itemIndex: number) => {
    if (!order || acting) return;
    setActing(true);

    try {
      const itemToMark = order.items[itemIndex];
      const updatedItems = order.items.map((item, index) =>
        index === itemIndex ? { ...item, outOfStock: true } : item
      );

      const outOfStockItems = [
        ...(order.out_of_stock_items || []),
        {
          product_id: itemToMark.product_id,
          name: itemToMark.name,
          quantity: itemToMark.quantity,
          price: itemToMark.price,
          unit: itemToMark.unit
        }
      ];

      const newSubtotal = updatedItems.reduce((total, item) =>
        item.outOfStock ? total : total + (item.quantity * item.price),
        0
      );

      // orders.total_amount is the goods subtotal only; the delivery fee lives in
      // delivery_fee and is added when showing or charging the total. Adding it
      // here counted the fee twice (display and payment intent).
      const newTotalAmount = newSubtotal;

      // Only while the order is still waiting for the seller.
      const { data, error } = await supabase
        .from('orders')
        .update({
          items: updatedItems,
          total_amount: newTotalAmount,
          out_of_stock_items: outOfStockItems,
          updated_at: new Date().toISOString()
        })
        .eq('id', order.id)
        .in('status', ACTIONABLE_STATUSES)
        .select('id');

      if (error) throw error;
      if (!data || data.length === 0) {
        handleStaleOrder();
        return;
      }

      setOrder({
        ...order,
        items: updatedItems,
        total_amount: newTotalAmount,
        out_of_stock_items: outOfStockItems
      });
      Alert.alert('', translateNow('Item marked out of stock'));
      notifyBuyer(order, 'out_of_stock', typeof itemToMark?.name === 'string' ? itemToMark.name : undefined);
    } catch (error) {
      console.warn('Error marking item as out of stock:', error);
      Alert.alert('', userFacingError(error, UPDATE_FAILED_MESSAGE));
    } finally {
      setActing(false);
    }
  };

  // No undo, so ask first.
  const confirmOutOfStock = (itemIndex: number) => {
    Alert.alert(t.oosTitle, t.oosBody, [
      { text: t.cancel, style: 'cancel' },
      { text: t.oosConfirm, style: 'destructive', onPress: () => markItemOutOfStock(itemIndex) },
    ]);
  };

  const runSellerAction = async (action: 'accept' | 'reject') => {
    if (!order || acting) return;
    setActing(true);
    const now = new Date().toISOString();
    const changes = action === 'accept'
      ? { status: 'confirmed', updated_at: now }
      : { status: 'rejected', cancellation_reason: 'Rejected by seller', updated_at: now };

    try {
      const { data, error } = await supabase
        .from('orders')
        .update(changes)
        .eq('id', order.id)
        .in('status', ACTIONABLE_STATUSES)
        .select('id');

      if (error) throw error;
      if (!data || data.length === 0) {
        handleStaleOrder();
        return;
      }

      setOrder({ ...order, ...changes });
      Alert.alert('', translateNow(action === 'accept' ? 'Order accepted' : 'Order rejected'));
      notifyBuyer(order, action === 'accept' ? 'confirmed' : 'rejected');
    } catch (error) {
      console.warn('Error updating order status:', error);
      Alert.alert('', userFacingError(error, UPDATE_FAILED_MESSAGE));
    } finally {
      setActing(false);
    }
  };

  const confirmReject = () => {
    Alert.alert(t.rejectTitle, t.rejectBody, [
      { text: t.cancel, style: 'cancel' },
      { text: t.rejectOrder, style: 'destructive', onPress: () => runSellerAction('reject') },
    ]);
  };

  const backButton = (
    <TouchableOpacity
      style={{
        width: 40,
        height: 40,
        borderRadius: 12,
        backgroundColor: 'rgba(255, 255, 255, 0.15)',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.2)',
        justifyContent: 'center',
        alignItems: 'center',
      }}
      onPress={() => router.back()}
      accessibilityRole="button"
      accessibilityLabel={t.back}
    >
      <IconButton
        icon="arrow-left"
        size={24}
        iconColor="#FFFFFF"
        onPress={() => router.back()}
        style={{ margin: 0 }}
      />
    </TouchableOpacity>
  );

  if (loading) {
    return (
      <View style={[styles.container, styles.centerContent]}>
        <ActivityIndicator size="large" color={THEME.secondary} />
      </View>
    );
  }

  if (!order) {
    return (
      <View style={styles.container}>
        <SystemStatusBar style="light" backgroundColor="transparent" translucent />
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 120, borderBottomLeftRadius: 24, borderBottomRightRadius: 24, backgroundColor: THEME.primary }} />
        <View style={styles.header}>
          {backButton}
          <View style={styles.headerCenter} />
          <View style={styles.headerRight} />
        </View>
        <View style={[styles.centerContent, { flex: 1, padding: 24, marginTop: 40 }]}>
          <MaterialCommunityIcons name="clipboard-alert-outline" size={56} color={THEME.textSecondary} style={{ opacity: 0.6 }} />
          <Text style={styles.notFoundTitle}>{t.notFound}</Text>
          {loadError ? <Text style={styles.notFoundText}>{loadError}</Text> : null}
          <Button
            mode="contained"
            onPress={fetchOrderDetails}
            style={{ marginTop: 20, borderRadius: 14 }}
            contentStyle={{ height: 48, paddingHorizontal: 16 }}
            buttonColor={THEME.primary}
          >
            {t.retry}
          </Button>
        </View>
      </View>
    );
  }

  const canAct = ACTIONABLE_STATUSES.includes(String(order.status));
  // A paid online order has no refund path from the app, so it cannot be rejected here.
  const paidOnline = order.payment_status === 'paid' && isOnlinePaymentMethod(order.payment_method);
  const orderAddress = addressText(order.delivery_address);
  const shownAddress = orderAddress.length > 5
    ? orderAddress
    : (addressText(order.buyer?.business_details?.address) || orderAddress || t.noAddress);

  const getSubtotal = () => order.items
    .filter(item => !item.outOfStock)
    .reduce((total, item) => total + (item.quantity * item.price), 0);

  const getDeliveryFee = () => typeof order.delivery_fee === 'number' ? order.delivery_fee : 0;

  const getTotal = () => getSubtotal() + getDeliveryFee();

  return (
    <View style={styles.container}>
      <SystemStatusBar style="light" backgroundColor="transparent" translucent />

      {/* Light Orange Gradient Background */}
      <LinearGradient
        colors={['#FFF3E0', '#FFFFFF', '#FFF8E1']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFillObject}
      />

      {/* Decorative Gradient Background for Header */}
      <View style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 120, borderBottomLeftRadius: 24, borderBottomRightRadius: 24, backgroundColor: THEME.primary, overflow: 'hidden' }}>
        <LinearGradient
          colors={[THEME.primary, '#003366']}
          style={StyleSheet.absoluteFillObject}
        />
        {/* Subtle decorative circles */}
        <View style={{ position: 'absolute', top: -50, right: -50, width: 200, height: 200, borderRadius: 100, backgroundColor: 'rgba(255,255,255,0.05)' }} />
        <View style={{ position: 'absolute', bottom: -20, left: -20, width: 100, height: 100, borderRadius: 50, backgroundColor: 'rgba(255,255,255,0.05)' }} />
      </View>

      {/* Header */}
      <View style={styles.header}>
        {backButton}
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>Order #{order.order_number}</Text>
          <Text style={styles.headerTime}>
            {order.created_at ? new Date(order.created_at).toLocaleString() : ''}
          </Text>
        </View>
        <View style={styles.headerRight}>
          {/* Placeholder for potential actions like print/share */}
        </View>
      </View>

      <ScrollView style={styles.scrollView} contentContainerStyle={styles.scrollContent}>

        {/* Status Section */}
        <View style={styles.statusSection}>
          <StatusBadge status={order.status} />
          <View style={{ flex: 1 }} />
          <Text style={styles.paymentStatus}>
            {t.payment}: {translateNow(paymentLabel(order.payment_method, order.payment_status))}
          </Text>
        </View>

        {/* Buyer Card */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <MaterialCommunityIcons name="storefront-outline" size={20} color={THEME.textSecondary} />
            <Text style={styles.cardTitle}>{t.buyerDetails}</Text>
          </View>
          <View style={styles.buyerContent}>
            <Text style={styles.buyerName}>
              {typeof order.buyer?.business_details?.shopName === 'string' && order.buyer.business_details.shopName.trim()
                ? order.buyer.business_details.shopName
                : t.shop}
            </Text>
            <View style={styles.addressRow}>
              <MaterialCommunityIcons name="map-marker-outline" size={16} color={THEME.textSecondary} />
              <Text style={styles.addressText} numberOfLines={2}>
                {shownAddress}
              </Text>
            </View>
          </View>
        </View>

        {/* Items Section */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <MaterialCommunityIcons name="basket-outline" size={20} color={THEME.textSecondary} />
            <Text style={styles.cardTitle}>{t.items} ({order.items?.length || 0})</Text>
          </View>

          <View style={styles.itemsList}>
            {order.items.map((item, index) => (
              <React.Fragment key={index}>
                <OrderItem
                  item={item}
                  isPending={canAct}
                  disabled={acting}
                  onMarkOutOfStock={() => confirmOutOfStock(index)}
                />
                {index < order.items.length - 1 && <Divider style={styles.itemDivider} />}
              </React.Fragment>
            ))}
          </View>
        </View>

        {/* Out of Stock Section */}
        {order.out_of_stock_items && order.out_of_stock_items.length > 0 && (
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <MaterialCommunityIcons name="close-circle-outline" size={20} color={THEME.error} />
              <Text style={[styles.cardTitle, { color: THEME.error }]}>{t.outOfStockItems}</Text>
            </View>
            <View style={styles.itemsList}>
              {order.out_of_stock_items.map((item, index) => (
                <View key={'oos-' + index} style={[styles.itemRow, { opacity: 0.6 }]}>
                  <Text style={[styles.itemName, { textDecorationLine: 'line-through' }]}>
                    {typeof item?.name === 'string' ? item.name : 'Product'}
                  </Text>
                  <View style={{ flex: 1 }} />
                  <Chip style={{ backgroundColor: '#FEE' }} textStyle={{ color: THEME.error, fontSize: 10 }}>{t.removed}</Chip>
                </View>
              ))}
            </View>
          </View>
        )}

        {/* Financial Summary */}
        <View style={styles.card}>
          <View style={[styles.summaryRow, { marginTop: 0 }]}>
            <Text style={styles.summaryLabel}>{t.subtotal}</Text>
            <Text style={styles.summaryValue}>₹{getSubtotal().toFixed(2)}</Text>
          </View>
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>{t.deliveryFee}</Text>
            <Text style={styles.summaryValue}>₹{getDeliveryFee().toFixed(2)}</Text>
          </View>
          <Divider style={styles.summaryDivider} />
          <View style={styles.summaryRow}>
            <Text style={styles.totalLabel}>{t.totalAmount}</Text>
            <Text style={styles.totalValue}>₹{getTotal().toFixed(2)}</Text>
          </View>
        </View>

        {/* Bottom Space for FAB/Actions */}
        <View style={{ height: 160 }} />
      </ScrollView>

      {/* Floating Action Bar */}
      {canAct && (
        <View style={styles.actionBar}>
          {!paidOnline && (
            <Button
              mode="outlined"
              onPress={confirmReject}
              disabled={acting}
              style={[styles.actionBtn, styles.rejectBtn]}
              contentStyle={{ height: 50 }}
              labelStyle={{ color: THEME.error, fontWeight: '700', fontSize: 16 }}
            >
              {t.reject}
            </Button>
          )}
          <Button
            mode="contained"
            onPress={() => runSellerAction('accept')}
            loading={acting}
            disabled={acting}
            style={[styles.actionBtn, styles.acceptBtn]}
            contentStyle={{ height: 50 }}
            labelStyle={{ color: '#FFFFFF', fontWeight: '700', fontSize: 16 }}
          >
            {t.acceptOrder}
          </Button>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.background,
  },
  centerContent: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  notFoundTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: THEME.textPrimary,
    marginTop: 16,
    textAlign: 'center',
  },
  notFoundText: {
    fontSize: 14,
    color: THEME.textSecondary,
    marginTop: 8,
    textAlign: 'center',
  },
  // Header
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: Platform.OS === 'android' ? 12 : 0,
    paddingBottom: 20,
    paddingHorizontal: 16,
    backgroundColor: 'transparent',
  },
  backButton: {
    margin: 0,
  },
  headerCenter: {
    flex: 1,
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  headerTime: {
    fontSize: 12,
    color: 'rgba(255, 255, 255, 0.8)',
    marginTop: 2,
  },
  headerRight: {
    width: 40,
  },

  // Content
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
  },

  // Status Section
  statusSection: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 20,
    paddingHorizontal: 4,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    gap: 6,
  },
  statusText: {
    fontSize: 13,
    fontWeight: '700',
  },
  paymentStatus: {
    fontSize: 12,
    color: THEME.textSecondary,
    fontWeight: '600',
  },

  // Cards
  card: {
    backgroundColor: THEME.card,
    borderRadius: 20,
    padding: 20,
    marginBottom: 16,
    shadowColor: THEME.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.04,
    shadowRadius: 10,
    elevation: 2, // Low elevation for minimalist feel
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
    gap: 8,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: THEME.textPrimary,
  },

  // Buyer Info
  buyerContent: {
    paddingLeft: 4,
  },
  buyerName: {
    fontSize: 18,
    fontWeight: '700',
    color: THEME.textPrimary,
    marginBottom: 8,
  },
  addressRow: {
    flexDirection: 'row',
    gap: 8,
    marginRight: 16,
  },
  addressText: {
    flex: 1,
    fontSize: 14,
    color: THEME.textSecondary,
    lineHeight: 20,
  },

  // Order Items
  itemsList: {

  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
  },
  itemOutOfStock: {
    opacity: 0.8,
  },
  itemDivider: {
    backgroundColor: THEME.inputBackground,
    height: 1,
  },
  itemIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  itemInfo: {
    flex: 1,
    justifyContent: 'center',
  },
  itemName: {
    fontSize: 15,
    fontWeight: '600',
    color: THEME.textPrimary,
    marginBottom: 4,
  },
  itemMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  itemPrice: {
    fontSize: 13,
    color: THEME.textSecondary,
  },
  itemQuantity: {
    fontSize: 13,
    color: THEME.textPrimary,
    fontWeight: '600',
    backgroundColor: THEME.inputBackground,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  itemTotalContainer: {
    alignItems: 'flex-end',
    minWidth: 70,
  },
  itemTotal: {
    fontSize: 15,
    fontWeight: '700',
    color: THEME.primary,
  },
  outOfStockLabel: {
    fontSize: 10,
    color: THEME.error,
    fontWeight: '600',
    marginTop: 2,
  },
  removeButton: {
    margin: 0,
    marginRight: -12,
  },

  // Financial Summary
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  summaryLabel: {
    fontSize: 14,
    color: THEME.textSecondary,
  },
  summaryValue: {
    fontSize: 14,
    fontWeight: '600',
    color: THEME.textPrimary,
  },
  summaryDivider: {
    backgroundColor: THEME.divider,
    marginVertical: 12,
  },
  totalLabel: {
    fontSize: 16,
    fontWeight: '700',
    color: THEME.textPrimary,
  },
  totalValue: {
    fontSize: 20,
    fontWeight: '800',
    color: THEME.secondary,
  },

  // Actions Bar
  actionBar: {
    position: 'absolute',
    bottom: 90, // Lifted above Bottom Navigation
    left: 16,
    right: 16,
    backgroundColor: THEME.card,
    flexDirection: 'row',
    padding: 16,
    borderRadius: 24,
    gap: 16,
    shadowColor: THEME.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 10,
    elevation: 8,
  },
  actionBtn: {
    flex: 1,
    borderRadius: 14,
  },
  rejectBtn: {
    borderColor: THEME.error,
    borderWidth: 2,
  },
  acceptBtn: {
  }
});
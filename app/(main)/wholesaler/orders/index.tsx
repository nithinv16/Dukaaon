import React, { useState, useEffect } from 'react';
import { View, StyleSheet, FlatList, RefreshControl, ActivityIndicator, Platform, ScrollView, TouchableOpacity, Alert } from 'react-native';
import { Text, Card, Button, IconButton, Searchbar, Portal, Snackbar, SegmentedButtons } from 'react-native-paper';
import { useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { SystemStatusBar } from '../../../../components/SystemStatusBar';
import { supabase } from '../../../../services/supabase/supabase';
import { useAuthStore } from '../../../../store/auth';
import { Order } from '../../../../types/orders';
import { useInstantTranslation } from '../../../../hooks/useInstantTranslation';
import { orderStatusLabel, isOnlinePaymentMethod } from '../../../../constants/orderStatus';
import { userFacingError, translateNow } from '../../../../utils/userFacingError';
import { MaterialCommunityIcons } from '@expo/vector-icons';

type FilterStatus = 'all' | 'pending' | 'confirmed' | 'shipped' | 'delivered' | 'cancelled';

// Each tab covers every status code that means the same thing to a seller
// (orders_status_check allows all of these).
const STATUS_GROUPS: Record<Exclude<FilterStatus, 'all'>, string[]> = {
  pending: ['pending', 'placed'],
  confirmed: ['confirmed', 'accepted', 'processing'],
  shipped: ['picked_up', 'in_transit', 'out_for_delivery', 'shipped'],
  delivered: ['delivered', 'completed'],
  cancelled: ['cancelled', 'rejected'],
};
// Cart COD orders start 'pending', Checkout orders start 'placed'.
const ACTIONABLE_STATUSES = ['pending', 'placed'];

// orders.status / payment_status are wider than the shared Order type, and
// delivery_address is jsonb (a string, or an object such as {}).
type SellerOrder = Omit<Order, 'status' | 'payment_status' | 'delivery_address'> & {
  status: string;
  payment_status?: string | null;
  delivery_address?: unknown;
};

const isActionable = (order: SellerOrder) => ACTIONABLE_STATUSES.includes(String(order.status));
// A paid online order has no refund path from the app, so it cannot be rejected here.
const isPaidOnline = (order: SellerOrder) =>
  order.payment_status === 'paid' && isOnlinePaymentMethod(order.payment_method);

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
const orderAddress = (order: SellerOrder): string => {
  const fromOrder = addressText(order.delivery_address);
  if (fromOrder.length > 5) return fromOrder;
  return addressText(order.buyer?.business_details?.address) || fromOrder;
};

// In-app notices for the buyer. The insert is allowed by RLS (policy
// notifications_seller_all: seller_id = auth.uid(), and seller_id defaults to
// auth.uid()), but it stays OFF for now: store/notifications.ts reads every
// row without a user_id filter and the "Authenticated users can read all
// notifications" policy is USING (true), so every retailer would see these.
// Turn on once the retailer list filters by user_id.
// store/notifications.ts now reads only the signed-in user's rows, so a notice
// written for the buyer is seen by that buyer only.
const NOTIFY_BUYER_ENABLED = true;
type BuyerNotice = 'confirmed' | 'rejected';
const notifyBuyer = async (order: SellerOrder, kind: BuyerNotice) => {
  if (!NOTIFY_BUYER_ENABLED || !order.user_id) return;
  try {
    const ref = typeof order.order_number === 'string' && order.order_number ? ` #${order.order_number}` : '';
    const content = kind === 'confirmed'
      ? { title: 'Order confirmed', message: `Your order${ref} was confirmed by the seller.` }
      : { title: 'Order rejected', message: `The seller could not take your order${ref}.` };
    const { error } = await supabase.from('notifications').insert({
      user_id: order.user_id,
      title: content.title,
      message: content.message,
      type: 'order_update',
      category: 'order',
      reference_type: 'order',
      reference_id: order.id,
      data: { order_id: order.id, order_number: order.order_number ?? null, status: kind },
    });
    if (error) console.warn('notifyBuyer failed:', error.message);
  } catch (e) {
    console.warn('notifyBuyer failed:', e);
  }
};

const TEXTS = {
  orders: 'Orders',
  searchOrders: 'Search orders',
  all: 'All',
  pending: 'Pending',
  confirmed: 'Confirmed',
  shipped: 'Shipped',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  accept: 'Accept',
  reject: 'Reject',
  viewDetails: 'View Details',
  items: 'Items',
  totalAmount: 'Total Amount',
  noOrders: 'No orders found',
  noOrdersHint: 'New orders will appear here',
  shop: 'Shop',
  noAddress: 'No address available',
  cancel: 'Cancel',
  rejectTitle: 'Reject this order?',
  rejectBody: 'The shop will be told that you rejected this order. This cannot be undone.',
  rejectOrder: 'Reject order',
};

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
      <MaterialCommunityIcons name={icon} size={14} color={color} />
      <Text style={[styles.statusText, { color: color }]}>
        {translateNow(orderStatusLabel(code))}
      </Text>
    </View>
  );
};

export default function OrderManagement() {
  const { t } = useInstantTranslation(TEXTS);
  const router = useRouter();
  const user = useAuthStore((state) => state.user);
  const [orders, setOrders] = useState<SellerOrder[]>([]);
  // Start in the loading state: starting false showed "No orders found" for a
  // moment before the first fetch began.
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filterStatus, setFilterStatus] = useState<FilterStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [snackbarVisible, setSnackbarVisible] = useState(false);
  const [snackbarMessage, setSnackbarMessage] = useState('');
  // Order currently being accepted/rejected, to block double taps.
  const [actingOrderId, setActingOrderId] = useState<string | null>(null);

  const showMessage = (message: string) => {
    setSnackbarMessage(message);
    setSnackbarVisible(true);
  };

  useEffect(() => {
    // CRITICAL: Don't fetch until we have a valid user ID
    if (!user?.id) {
      console.log('OrderManagement: Waiting for user ID before fetching orders');
      return;
    }

    console.log('OrderManagement: Starting fetch with user ID:', user.id);
    fetchOrders();

    // Update the subscription to handle empty results
    const subscription = supabase
      .channel('orders')
      .on(
        'postgres_changes',
        {
          event: '*',  // Listen to all changes
          schema: 'public',
          table: 'orders',
          filter: `seller_id=eq.${user.id}`,
        },
        (payload) => {
          console.log('Subscription payload:', payload);

          // Handle different types of changes
          switch (payload.eventType) {
            case 'INSERT': {
              const row: any = payload.new;
              const method = String(row?.payment_method ?? 'cod').toLowerCase().trim();
              // Unpaid online orders appear once payment_status becomes 'paid' (UPDATE below).
              if (!['cod', 'cash', 'credit'].includes(method) && row?.payment_status !== 'paid') break;
              setOrders(current => [row as SellerOrder, ...current]);
              showMessage(translateNow('New order received'));
              break;
            }
            case 'UPDATE':
              // An online order that was just paid becomes visible now.
              if ((payload.new as any)?.payment_status === 'paid' && (payload.old as any)?.payment_status !== 'paid') {
                setOrders(current =>
                  current.some(o => o.id === (payload.new as any).id) ? current : [payload.new as SellerOrder, ...current]
                );
              }
              setOrders(current =>
                current.map(order =>
                  order.id === payload.new.id
                    ? { ...order, ...payload.new }
                    : order
                )
              );
              break;
            default:
              // Refresh orders for other changes
              fetchOrders();
          }
        }
      )
      .subscribe((status) => {
        console.log('Subscription status:', status);
      });

    // Cleanup subscription
    return () => {
      subscription.unsubscribe();
    };
  }, [user?.id]);

  const fetchOrders = async (statusOverride?: FilterStatus) => {
    try {
      setLoading(true);
      console.log('fetchOrders: Fetching orders for user:', user?.id);
      const currentStatus = statusOverride ?? filterStatus;

      let query = supabase
        .from('orders')
        .select('*')
        .eq('seller_id', user?.id)
        .order('created_at', { ascending: false }); // Sort by latest first

      if (currentStatus !== 'all') {
        query = query.in('status', STATUS_GROUPS[currentStatus]);
      }

      const { data: ordersData, error } = await query;
      if (error) {
        console.error('fetchOrders: Supabase error:', error);
        throw error;
      }

      console.log('fetchOrders: Fetched', ordersData?.length || 0, 'orders');
      // Online orders exist before the buyer pays (the row is created before
      // Razorpay opens). The seller should only see them once paid; abandoned
      // ones are cancelled or removed by the server's cleanup.
      const PAY_LATER = ['cod', 'cash', 'credit'];
      const visibleOrders = (ordersData || []).filter((o: any) => {
        const method = String(o.payment_method ?? 'cod').toLowerCase().trim();
        return PAY_LATER.includes(method) || o.payment_status === 'paid';
      });

      // Fetch buyer details for each order separately
      if (visibleOrders.length > 0) {
        const ordersWithBuyers = await Promise.all(
          visibleOrders.map(async (order: any) => {
            try {
              const { data: buyerData, error: buyerError } = await supabase
                .from('profiles')
                .select('id, business_details')
                .eq('id', order.user_id)
                .single();

              if (buyerError) {
                console.log('Could not fetch buyer for order:', order.id);
              }

              return {
                ...order,
                buyer: buyerData || null
              };
            } catch (err) {
              console.log('Error fetching buyer:', err);
              return {
                ...order,
                buyer: null
              };
            }
          })
        );

        setOrders(ordersWithBuyers);
      } else {
        setOrders([]);
      }
    } catch (error) {
      console.warn('Error fetching orders:', error);
      showMessage(userFacingError(error, 'Could not load orders. Pull down to try again.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const handleRefresh = () => {
    setRefreshing(true);
    fetchOrders();
  };

  // Accept or reject. Only changes the order while it is still actionable
  // (the buyer may have cancelled or edited it after this list loaded).
  const runSellerAction = async (order: SellerOrder, action: 'accept' | 'reject') => {
    if (actingOrderId || !user?.id) return;
    setActingOrderId(order.id);
    const now = new Date().toISOString();
    const changes = action === 'accept'
      ? { status: 'confirmed', updated_at: now }
      : { status: 'rejected', cancellation_reason: 'Rejected by seller', updated_at: now };
    try {
      const { data, error } = await supabase
        .from('orders')
        .update(changes)
        .eq('id', order.id)
        .eq('seller_id', user.id)
        .in('status', ACTIONABLE_STATUSES)
        .select('id');

      if (error) throw error;

      if (!data || data.length === 0) {
        showMessage(translateNow('This order was already cancelled or changed. Refreshing.'));
        fetchOrders();
        return;
      }

      setOrders(current =>
        current.map(o => (o.id === order.id ? { ...o, ...changes } : o))
      );
      showMessage(translateNow(action === 'accept' ? 'Order accepted' : 'Order rejected'));
      notifyBuyer(order, action === 'accept' ? 'confirmed' : 'rejected');
      fetchOrders();
    } catch (error) {
      console.warn('Error updating order status:', error);
      showMessage(userFacingError(error, 'Could not update the order. Please try again.'));
    } finally {
      setActingOrderId(null);
    }
  };

  const confirmReject = (order: SellerOrder) => {
    Alert.alert(t.rejectTitle, t.rejectBody, [
      { text: t.cancel, style: 'cancel' },
      { text: t.rejectOrder, style: 'destructive', onPress: () => runSellerAction(order, 'reject') },
    ]);
  };

  const handleViewDetails = (orderId: string) => {
    router.push(`/wholesaler/orders/details?id=${orderId}`);
  };

  const renderOrder = ({ item: order }: { item: SellerOrder }) => (
    <Card style={styles.orderCard}>
      <Card.Content style={styles.cardContent}>
        <View style={styles.orderHeader}>
          <View style={styles.orderIdContainer}>
            <Text style={styles.orderId}>Order #{typeof order?.order_number === 'string' ? order.order_number : ''}</Text>
            <Text style={styles.date}>
              {order?.created_at ? new Date(order.created_at).toLocaleDateString() : ''}
            </Text>
          </View>
          <StatusBadge status={order.status} />
        </View>

        <View style={styles.buyerInfoContainer}>
          <View style={styles.buyerIcon}>
            <MaterialCommunityIcons name="storefront-outline" size={20} color={THEME.textSecondary} />
          </View>
          <View style={styles.buyerDetails}>
            <Text style={styles.shopName} numberOfLines={1}>
              {typeof order?.buyer?.business_details?.shopName === 'string' && order.buyer.business_details.shopName.trim()
                ? order.buyer.business_details.shopName
                : t.shop}
            </Text>
            <Text style={styles.address} numberOfLines={1}>
              {orderAddress(order) || t.noAddress}
            </Text>
          </View>
        </View>

        <View style={styles.divider} />

        <View style={styles.orderDetails}>
          <View style={styles.detailItem}>
            <Text style={styles.detailLabel}>{t.items}</Text>
            <Text style={styles.detailValue}>{Array.isArray(order?.items) ? order.items.length : 0}</Text>
          </View>
          <View style={styles.detailItem}>
            <Text style={styles.detailLabel}>{t.totalAmount}</Text>
            <Text style={styles.detailValueHighlight}>₹{(Number(order?.total_amount) || 0).toFixed(2)}</Text>
          </View>
        </View>

        <View style={styles.actionButtons}>
          {isActionable(order) ? (
            <>
              {!isPaidOnline(order) && (
                <Button
                  mode="outlined"
                  onPress={() => confirmReject(order)}
                  disabled={actingOrderId !== null}
                  style={styles.rejectButton}
                  labelStyle={styles.rejectButtonLabel}
                >
                  {t.reject}
                </Button>
              )}
              <Button
                mode="contained"
                onPress={() => runSellerAction(order, 'accept')}
                loading={actingOrderId === order.id}
                disabled={actingOrderId !== null}
                style={styles.acceptButton}
                labelStyle={styles.acceptButtonLabel}
              >
                {t.accept}
              </Button>
            </>
          ) : (
            <Button
              mode="outlined"
              onPress={() => handleViewDetails(order.id)}
              style={styles.viewDetailsButton}
              labelStyle={styles.viewDetailsLabel}
              icon="arrow-right"
              contentStyle={{ flexDirection: 'row-reverse' }}
            >
              {t.viewDetails}
            </Button>
          )}
        </View>
      </Card.Content>
    </Card>
  );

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

      <View style={styles.header}>
        <View style={styles.headerRow}>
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
          >
            <IconButton
              icon="arrow-left"
              size={24}
              iconColor="#FFFFFF"
              onPress={() => router.back()}
              style={{ margin: 0 }}
            />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>{t.orders}</Text>
          <View style={{ width: 40 }} />
        </View>

        <Searchbar
          placeholder={t.searchOrders}
          onChangeText={setSearchQuery}
          value={searchQuery}
          style={styles.searchBar}
          inputStyle={styles.searchInput}
          iconColor={THEME.textSecondary}
          placeholderTextColor={THEME.textSecondary}
        />

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filtersContainer}>
          <SegmentedButtons
            value={filterStatus}
            onValueChange={(value) => {
              const newStatus = value as FilterStatus;
              setFilterStatus(newStatus);
              fetchOrders(newStatus);
            }}
            buttons={[
              { value: 'all', label: t.all },
              { value: 'pending', label: t.pending },
              { value: 'confirmed', label: t.confirmed },
              { value: 'shipped', label: t.shipped },
              { value: 'delivered', label: t.delivered },
              { value: 'cancelled', label: t.cancelled },
            ]}
            style={styles.segmentedButtons}
            density="small"
            theme={{ colors: { secondaryContainer: THEME.secondary, onSecondaryContainer: '#FFF', outline: THEME.divider } }}
          />
        </ScrollView>
      </View>

      {loading ? (
        <View style={styles.centerContent}>
          <ActivityIndicator size="large" color={THEME.secondary} />
        </View>
      ) : orders.length === 0 ? (
        <View style={styles.centerContent}>
          <MaterialCommunityIcons name="clipboard-text-outline" size={64} color={THEME.textSecondary} style={{ opacity: 0.5 }} />
          <Text style={styles.emptyTitle}>{t.noOrders}</Text>
          <Text style={styles.emptyText}>
            {t.noOrdersHint}
          </Text>
        </View>
      ) : (
        <FlatList
          data={orders.filter(order => {
            const query = searchQuery.trim().toLowerCase();
            if (!query) return true;
            const shopName = order.buyer?.business_details?.shopName;
            return [
              typeof order.order_number === 'string' ? order.order_number : '',
              orderAddress(order),
              typeof shopName === 'string' ? shopName : '',
            ].some(text => text.toLowerCase().includes(query));
          })}
          renderItem={renderOrder}
          keyExtractor={item => item.id}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              colors={[THEME.secondary]}
            />
          }
        />
      )}

      <Portal>
        <Snackbar
          visible={snackbarVisible}
          onDismiss={() => setSnackbarVisible(false)}
          duration={3000}
          style={{ backgroundColor: THEME.primary }}
        >
          {snackbarMessage}
        </Snackbar>
      </Portal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.background,
  },
  centerContent: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  // Header
  header: {
    backgroundColor: 'transparent',
    paddingBottom: 8,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 12 : 0,
    marginBottom: 12,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  backButton: {
    margin: 0,
  },
  searchBar: {
    marginHorizontal: 16,
    marginVertical: 12,
    elevation: 2,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    height: 48,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
  },
  searchInput: {
    fontSize: 14,
    minHeight: 0,
    color: THEME.textPrimary,
  },
  filtersContainer: {
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  segmentedButtons: {
    minWidth: 560, // Force scrollable width (six tabs)
    backgroundColor: THEME.card,
  },

  // List
  list: {
    padding: 16,
    paddingTop: 8,
  },
  orderCard: {
    backgroundColor: THEME.card,
    borderRadius: 20,
    marginBottom: 16,
    shadowColor: "#2B3674",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.04,
    shadowRadius: 10,
    elevation: 2,
  },
  cardContent: {
    padding: 16,
  },

  // Order Header
  orderHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  orderIdContainer: {
    flex: 1,
  },
  orderId: {
    fontSize: 16,
    fontWeight: '700',
    color: THEME.textPrimary,
  },
  date: {
    fontSize: 12,
    color: THEME.textSecondary,
    marginTop: 2,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    gap: 4,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '700',
  },

  // Buyer Info
  buyerInfoContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.card,
    padding: 12,
    borderRadius: 12,
  },
  buyerIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: THEME.inputBackground,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  buyerDetails: {
    flex: 1,
  },
  shopName: {
    fontSize: 14,
    fontWeight: '600',
    color: THEME.textPrimary,
    marginBottom: 2,
  },
  address: {
    fontSize: 12,
    color: THEME.textSecondary,
  },

  divider: {
    height: 1,
    backgroundColor: THEME.divider,
    marginVertical: 12,
  },

  // Order Details
  orderDetails: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  detailItem: {

  },
  detailLabel: {
    fontSize: 12,
    color: THEME.textSecondary,
    marginBottom: 2,
  },
  detailValue: {
    fontSize: 16,
    fontWeight: '600',
    color: THEME.textPrimary,
  },
  detailValueHighlight: {
    fontSize: 18,
    fontWeight: '700',
    color: THEME.secondary,
  },

  // Actions
  actionButtons: {
    flexDirection: 'row',
    gap: 12,
  },
  rejectButton: {
    flex: 1,
    borderColor: THEME.error,
    borderWidth: 1.5,
  },
  rejectButtonLabel: {
    color: THEME.error,
    fontWeight: '600',
  },
  acceptButton: {
    flex: 1,
    backgroundColor: THEME.success,
  },
  acceptButtonLabel: {
    color: '#FFF',
    fontWeight: '600',
  },
  viewDetailsButton: {
    flex: 1,
    borderColor: THEME.divider,
  },
  viewDetailsLabel: {
    color: THEME.textPrimary,
  },

  // Empty State
  emptyTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: THEME.textPrimary,
    marginTop: 16,
  },
  emptyText: {
    fontSize: 14,
    color: THEME.textSecondary,
    marginTop: 8,
  }
});

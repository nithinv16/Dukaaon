import React, { useState, useEffect, useCallback } from 'react';
import { View, StyleSheet, ScrollView, Pressable, ActivityIndicator, Image, Text } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
// (main)/_layout already pads this route by the safe-area insets (it is not
// one of its full-screen paths), so the screen adds no inset of its own.
import { SystemStatusBar } from '../../../components/SystemStatusBar';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { getOrderById } from '../../../services/supabase/supabase';
import { useLanguage } from '../../../contexts/LanguageContext';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { callNumber, callSupport, whatsappSupport } from '../../../constants/support';
import { userFacingError, withTimeout } from '../../../utils/userFacingError';
import { OrderStatusBadge, PaymentBadge, orderDisplayStatus } from '../../../components/orders/OrderBadges';
import { CancelOrderDialog, canCancelOrder, canEditOrder } from '../../../components/orders/CancelOrderDialog';
import { useFocusEffect } from '@react-navigation/native';
import { orderAgain } from '../../../components/orders/reorder';
import { formatOrderDate, formatRupees, orderPayableTotal } from '../../../components/orders/orderFormat';
import { orderStatusLabel } from '../../../constants/orderStatus';
import { translateNow } from '../../../utils/userFacingError';
import { warningHaptic } from '../../../utils/haptics';
import { parsePackSize, PackSize } from '../../../utils/packSize';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import { Pictogram, pictogramFor } from '../../../components/shopfront/Pictogram';
import { MIN_TOUCH, RADIUS, SF, SPACE, TYPE } from '../../../constants/shopfront';

// Space under the content so the last action clears the floating bottom nav.
const NAV_CLEARANCE = 120;

const LOAD_TIMEOUT_MS = 15000;

interface Order {
  id: string;
  order_number?: string | number;
  status?: string;
  created_at?: string;
  delivery_address?: string | object;
  payment_method?: string;
  payment_status?: string;
  master_order_id?: string | null;
  total_amount?: number;
  retailer?: {
    name?: string;
    address?: string;
    location?: string;
    latitude?: number;
    longitude?: number;
  };
  seller?: {
    id?: string;
    name?: string;
    address?: string;
    phone?: string;
  };
  multipleSellers?: boolean;
  allSellers?: Array<{
    id?: string;
    name?: string;
    address?: string;
    phone?: string;
  }>;
  tracking_number?: string;
  estimated_delivery?: string;
  delivery_fee?: number;
  items?: Array<{
    id?: string | number;
    product_id?: string;
    name?: string;
    quantity?: number;
    price?: number;
    unit?: string;
    image_url?: string;
    imageUrl?: string;
    /** Set by the seller when they could not supply this line. */
    outOfStock?: boolean;
  }>;
}

const TEXTS = {
  orderDetails: 'Order details',
  orderLabel: 'Order',
  seller: 'Seller',
  items: 'Items',
  callSeller: 'Call seller',
  deliveryAddress: 'Delivery address',
  expectedDelivery: 'Expected delivery',
  subtotal: 'Subtotal',
  deliveryFee: 'Delivery fee',
  free: 'Free',
  total: 'Total',
  tracking: 'Tracking number',
  needHelp: 'Need help with this order?',
  whatsappHelp: 'WhatsApp help',
  helpMessage: 'Hello, I need help with my Dukaaon order #{number}',
  callSupport: 'Call support',
  orderAgain: 'Order again',
  adding: 'Adding…',
  cancelOrder: 'Cancel order',
  editOrder: 'Edit order',
  tryAgain: 'Try again',
  errorTitle: 'Something went wrong',
  goBack: 'Go back',
  thanks: 'Thank you for shopping with DukaaOn!',
  outOfStock: 'Out of stock',
};

const ADDRESS_UNAVAILABLE = 'Address unavailable';

/** Lines the retailer is charged for (the seller has not marked them out of stock). */
function inStockItems(order: Order): NonNullable<Order['items']> {
  return (order.items || []).filter((item) => item.outOfStock !== true);
}

/** Readable delivery address, or '' when there is none. */
function deliveryAddressText(order: Order): string {
  const formatted = order.retailer?.address;
  if (formatted && formatted !== ADDRESS_UNAVAILABLE) return formatted;
  const raw = order.delivery_address;
  if (!raw) return '';
  if (typeof raw === 'string') return raw;
  const parts = ['address', 'street', 'area', 'city', 'state', 'pincode', 'postal_code']
    .map((key) => (raw as Record<string, unknown>)[key])
    .filter((value) => typeof value === 'string' && value.trim());
  return parts.join(', ');
}

export default function OrderDetails() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const id = typeof (params as any).id === 'string' ? (params as any).id : '';
  const { currentLanguage } = useLanguage();
  const { t } = useInstantTranslation(TEXTS);
  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cancelVisible, setCancelVisible] = useState(false);
  const [reordering, setReordering] = useState(false);

  const fetchOrderDetails = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      if (!id) throw new Error('Order ID is required');
      // getOrderById returns null for both "not found" and query errors.
      const orderData = await withTimeout(getOrderById(id as string), LOAD_TIMEOUT_MS);
      if (!orderData) throw new Error('Order not found');

      setOrder(orderData);
    } catch (err) {
      console.error('Error fetching order details:', err);
      setError(userFacingError(err, 'Could not load this order. Please try again.'));
      warningHaptic();
    } finally {
      setLoading(false);
    }
  }, [id]);

  // Reload whenever the screen comes back into view (e.g. after Edit order).
  useFocusEffect(
    useCallback(() => {
      fetchOrderDetails();
    }, [fetchOrderDetails])
  );

  const handleOrderAgain = async () => {
    if (!order || reordering) return;
    setReordering(true);
    try {
      await orderAgain(order.items as any[], router);
    } finally {
      setReordering(false);
    }
  };

  const handleHelp = () => {
    const number = order?.order_number ?? order?.id ?? '';
    // Prefilled in the retailer's language; the order number stays as is.
    // (If a translation lost the {number} slot, the number is added at the end.)
    const template = t.helpMessage.includes('{number}') ? t.helpMessage : `${t.helpMessage} #{number}`;
    whatsappSupport(template.replace('{number}', String(number)));
  };

  // Helper to safely render text
  const safeRender = (value: any, fallback = '') => {
    if (value === null || value === undefined) return fallback;
    if (typeof value === 'object') return '';
    return String(value);
  };

  const header = (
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
        {t.orderDetails}
      </DisplayText>
    </View>
  );

  if (loading) {
    return (
      <View style={styles.container}>
        <SystemStatusBar style="dark" />
        {header}
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={SF.awning} />
        </View>
      </View>
    );
  }

  if (error || !order) {
    return (
      <View style={styles.container}>
        <SystemStatusBar style="dark" />
        {header}
        <View style={styles.errorContainer}>
          <View style={styles.stateIcon}>
            <MaterialCommunityIcons name="alert-circle-outline" size={34} color={SF.awning} />
          </View>
          <DisplayText style={styles.stateTitle} accessibilityRole="header">
            {t.errorTitle}
          </DisplayText>
          <Text style={styles.stateBody}>
            {error || userFacingError(null, 'Could not load this order. Please try again.')}
          </Text>
          <PrimaryButton label={t.tryAgain} onPress={fetchOrderDetails} />
          <SecondaryButton label={t.goBack} onPress={() => router.back()} style={styles.fullWidth} />
        </View>
      </View>
    );
  }

  const dateText = formatOrderDate(order.created_at, currentLanguage, {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
  const expectedDelivery = formatOrderDate(order.estimated_delivery, currentLanguage, {
    weekday: 'short', day: 'numeric', month: 'short',
  });
  const address = deliveryAddressText(order);
  const sellerName = order.seller?.name && order.seller.name !== 'Unknown Seller' ? order.seller.name : t.seller;
  const showCancel = canCancelOrder(order);
  const showEdit = canEditOrder(order);

  return (
    <View style={styles.container}>
      <SystemStatusBar style="dark" />
      {header}

      <ScrollView contentContainerStyle={styles.contentContainer} showsVerticalScrollIndicator={false}>

        {/* 1. Status: order number, badges, step timeline */}
        <View style={styles.section}>
          <DisplayText style={styles.orderNumber}>{t.orderLabel} #{safeRender(order.order_number)}</DisplayText>
          {!!dateText && <Text style={styles.metaText}>{dateText}</Text>}
          <View style={styles.badgeRow}>
            <OrderStatusBadge order={order} />
            <PaymentBadge order={order} />
          </View>
          <StatusTimeline order={order} />
          {!!expectedDelivery && (
            <Text style={styles.expectedText}>
              {t.expectedDelivery}: {expectedDelivery}
            </Text>
          )}
          {!!order.tracking_number && (
            <View style={styles.trackingRow}>
              <MaterialCommunityIcons name="truck-fast-outline" size={20} color={SF.ink2} />
              <Text style={styles.trackingText}>{t.tracking}: {safeRender(order.tracking_number)}</Text>
            </View>
          )}
        </View>

        {/* 2. Delivery address */}
        {!!address && (
          <View style={[styles.section, styles.separated]}>
            <View style={styles.addressRow}>
              <View style={styles.pinWell}>
                <MaterialCommunityIcons name="map-marker-outline" size={24} color={SF.awning} />
              </View>
              <View style={styles.addressBody}>
                <Text style={styles.metaText}>{t.deliveryAddress}</Text>
                <Text style={styles.addressText}>{address}</Text>
              </View>
            </View>
          </View>
        )}

        {/* 3. Items, like the cart lines */}
        <View style={[styles.section, styles.separated]}>
          <DisplayText style={styles.sectionTitle} accessibilityRole="header">{t.items}</DisplayText>
          {order.items?.map((item, index) => {
            const quantity = Number(item.quantity) || 0;
            const price = Number(item.price) || 0;
            const total = quantity * price;
            const isLast = index === (order.items?.length ?? 0) - 1;
            // The seller could not supply this line: it is not charged, so it
            // is struck through and left out of the subtotal below.
            const outOfStock = item.outOfStock === true;

            return (
              <View key={index} style={[styles.itemRow, isLast && styles.itemRowLast]}>
                <ItemWell
                  name={safeRender(item.name)}
                  unit={safeRender(item.unit)}
                  imageUrl={item.image_url || item.imageUrl}
                />
                <View style={styles.itemDetails}>
                  <Text style={[styles.itemName, outOfStock && styles.struck]}>{safeRender(item.name)}</Text>
                  <Text style={[styles.itemUnit, outOfStock && styles.struck]}>
                    {quantity} × {formatRupees(price)}{item.unit ? ` / ${safeRender(item.unit)}` : ''}
                  </Text>
                  {outOfStock && <Text style={styles.outOfStockLabel}>{t.outOfStock}</Text>}
                </View>
                <DisplayText style={[styles.itemTotal, outOfStock && styles.struck]}>{formatRupees(total)}</DisplayText>
              </View>
            );
          })}
        </View>

        {/* 4. Bill summary, like the cart */}
        <View style={styles.bill}>
          <OrderPriceBreakdown order={order} labels={t} />
        </View>

        {/* 5. Seller and help */}
        <View style={[styles.section, styles.separated]}>
          {order.seller && (
            <View style={styles.sellerHead}>
              <Text style={styles.metaText}>{t.seller}</Text>
              <DisplayText style={styles.sellerName}>{sellerName}</DisplayText>
              {!!order.seller.address && (
                <Text style={styles.sellerAddress}>{order.seller.address}</Text>
              )}
            </View>
          )}
          <View style={styles.contactRow}>
            {!!order.seller?.phone && (
              <SecondaryButton
                icon="phone-outline"
                label={t.callSeller}
                onPress={() => callNumber(order.seller?.phone)}
                accessibilityHint={order.seller.phone}
                style={styles.contactButton}
              />
            )}
            <SecondaryButton
              icon="whatsapp"
              label={t.whatsappHelp}
              onPress={handleHelp}
              style={styles.contactButton}
            />
          </View>
          <View style={styles.helpRow}>
            <Text style={styles.helpTitle}>{t.needHelp}</Text>
            <Pressable
              onPress={() => callSupport()}
              style={styles.textButton}
              android_ripple={{ color: SF.cream2 }}
              accessibilityRole="button"
            >
              <Text style={styles.textButtonLabel}>{t.callSupport}</Text>
            </Pressable>
          </View>
        </View>

        {/* 6. Actions */}
        <View style={[styles.section, styles.separated, styles.actions]}>
          <PrimaryButton
            icon="replay"
            label={reordering ? t.adding : t.orderAgain}
            onPress={handleOrderAgain}
            busy={reordering}
          />
          {showEdit && (
            <Pressable
              onPress={() => router.push(`/(main)/orders/edit/${order.id}`)}
              style={styles.editButton}
              android_ripple={{ color: SF.cream2 }}
              accessibilityRole="button"
              accessibilityLabel={t.editOrder}
            >
              <MaterialCommunityIcons name="pencil-outline" size={20} color={SF.cocoa} />
              <Text style={styles.editButtonText}>{t.editOrder}</Text>
            </Pressable>
          )}
          {showCancel && (
            <Pressable
              onPress={() => setCancelVisible(true)}
              style={styles.cancelButton}
              android_ripple={{ color: SF.cream2 }}
              accessibilityRole="button"
            >
              <Text style={styles.cancelButtonText}>{t.cancelOrder}</Text>
            </Pressable>
          )}
        </View>

        {/* Footer Text */}
        <Text style={styles.footerNote}>{t.thanks}</Text>

      </ScrollView>

      <CancelOrderDialog
        order={order}
        visible={cancelVisible}
        onDismiss={() => setCancelVisible(false)}
        onCancelled={() => {
          setCancelVisible(false);
          setOrder(prev => (prev ? { ...prev, status: 'cancelled' } : prev));
        }}
      />
    </View>
  );
}

type IconName = React.ComponentProps<typeof MaterialCommunityIcons>['name'];

function PrimaryButton({ label, onPress, icon, busy = false }: { label: string; onPress: () => void; icon?: IconName; busy?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      style={[styles.primaryButton, busy && styles.buttonBusy]}
      android_ripple={{ color: SF.cream2 }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: busy, busy }}
    >
      {busy ? (
        <ActivityIndicator size="small" color={SF.paper} style={styles.buttonIcon} />
      ) : icon ? (
        <MaterialCommunityIcons name={icon} size={22} color={SF.paper} style={styles.buttonIcon} />
      ) : null}
      <DisplayText style={styles.primaryButtonLabel}>{label}</DisplayText>
    </Pressable>
  );
}

function SecondaryButton({
  label,
  onPress,
  icon,
  style,
  accessibilityHint,
}: {
  label: string;
  onPress: () => void;
  icon?: IconName;
  style?: object;
  accessibilityHint?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.secondaryButton, style]}
      android_ripple={{ color: SF.cream2 }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
    >
      {!!icon && <MaterialCommunityIcons name={icon} size={20} color={SF.cocoa} style={styles.buttonIcon} />}
      <Text style={styles.secondaryButtonLabel}>{label}</Text>
    </Pressable>
  );
}

const UNIT_LABEL: Record<PackSize['unit'], string> = { kg: 'kg', g: 'g', l: 'L', ml: 'ml', pcs: 'pcs' };

/** 52dp cream well: the product photo when it loads, else the pack size stacked, else a pictogram. */
function ItemWell({ name, unit, imageUrl }: { name: string; unit: string; imageUrl?: string }) {
  const [photo, setPhoto] = useState<'loading' | 'ok' | 'failed'>('loading');
  const hasPhoto = !!imageUrl && /^https?:\/\//.test(imageUrl) && photo !== 'failed';
  const pack = parsePackSize(name, unit);
  return (
    <View style={styles.itemWell} accessible={false} importantForAccessibility="no-hide-descendants">
      {(!hasPhoto || photo !== 'ok') &&
        (pack ? (
          <>
            <DisplayText style={styles.wellValue} numberOfLines={1}>{pack.value}</DisplayText>
            <DisplayText style={styles.wellUnit} numberOfLines={1}>{translateNow(UNIT_LABEL[pack.unit])}</DisplayText>
          </>
        ) : (
          <Pictogram name={pictogramFor(name)} size={30} />
        ))}
      {hasPhoto && (
        <Image
          source={{ uri: imageUrl as string }}
          style={[styles.wellPhoto, photo !== 'ok' && styles.wellPhotoHidden]}
          resizeMode="contain"
          onLoad={() => setPhoto('ok')}
          onError={() => setPhoto('failed')}
        />
      )}
    </View>
  );
}

// Timeline steps; 'placed' (checkout) is the same step as 'pending'.
const TIMELINE_STEPS = ['pending', 'confirmed', 'processing', 'shipped', 'delivered'];
const STOPPED_STATUSES = ['cancelled', 'rejected', 'failed', 'payment_failed'];

function timelineIndex(status: string): number {
  if (['confirmed', 'accepted'].includes(status)) return 1;
  if (['processing', 'ready', 'picked_up', 'preparing'].includes(status)) return 2;
  if (['shipped', 'in_transit', 'out_for_delivery'].includes(status)) return 3;
  if (['delivered', 'completed'].includes(status)) return 4;
  return 0;
}

/**
 * Vertical step timeline. Reached steps get an awning dot and line; the
 * current step is bold. State changes are colour only (no movement).
 */
function StatusTimeline({ order }: { order: Order }) {
  const status = (order.status || '').toLowerCase().trim();
  const stopped = STOPPED_STATUSES.includes(status);
  const current = stopped ? 1 : timelineIndex(status);
  const currentLabel = orderDisplayStatus(order).label;
  const steps = stopped
    ? [orderStatusLabel('placed'), orderStatusLabel(status)]
    : TIMELINE_STEPS.map((step, index) => (index === current ? currentLabel : orderStatusLabel(step)));

  return (
    <View style={styles.timeline}>
      {steps.map((label, index) => {
        const reached = index <= current;
        const isCurrent = index === current;
        const isLast = index === steps.length - 1;
        const stopStep = stopped && isCurrent;
        const dotColor = stopStep ? SF.danger : SF.awning;
        return (
          <View key={`${index}-${label}`} style={styles.step}>
            <View style={styles.stepRail}>
              <View
                style={[
                  styles.stepDot,
                  reached ? { backgroundColor: dotColor, borderColor: dotColor } : styles.stepDotTodo,
                ]}
              >
                {reached && (
                  <MaterialCommunityIcons name={stopStep ? 'close' : 'check'} size={16} color={SF.paper} />
                )}
              </View>
              {!isLast && (
                <View style={[styles.stepLine, { backgroundColor: index < current ? SF.awning : SF.line }]} />
              )}
            </View>
            <Text
              style={[
                styles.stepLabel,
                reached ? styles.stepLabelDone : styles.stepLabelTodo,
                isCurrent && styles.stepLabelCurrent,
                stopStep && styles.stepLabelStopped,
              ]}
            >
              {translateNow(label)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

function OrderPriceBreakdown({ order, labels }: { order: Order; labels: typeof TEXTS }) {
  // Out-of-stock lines are not charged. The seller lowers total_amount when
  // marking one; the in-stock lines also feed the fallback for rows without it.
  const total = orderPayableTotal({ ...order, items: inStockItems(order) });
  let deliveryFee = Number(order.delivery_fee);
  if (isNaN(deliveryFee)) deliveryFee = 0;
  // total_amount is the goods subtotal; delivery_fee is separate.
  const subtotal = total - deliveryFee;

  return (
    <View style={styles.priceContainer}>
      <View style={styles.priceRow}>
        <Text style={styles.priceLabel}>{labels.subtotal}</Text>
        <Text style={styles.priceValue}>{formatRupees(subtotal)}</Text>
      </View>
      <View style={styles.priceRow}>
        <Text style={styles.priceLabel}>{labels.deliveryFee}</Text>
        <Text style={styles.priceValue}>
          {deliveryFee > 0 ? formatRupees(deliveryFee) : labels.free}
        </Text>
      </View>

      <View style={styles.totalRow}>
        <DisplayText style={styles.totalLabel}>{labels.total}</DisplayText>
        <DisplayText style={styles.totalValue}>{formatRupees(total)}</DisplayText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  errorContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: SPACE.xl,
    gap: SPACE.md,
  },
  stateIcon: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: SF.cream,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: SPACE.xs,
  },
  stateTitle: {
    ...TYPE.section,
    color: SF.cocoa,
    textAlign: 'center',
  },
  stateBody: {
    ...TYPE.body,
    color: SF.ink2,
    textAlign: 'center',
    marginBottom: SPACE.md,
  },
  fullWidth: {
    alignSelf: 'stretch',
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

  contentContainer: {
    paddingBottom: NAV_CLEARANCE,
  },

  // Sections, separated by 6dp wash bands (no cards).
  section: {
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.lg,
  },
  separated: {
    borderTopWidth: 6,
    borderTopColor: SF.wash,
  },
  sectionTitle: {
    fontSize: 18,
    lineHeight: 24,
    color: SF.cocoa,
    marginBottom: SPACE.xs,
  },
  metaText: {
    ...TYPE.meta,
    color: SF.ink2,
  },

  // Status
  orderNumber: {
    ...TYPE.title,
    color: SF.cocoa,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACE.sm,
    marginTop: SPACE.sm,
  },
  expectedText: {
    ...TYPE.label,
    color: SF.cocoa,
    marginTop: SPACE.md,
  },
  trackingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: SPACE.sm,
  },
  trackingText: {
    ...TYPE.meta,
    flex: 1,
    color: SF.ink,
    marginLeft: SPACE.sm,
  },

  // Timeline
  timeline: {
    marginTop: SPACE.lg,
  },
  step: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    minHeight: 44,
  },
  stepRail: {
    width: 24,
    alignItems: 'center',
    alignSelf: 'stretch',
    marginRight: SPACE.md,
  },
  stepDot: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepDotTodo: {
    backgroundColor: SF.paper,
    borderColor: SF.line,
  },
  stepLine: {
    flex: 1,
    width: 2,
    minHeight: 16,
  },
  stepLabel: {
    flex: 1,
    fontSize: 15,
    lineHeight: 24,
    paddingBottom: SPACE.md,
  },
  stepLabelDone: {
    color: SF.ink,
  },
  stepLabelTodo: {
    color: SF.ink2,
  },
  stepLabelCurrent: {
    fontSize: 16,
    fontWeight: '700',
    color: SF.cocoa,
  },
  stepLabelStopped: {
    color: SF.danger,
  },

  // Address
  addressRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  pinWell: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.md,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: SPACE.md,
  },
  addressBody: {
    flex: 1,
  },
  addressText: {
    ...TYPE.bodyStrong,
    color: SF.cocoa,
  },

  // Items (cart lines)
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: SPACE.md,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  itemRowLast: {
    borderBottomWidth: 0,
  },
  itemWell: {
    width: 52,
    height: 52,
    borderRadius: RADIUS.md,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    marginRight: 10,
  },
  wellValue: {
    fontSize: 15,
    lineHeight: 16,
    color: SF.awning,
    textAlign: 'center',
  },
  wellUnit: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.awning,
    textAlign: 'center',
  },
  wellPhoto: {
    position: 'absolute',
    top: 3,
    left: 3,
    right: 3,
    bottom: 3,
  },
  wellPhotoHidden: {
    opacity: 0,
  },
  itemDetails: {
    flex: 1,
    marginRight: SPACE.sm,
  },
  itemName: {
    ...TYPE.label,
    color: SF.cocoa,
  },
  itemUnit: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
    marginTop: 2,
  },
  itemTotal: {
    ...TYPE.priceSm,
    color: SF.cocoa,
  },
  struck: {
    textDecorationLine: 'line-through',
    color: SF.ink2,
  },
  outOfStockLabel: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '700',
    color: SF.danger,
    marginTop: 2,
  },

  // Bill summary
  bill: {
    marginHorizontal: SPACE.lg,
    paddingTop: SPACE.md,
    paddingBottom: SPACE.lg,
    borderTopWidth: 6,
    borderTopColor: SF.wash,
  },
  priceContainer: {
    gap: 2,
  },
  priceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 5,
  },
  priceLabel: {
    fontSize: 15.5,
    lineHeight: 21,
    color: SF.ink,
  },
  priceValue: {
    fontSize: 15.5,
    lineHeight: 21,
    color: SF.ink,
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 6,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: SF.line,
  },
  totalLabel: {
    fontSize: 22,
    lineHeight: 28,
    color: SF.cocoa,
  },
  totalValue: {
    fontSize: 22,
    lineHeight: 28,
    color: SF.cocoa,
  },

  // Seller and help
  sellerHead: {
    marginBottom: SPACE.md,
  },
  sellerName: {
    fontSize: 18,
    lineHeight: 24,
    color: SF.cocoa,
  },
  sellerAddress: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
    marginTop: 2,
  },
  contactRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACE.sm,
  },
  contactButton: {
    flexGrow: 1,
    flexBasis: 140,
  },
  helpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    marginTop: SPACE.sm,
  },
  helpTitle: {
    ...TYPE.meta,
    color: SF.ink,
    marginRight: SPACE.xs,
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

  // Buttons
  primaryButton: {
    flexDirection: 'row',
    alignSelf: 'stretch',
    minHeight: 52,
    paddingHorizontal: SPACE.xl,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.awning,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  buttonBusy: {
    opacity: 0.8,
  },
  primaryButtonLabel: {
    ...TYPE.button,
    color: SF.paper,
    textAlign: 'center',
  },
  buttonIcon: {
    marginRight: SPACE.sm,
  },
  secondaryButton: {
    flexDirection: 'row',
    minHeight: MIN_TOUCH,
    paddingHorizontal: SPACE.md,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    borderColor: SF.line,
    backgroundColor: SF.paper,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  secondaryButtonLabel: {
    ...TYPE.label,
    color: SF.cocoa,
    flexShrink: 1,
  },

  // Actions
  actions: {
    gap: SPACE.sm,
    alignItems: 'center',
  },
  editButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 52,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: SF.line,
    backgroundColor: SF.paper,
    marginTop: 10,
  },
  editButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: SF.cocoa,
  },
  cancelButton: {
    minHeight: MIN_TOUCH,
    paddingHorizontal: SPACE.lg,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  cancelButtonText: {
    ...TYPE.label,
    fontSize: 16,
    color: SF.danger,
  },

  // Footer
  footerNote: {
    ...TYPE.meta,
    marginTop: SPACE.sm,
    marginBottom: SPACE.md,
    paddingHorizontal: SPACE.lg,
    color: SF.ink2,
    textAlign: 'center',
  },
});

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { View, StyleSheet, ScrollView, BackHandler, Text, Pressable } from 'react-native';
import { ActivityIndicator, Portal, Modal } from 'react-native-paper';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useCartStore, CartItem } from '../../../store/cart';
import { usePaymentStore } from '../../../store/payment';
import { supabase } from '../../../services/supabase/supabase';
import { useAuthStore } from '../../../store/auth';
import { PaymentProcessor, PaymentFailure } from '../../../components/payment/PaymentProcessor';
import { ConfirmationDialog } from '../../../components/common/ConfirmationDialog';
import { beginCriticalFlow } from '../../../hooks/useOtaUpdates';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { userFacingError, translateNow } from '../../../utils/userFacingError';
import { callSupport } from '../../../constants/support';
import { SF, RADIUS, SPACE, TYPE, MIN_TOUCH } from '../../../constants/shopfront';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import { formatRupees } from '../../../components/shopfront/PackTile';
import {
  PendingPaymentRecord,
  savePendingPayment,
  loadPendingPayment,
  clearPendingPayment,
  verifyPayment,
  isOrderPaid,
  notifySellersOfPaidOrder,
} from '../../../services/payment/pendingPayment';
import {
  PAYMENT_NOT_TAKEN_MESSAGE,
  PAYMENT_UNKNOWN_MESSAGE,
  PAYMENT_ORDER_EXPIRED_MESSAGE,
} from '../../../services/payment/razorpayService';
import { SuccessTick } from '../../../components/shopfront/SuccessTick';
import { MasterOrderService } from '../../../services/masterOrderService';
import { COD_PAYMENT_METHOD } from '../../../store/payment';

const TEXTS = {
  checkout: 'Checkout',
  back: 'Go back',
  processing: 'Processing your order...',
  orderSummary: 'Order summary',
  product: 'Product',
  qty: 'Qty',
  subtotal: 'Subtotal',
  deliveryFee: 'Delivery fee',
  freeDelivery: 'Free delivery',
  totalAmount: 'Total amount',
  deliverTo: 'Deliver to',
  noAddress: 'No shop address saved',
  locationMissing: 'Your shop location is not set. We need it to deliver your order.',
  setLocation: 'Set shop location',
  paymentMethod: 'Payment method',
  cashOnDelivery: 'Cash on delivery',
  payOnline: 'Pay online (UPI, card, net banking)',
  codSubtitle: 'Pay cash when you receive your order',
  onlineSubtitle: 'Secure online payment',
  change: 'Change',
  choose: 'Choose',
  choosePaymentMethod: 'Choose payment method',
  choosePaymentHint: 'Cash on delivery or online payment',
  pricePendingCodOnly: 'Some items have no confirmed price yet. You pay their price on delivery, so this order can only be paid by cash on delivery.',
  placeOrderCod: 'Place order',
  payAmount: 'Pay ₹{amount}',
  payWithApp: 'Pay ₹{amount} with {app}',
  checkStatus: 'Check payment status',
  checking: 'Checking your payment…',
  callSupport: 'Call support',
  payCodInstead: 'Pay with cash on delivery instead',
  backToSummary: 'Back to order summary',
  completingPayment: 'Completing payment',
  completingPaymentSub: 'Finish the payment in the window that opens.',
  orderConfirmed: 'Order Confirmed!',
  orderNumber: 'Order number',
  amount: 'Amount',
  payCashOnDelivery: 'Pay ₹{amount} cash on delivery',
  paidOnline: 'Paid online',
  viewMyOrders: 'View my orders',
  cancelPaymentTitle: 'Cancel payment?',
  cancelPaymentMessage: 'Your order will stay unpaid. You can pay for it again from this screen.',
  yesCancel: 'Yes, cancel',
  noContinue: 'No, continue',
  leaveTitle: 'Please wait',
  leaveMessage: "We are checking your payment. Don't pay again. If you leave, you can check it later from the Orders screen.",
  leave: 'Leave',
  stay: 'Stay',
  paymentCancelledPending: 'Payment cancelled. No money was taken. You can pay when ready.',
  stillChecking: "We are still checking your payment. Don't pay again. If money left your account, call support.",
  notConfirmedRetry: "Payment not confirmed. If money left your account, call support. If not, you can try again.",
  rejected: 'We could not confirm this payment. Please call support before paying again.',
  savedPayment: 'Payment not confirmed for your order ₹{amount}',
  orderFailed: 'Could not place your order. Please try again.',
  noSeller: 'Some items in your cart have no seller. Please remove them and try again.',
};

const fill = (text: string, values: Record<string, string>) =>
  Object.entries(values).reduce((acc, [k, v]) => acc.replace(`{${k}}`, v), text);

/**
 * Order number in the Cart's format (ORD + epoch ms + 3 random digits), unique
 * within one checkout. The orders trigger only fills a missing number, and its
 * count-of-today scheme repeats a number after the cleanup job deletes an
 * abandoned order, so the app keeps supplying it, as the Cart does.
 */
const newOrderNumber = (taken: Set<string>): string => {
  let number: string;
  do {
    const random = Math.floor(Math.random() * 1000).toString().padStart(3, '0');
    number = `ORD${Date.now()}${random}`;
  } while (taken.has(number));
  taken.add(number);
  return number;
};

/** The order line saved on a child order: the Cart's fields plus the variant, if any. */
const orderLine = (item: CartItem) => ({
  product_id: item.product_id,
  quantity: item.quantity,
  price: item.price,
  name: item.name,
  unit: item.unit,
  seller_id: item.seller_id,
  ...(item.image_url ? { image_url: item.image_url } : {}),
  ...(item.variant_id ? { variant_id: item.variant_id } : {}),
  ...(item.variant_sku ? { variant_sku: item.variant_sku } : {}),
  ...(item.variant_details ? { variant_details: item.variant_details } : {}),
});

/**
 * Verification state shown instead of "Pay Now".
 * - record: a Razorpay callback that the server has not confirmed (saved on the device).
 * - unknown: the payment sheet gave no clear answer and no callback; check the order row.
 */
type VerifyState =
  | { mode: 'record'; record: PendingPaymentRecord; outcome: 'pending' | 'rejected' }
  | { mode: 'unknown' }
  | null;

export default function Checkout() {
  const router = useRouter();
  const params = useLocalSearchParams<{ 
    subtotal: string; 
    deliveryFee: string; 
    total: string;
    autoPay?: string; // Flag to auto-open Razorpay (no screen sends this any more)
    preferredMethod?: string; // Preferred payment method (e.g., 'upi')
    upiAppName?: string; // Display name of the UPI app the buyer picked
  }>();
  const { items, clearCart } = useCartStore();
  const { defaultMethod, setDefaultMethod } = usePaymentStore() as any;
  const user = useAuthStore(state => state.user);
  const { t } = useInstantTranslation(TEXTS);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successModalVisible, setSuccessModalVisible] = useState(false);
  const [successInfo, setSuccessInfo] = useState<{ orderNumbers: string[]; amount: number; cod: boolean } | null>(null);
  const [pendingOrderId, setPendingOrderId] = useState<string | null>(null); // Real order ID for online payments (created before Razorpay opens)
  const [pendingMasterOrderId, setPendingMasterOrderId] = useState<string | null>(null); // Real master order ID for multi-seller online payments
  const [showPaymentProcessor, setShowPaymentProcessor] = useState(false);
  const [processorKey, setProcessorKey] = useState(0);
  const [lastFailure, setLastFailure] = useState<PaymentFailure | null>(null);
  const [showCancelDialog, setShowCancelDialog] = useState(false);
  const [hasAutoPaid, setHasAutoPaid] = useState(false); // Track if auto-pay has been triggered
  const [verifyState, setVerifyState] = useState<VerifyState>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [location, setLocation] = useState<{ latitude: number; longitude: number } | null>(
    Number(user?.latitude) && Number(user?.longitude)
      ? { latitude: Number(user!.latitude), longitude: Number(user!.longitude) }
      : null
  );
  const [locationChecked, setLocationChecked] = useState(!!location);
  // Re-entry guard: a second tap while the first is still running must not
  // create a second order.
  const busyRef = useRef(false);

  // Get amounts from route params (passed from cart) or calculate from items
  const subtotal = params.subtotal ? Number(params.subtotal) : items.reduce((sum, item) => sum + (Number(item.price) * item.quantity), 0);
  const deliveryFee = params.deliveryFee ? Number(params.deliveryFee) : 0;
  const total = params.total ? Number(params.total) : subtotal + deliveryFee;
  const feeKnownZero = params.deliveryFee !== undefined && params.deliveryFee !== '' && Number(params.deliveryFee) === 0;
  const amountLabel = formatRupees(total).slice(1);
  
  // Check if autoPay is enabled
  const autoPay = params.autoPay === 'true';
  const preferredMethod = params.preferredMethod || 'upi';
  const isCod = defaultMethod?.type === 'cod';

  // Map payment method to allowed values in orders table
  const mapPaymentMethod = (method: string): string => {
    switch (method) {
      case 'cod':
        return 'cash'; // Cash on Delivery
      case 'razorpay':
      case 'card':
      case 'netbanking':
        return 'online'; // All online payment methods
      case 'upi':
        return 'upi';
      default:
        return 'cash'; // Default fallback
    }
  };

  // Block over-the-air update restarts for as long as this screen is mounted.
  //
  // Applying an update calls Updates.reloadAsync(), which tears down and restarts
  // the JS runtime. Doing that between creating a Razorpay order and recording the
  // verified result could leave a payment where money moved but the order did not,
  // so the update banner hides itself entirely while checkout is open and reappears
  // once the user leaves.
  useEffect(() => beginCriticalFlow(), []);

  // A payment from an earlier visit that the server never confirmed. While it
  // exists, online payment is replaced by "Check payment status" so the buyer is
  // not invited to pay twice. Cash on Delivery stays available.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const saved = await loadPendingPayment(user?.id);
      if (!cancelled && saved) {
        setVerifyState({ mode: 'record', record: saved, outcome: 'pending' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  // Shop coordinates: from the signed-in profile, or read once from the database.
  useEffect(() => {
    if (location || !user?.id) {
      setLocationChecked(true);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const { data } = await supabase
          .from('profiles')
          .select('latitude, longitude')
          .eq('id', user.id)
          .single();
        const lat = Number((data as any)?.latitude);
        const lng = Number((data as any)?.longitude);
        if (!cancelled && lat && lng) setLocation({ latitude: lat, longitude: lng });
      } catch (e) {
        console.warn('[Checkout] Could not read shop location:', e);
      } finally {
        if (!cancelled) setLocationChecked(true);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Hardware back while a payment or order is in flight: ask, never drop silently.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (showPaymentProcessor || loading || checkingStatus) {
        setShowCancelDialog(true);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [showPaymentProcessor, loading, checkingStatus]);

  // Auto-trigger payment when autoPay flag is set
  useEffect(() => {
    const autoTriggerPayment = async () => {
      if (autoPay && defaultMethod && defaultMethod.type === 'razorpay' && !pendingOrderId && !pendingMasterOrderId && !hasAutoPaid && !loading && user && items.length > 0 && !verifyState) {
        console.log('[Checkout] Auto-triggering Razorpay payment with UPI pre-selected');
        setHasAutoPaid(true);
        handlePayment().catch((err) => {
          console.error('[Checkout] Auto-pay error:', err);
          setError(userFacingError(err, TEXTS.orderFailed));
          setHasAutoPaid(false); // Reset to allow retry
        });
      }
    };

    autoTriggerPayment();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPay, defaultMethod, pendingOrderId, pendingMasterOrderId, hasAutoPaid, loading, user]);

  const shopName = user?.business_details?.shopName || '';
  const addressLine = [
    user?.business_details?.address,
    user?.business_details?.city,
    user?.business_details?.postal_code,
  ]
    .filter(Boolean)
    .join(', ');

  const buildDeliveryAddress = () => ({
    street: user?.business_details?.address || '',
    city: user?.business_details?.city || '',
    state: user?.business_details?.state || '',
    postal_code: user?.business_details?.postal_code || '',
    address: user?.business_details?.address || '',
    pincode: user?.business_details?.postal_code || '',
    country: 'India',
    latitude: location?.latitude ?? 0,
    longitude: location?.longitude ?? 0,
  });

  /** Show the confirmation for a paid (online) or placed (COD) order. */
  const showSuccess = async (info: { orderNumbers: string[]; amount: number; cod: boolean }, clear: boolean) => {
    if (clear) await clearCart();
    setSuccessInfo(info);
    setSuccessModalVisible(true);
  };

  const readOrderNumbers = async (target: { orderId?: string | null; masterOrderId?: string | null }) => {
    try {
      const table = target.masterOrderId ? 'master_orders' : 'orders';
      const id = target.masterOrderId || target.orderId;
      if (!id) return [];
      const { data } = await supabase.from(table).select('id, order_number').eq('id', id).single();
      return (data as any)?.order_number ? [String((data as any).order_number)] : [];
    } catch {
      return [];
    }
  };

  /** The server confirmed payment: notify sellers once, clear the cart, confirm. */
  const onVerifiedPaid = async (
    target: { orderId?: string | null; masterOrderId?: string | null },
    amount: number,
    sameCart: boolean
  ) => {
    await clearPendingPayment();
    await notifySellersOfPaidOrder({
      orderId: target.orderId ?? undefined,
      masterOrderId: target.masterOrderId ?? undefined,
    });
    const orderNumbers = await readOrderNumbers(target);
    setPendingOrderId(null);
    setPendingMasterOrderId(null);
    setVerifyState(null);
    setLastFailure(null);
    setShowPaymentProcessor(false);
    await showSuccess({ orderNumbers, amount, cod: false }, sameCart);
  };

  /** Does a pending order from this visit still exist and is it unpaid? */
  const pendingOrderState = async (): Promise<'reuse' | 'paid' | 'gone'> => {
    const table = pendingMasterOrderId ? 'master_orders' : 'orders';
    const id = pendingMasterOrderId || pendingOrderId;
    if (!id) return 'gone';
    try {
      const { data } = await supabase.from(table).select('id, payment_status').eq('id', id).single();
      if (!data) return 'gone';
      return (data as any).payment_status === 'paid' ? 'paid' : 'reuse';
    } catch {
      return 'gone';
    }
  };

  const handlePayment = async () => {
    if (!defaultMethod || !user) return;
    if (busyRef.current) return;
    busyRef.current = true;

    setLoading(true);
    setError(null);

    try {
      if (!location) {
        setError(t.locationMissing);
        return;
      }

      // Placeholder prices are settled at the door: cash on delivery only.
      // (The cart already switches such orders to cash; this covers any other way in.)
      if (defaultMethod.type !== 'cod' && items.some((item) => item.price_pending)) {
        setError(t.pricePendingCodOnly);
        return;
      }

      // Cash on delivery: create the order now (nothing to verify).
      if (defaultMethod.type === 'cod') {
        const uniqueSellerIds = [...new Set(items.map(item => item.seller_id).filter(Boolean))];

        // Each line becomes part of its seller's child order, so a line with no
        // seller cannot be placed.
        if (uniqueSellerIds.length === 0 || items.some(item => !item.seller_id)) {
          setError(t.noSeller);
          return;
        }

        // Every COD order, one seller or many, goes through the master/child
        // split, exactly like the Cart. A plain order row had no master order
        // and no delivery batch, so no delivery partner could pick it up and its
        // status could never move past "placed". (Before that, multi-seller COD
        // made ONE row owned by the first seller carrying every seller's items.)
        const { splitCartBySeller } = useCartStore.getState();
        const itemsBySeller = splitCartBySeller();

        const deliveryAddress = buildDeliveryAddress();

        let codTotalAmount = 0;
        const codOrdersBySeller: Record<string, any> = {};
        const codSellerIds = Object.keys(itemsBySeller);
        const codFirstSellerId = codSellerIds[0];
        const takenNumbers = new Set<string>();

        for (const [seller_id, sellerItems] of Object.entries(itemsBySeller)) {
          const sellerSubtotal = sellerItems.reduce(
            (sum, item) => sum + (Number(item.price) * item.quantity),
            0
          );
          codTotalAmount += sellerSubtotal;

          codOrdersBySeller[seller_id] = {
            user_id: user.id,
            seller_id: seller_id,
            items: sellerItems.map(orderLine),
            total_amount: sellerSubtotal,
            // Delivery is one trip for the whole order, so the fee sits on a
            // single child rather than being charged once per seller.
            delivery_fee: seller_id === codFirstSellerId ? deliveryFee : 0,
            status: 'placed',
            payment_status: 'pending', // COD stays pending until delivery
            payment_method: mapPaymentMethod(defaultMethod.type),
            delivery_address: user.business_details?.shopName
              ? `${user.business_details.shopName}, ${user.business_details?.address || ''}`
              : user.business_details?.address || '',
            order_number: newOrderNumber(takenNumbers),
          };
        }

        // (static import above: dynamic import() failed at runtime with "Requiring unknown module")

        const codResult: any = await MasterOrderService.placeCompleteOrder(
          user.id,
          codOrdersBySeller,
          deliveryAddress,
          codTotalAmount,
          deliveryFee,
          mapPaymentMethod(defaultMethod.type),
          undefined
        );

        if (!codResult.success) {
          console.error('[Checkout] COD master order failed:', codResult.error);
          setError(translateNow(TEXTS.orderFailed));
          return;
        }

        // No notification calls here on purpose: placeCompleteOrder already
        // notifies every seller for pay-on-delivery orders (in-app notice plus
        // WhatsApp, with a push fallback for any WhatsApp could not reach).
        // Sending again would double-message each seller.
        const numbers: string[] = Array.isArray(codResult.orders) && codResult.orders.length > 0
          ? codResult.orders.map((o: any) => String(o.order_number)).filter(Boolean)
          : codResult.orderNumber ? [String(codResult.orderNumber)] : [];
        await showSuccess({ orderNumbers: numbers, amount: total, cod: true }, true);
        return;
      }

      // -----------------------------------------------------------------------
      // Online payments: Create PENDING order FIRST, then open Razorpay sheet.
      // The client NEVER writes payment_status = 'paid'. That is done server-side
      // by verify-razorpay-payment → settle_razorpay_payment after verification.
      // -----------------------------------------------------------------------

      // An unconfirmed payment exists: never open a second one.
      if (verifyState) {
        return;
      }

      // Retry after a failure with no captured payment: reuse the order created
      // on the first attempt. razorpay-function reuses the Razorpay order bound
      // to it, so a retry cannot create a second order or a second charge.
      if (pendingOrderId || pendingMasterOrderId) {
        const state = await pendingOrderState();
        if (state === 'paid') {
          await onVerifiedPaid({ orderId: pendingOrderId, masterOrderId: pendingMasterOrderId }, total, true);
          return;
        }
        if (state === 'reuse') {
          setLastFailure(null);
          setProcessorKey(k => k + 1);
          setShowPaymentProcessor(true);
          return;
        }
        // The order is gone (removed as abandoned): start a fresh one below.
        setPendingOrderId(null);
        setPendingMasterOrderId(null);
      }

      const uniqueSellerIds = [...new Set(items.map(item => item.seller_id).filter(Boolean))];

      if (uniqueSellerIds.length === 0) {
        setError(t.noSeller);
        return;
      }

      {
        // One path for one or many sellers: a pending master order plus one order
        // per seller. The delivery batch is NOT created now; the database creates
        // it when the payment is settled (trigger trg_master_paid_create_batch), so
        // an abandoned payment never leaves a delivery job behind.
        const { splitCartBySeller } = useCartStore.getState();
        const itemsBySeller = splitCartBySeller();

        const deliveryAddress = buildDeliveryAddress();

        let totalAmount = 0;
        const ordersBySeller: Record<string, any> = {};
        const sellerIds = Object.keys(itemsBySeller);
        const firstSellerId = sellerIds[0];
        const takenNumbers = new Set<string>();

        for (const [seller_id, sellerItems] of Object.entries(itemsBySeller)) {
          const sellerSubtotal = sellerItems.reduce((sum, item) =>
            sum + (Number(item.price) * item.quantity), 0);
          totalAmount += sellerSubtotal;

          const deliveryFeeForThisSeller = seller_id === firstSellerId ? deliveryFee : 0;

          ordersBySeller[seller_id] = {
            user_id: user.id,
            seller_id: seller_id,
            items: sellerItems.map(orderLine),
            total_amount: sellerSubtotal,
            delivery_fee: deliveryFeeForThisSeller,
            status: 'placed',
            payment_status: 'pending', // NEVER 'paid' — server decides
            payment_method: mapPaymentMethod(defaultMethod?.type || 'razorpay'),
            delivery_address: user.business_details?.shopName
              ? `${user.business_details.shopName}, ${user.business_details?.address || ''}`
              : user.business_details?.address || '',
            order_number: newOrderNumber(takenNumbers),
            payment_initiated_at: new Date().toISOString(),
          };
        }

        // (static import above: dynamic import() failed at runtime with "Requiring unknown module")

        const result = await MasterOrderService.placeCompleteOrder(
          user.id,
          ordersBySeller,
          deliveryAddress,
          totalAmount,
          deliveryFee,
          mapPaymentMethod(defaultMethod?.type || 'razorpay'),
          undefined
        );

        if (!result.success) {
          console.error('[Checkout] Online master order failed:', result.error);
          setError(translateNow(TEXTS.orderFailed));
          return;
        }

        // Set payment_initiated_at on the master order row
        await supabase
          .from('master_orders')
          .update({ payment_initiated_at: new Date().toISOString() })
          .eq('id', result.masterOrderId);

        // Store the real master order ID — we'll use it for verification after Razorpay
        setPendingMasterOrderId(result.masterOrderId!);
        setPendingOrderId(null);
      }

      // Open the Razorpay payment sheet
      setLastFailure(null);
      setProcessorKey(k => k + 1);
      setShowPaymentProcessor(true);
    } catch (error: any) {
      console.error('Order processing error:', error);
      setError(userFacingError(error, TEXTS.orderFailed));
    } finally {
      busyRef.current = false;
      setLoading(false);
    }
  };

  /** Apply a verification result to the screen. */
  const applyOutcome = async (
    record: PendingPaymentRecord,
    status: 'paid' | 'failed' | 'pending' | 'rejected',
    sameCart: boolean
  ) => {
    if (status === 'paid') {
      await onVerifiedPaid({ orderId: record.orderId, masterOrderId: record.masterOrderId }, record.amount, sameCart);
      return;
    }
    if (status === 'failed') {
      // Razorpay says this payment failed: nothing was taken. The order can be
      // paid again; reuse it when it is for this cart.
      await clearPendingPayment();
      setVerifyState(null);
      if (sameCart || Math.abs(record.amount - total) < 0.01) {
        setPendingOrderId(record.orderId ?? null);
        setPendingMasterOrderId(record.masterOrderId ?? null);
      } else {
        // The cart changed since that order was created: don't reopen the old
        // order at its old amount; the next Pay creates one for this cart.
        setPendingOrderId(null);
        setPendingMasterOrderId(null);
      }
      setError(translateNow(PAYMENT_NOT_TAKEN_MESSAGE));
      return;
    }
    setVerifyState({ mode: 'record', record, outcome: status });
    setError(status === 'rejected' ? t.rejected : t.stillChecking);
  };

  /**
   * Called after Razorpay sheet returns a success callback.
   * The client does NOT write paid state. Instead it:
   *   1. Saves the callback on the device (so it survives a crash or no network)
   *   2. Invokes verify-razorpay-payment (HMAC + Razorpay lookup + settlement)
   *   3. Reads back the order to confirm payment_status === 'paid'
   *   4. On success: clearCart + show success modal
   *   5. Otherwise: keep the cart, show "Check payment status" instead of "Pay"
   */
  const handlePaymentSuccess = async (paymentData: {
    razorpay_payment_id: string;
    razorpay_order_id: string;
    razorpay_signature: string;
  }) => {
    setLoading(true);
    setError(null);
    try {
      if (!pendingMasterOrderId && !pendingOrderId) {
        // Shouldn't happen: the sheet only opens for a real pending order.
        console.error('[Checkout] Payment callback without a pending order');
        setVerifyState({ mode: 'unknown' });
        setError(translateNow(PAYMENT_UNKNOWN_MESSAGE));
        setShowPaymentProcessor(false);
        return;
      }

      const record: PendingPaymentRecord = {
        ...(pendingMasterOrderId ? { masterOrderId: pendingMasterOrderId } : { orderId: pendingOrderId! }),
        razorpay_payment_id: paymentData.razorpay_payment_id,
        razorpay_order_id: paymentData.razorpay_order_id,
        razorpay_signature: paymentData.razorpay_signature,
        amount: total,
        createdAt: Date.now(),
        userId: user?.id,
      };

      // Save BEFORE verifying: this is the only proof of payment the app has.
      await savePendingPayment(record);

      const outcome = await verifyPayment(record);
      setShowPaymentProcessor(false);
      await applyOutcome(record, outcome.status, true);
    } catch (error: any) {
      console.error('[Checkout] Payment verification handling error:', error);
      setError(translateNow(PAYMENT_UNKNOWN_MESSAGE));
      setShowPaymentProcessor(false);
    } finally {
      setLoading(false);
    }
  };

  /** "Check payment status": re-run verification, or read the order row. */
  const handleCheckStatus = useCallback(async () => {
    if (!verifyState || checkingStatus) return;
    setCheckingStatus(true);
    setError(null);
    try {
      if (verifyState.mode === 'record') {
        const sameCart = Math.abs(verifyState.record.amount - total) < 0.01;
        const outcome = await verifyPayment(verifyState.record);
        await applyOutcome(verifyState.record, outcome.status, sameCart);
        return;
      }
      // No callback was received: the order row is the only thing to check.
      const paid = await isOrderPaid({
        orderId: pendingOrderId ?? undefined,
        masterOrderId: pendingMasterOrderId ?? undefined,
      });
      if (paid) {
        await onVerifiedPaid({ orderId: pendingOrderId, masterOrderId: pendingMasterOrderId }, total, true);
        return;
      }
      // Not paid. Retrying reuses the same Razorpay order, which cannot be paid twice.
      setVerifyState(null);
      setError(t.notConfirmedRetry);
    } catch (e) {
      console.error('[Checkout] Status check failed:', e);
      setError(userFacingError(e, PAYMENT_UNKNOWN_MESSAGE));
    } finally {
      setCheckingStatus(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verifyState, checkingStatus, pendingOrderId, pendingMasterOrderId, total]);

  const handlePaymentFailure = async (failure: PaymentFailure) => {
    setLoading(false);
    setLastFailure(failure);

    if (failure.kind === 'already_paid') {
      // The server refused to start a payment because the order is paid.
      setShowPaymentProcessor(false);
      const paid = await isOrderPaid({
        orderId: pendingOrderId ?? undefined,
        masterOrderId: pendingMasterOrderId ?? undefined,
      });
      if (paid) {
        await onVerifiedPaid({ orderId: pendingOrderId, masterOrderId: pendingMasterOrderId }, total, true);
      } else {
        setVerifyState({ mode: 'unknown' });
        setError(translateNow(PAYMENT_UNKNOWN_MESSAGE));
      }
      return;
    }

    if (failure.kind === 'order_missing') {
      // The pending order expired. Nothing was taken; the next Pay starts fresh.
      setShowPaymentProcessor(false);
      setPendingOrderId(null);
      setPendingMasterOrderId(null);
      setError(translateNow(PAYMENT_ORDER_EXPIRED_MESSAGE));
      return;
    }

    if (failure.kind === 'unknown') {
      setVerifyState({ mode: 'unknown' });
    }

    // Keep the processor mounted: it shows Retry / Cash on Delivery / Change
    // method (or Check status / Call Support when the outcome is unknown).
    // The order stays pending; it is never deleted from here.
    setError(failure.message);
  };

  /** Switch an online attempt that took no money over to Cash on Delivery. */
  const handlePayWithCod = async () => {
    setShowPaymentProcessor(false);
    // Cancel the abandoned online order so the seller does not see it next to
    // the cash order. Only reached when Razorpay reported no money taken.
    const abandonedOrder = pendingOrderId;
    const abandonedMaster = pendingMasterOrderId;
    setPendingOrderId(null);
    setPendingMasterOrderId(null);
    try {
      if (abandonedOrder) {
        await supabase
          .from('orders')
          .update({ status: 'cancelled', cancellation_reason: 'Buyer chose cash on delivery instead' })
          .eq('id', abandonedOrder)
          .eq('payment_status', 'pending');
      } else if (abandonedMaster) {
        await supabase
          .from('orders')
          .update({ status: 'cancelled', cancellation_reason: 'Buyer chose cash on delivery instead' })
          .eq('master_order_id', abandonedMaster)
          .eq('payment_status', 'pending');
        await supabase
          .from('master_orders')
          .update({ status: 'cancelled' })
          .eq('id', abandonedMaster)
          .eq('payment_status', 'pending');
      }
    } catch (e) {
      // Best-effort: an unpaid order is removed by the server's cleanup anyway.
      console.warn('[Checkout] Could not cancel the abandoned online order:', e);
    }
    try {
      // (static import above: dynamic import() failed at runtime with "Requiring unknown module")
      await setDefaultMethod?.(COD_PAYMENT_METHOD);
    } catch (e) {
      console.warn('[Checkout] Could not switch to Cash on Delivery:', e);
    }
    setLastFailure(null);
    setVerifyState(null);
    setError(null);
  };

  const closeProcessor = () => {
    setShowPaymentProcessor(false);
    if (lastFailure) setError(lastFailure.message);
  };

  const failureAllowsCod =
    !lastFailure || ['not_started', 'cancelled', 'failed'].includes(lastFailure.kind);

  // Primary bottom action.
  const blockedByLocation = locationChecked && !location;
  const showCheckStatus = !!verifyState && !isCod;
  const noMethod = !defaultMethod;
  const openMethods = () => router.push(`/(main)/payment/methods?amount=${total}`);
  const primaryLabel = showCheckStatus
    ? t.checkStatus
    : noMethod
      ? t.choosePaymentMethod
      : isCod
      ? t.placeOrderCod
      : params.upiAppName
        ? fill(t.payWithApp, { amount: amountLabel, app: params.upiAppName })
        : fill(t.payAmount, { amount: amountLabel });
  // With no payment method chosen the button opens the chooser instead of being dead.
  const onPrimary = showCheckStatus ? handleCheckStatus : noMethod ? openMethods : handlePayment;
  const primaryDisabled = loading || checkingStatus || blockedByLocation;

  const verifyBannerText =
    verifyState?.mode === 'record'
      ? fill(t.savedPayment, { amount: verifyState.record.amount.toFixed(2) })
      : null;

  const goToOrders = () => {
    setSuccessModalVisible(false);
    router.replace('/(main)/orders');
  };

  const rupees = (value: number) => formatRupees(value);

  return (
    <View style={styles.container}>
      {/* Task header */}
      <View style={styles.header}>
        <Pressable
          onPress={() => {
            if (showPaymentProcessor || loading || checkingStatus) {
              setShowCancelDialog(true);
            } else {
              router.back();
            }
          }}
          style={styles.backButton}
          android_ripple={{ color: SF.cream2, borderless: true }}
          accessibilityRole="button"
          accessibilityLabel={t.back}
        >
          <MaterialCommunityIcons name="arrow-left" size={26} color={SF.cocoa} />
        </Pressable>
        <DisplayText style={styles.headerTitle} numberOfLines={1}>
          {t.checkout}
        </DisplayText>
      </View>

      {loading && !showPaymentProcessor ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={SF.awning} />
          <Text style={styles.loadingText}>{t.processing}</Text>
        </View>
      ) : (
        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          bounces={true}
          keyboardShouldPersistTaps="handled"
        >
          {/* Unconfirmed payment from before */}
          {verifyBannerText && (
            <View style={styles.notice}>
              <MaterialCommunityIcons name="clock-alert-outline" size={24} color={SF.awning} />
              <Text style={styles.noticeText}>{verifyBannerText}</Text>
            </View>
          )}

          {/* Deliver to */}
          <View style={styles.deliver}>
            <View style={styles.pinWell}>
              <MaterialCommunityIcons name="map-marker-outline" size={22} color={SF.awning} />
            </View>
            <View style={styles.deliverText}>
              <Text style={styles.deliverLabel}>{t.deliverTo}</Text>
              <Text style={styles.deliverAddress}>
                {[shopName, addressLine].filter(Boolean).join(', ') || t.noAddress}
              </Text>
            </View>
            <Pressable
              onPress={() => router.push('/(main)/settings/edit-profile')}
              hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
              style={styles.linkButton}
              disabled={loading || showPaymentProcessor}
              accessibilityRole="button"
              accessibilityLabel={`${t.change}: ${t.deliverTo}`}
            >
              <Text style={styles.link}>{t.change}</Text>
            </Pressable>
          </View>
          {blockedByLocation && (
            <View style={styles.locationBlock}>
              <Text style={styles.locationBlockText}>{t.locationMissing}</Text>
              <PrimaryButton
                label={t.setLocation}
                icon="crosshairs-gps"
                onPress={() => router.push('/(main)/settings/edit-profile')}
              />
            </View>
          )}

          {/* Order summary */}
          <View style={styles.band} />
          <View style={styles.section}>
            <DisplayText style={styles.sectionTitle}>{t.orderSummary}</DisplayText>
            {items.map((item, index) => (
              <View key={index} style={[styles.itemRow, index < items.length - 1 && styles.itemDivider]}>
                <View style={styles.itemInfo}>
                  <Text style={styles.itemName} numberOfLines={2}>
                    {item?.name || t.product}
                  </Text>
                  <Text style={styles.itemQuantity}>
                    {t.qty}: {item.quantity} × {rupees(Number(item.price))}
                  </Text>
                </View>
                <Text style={styles.itemPrice}>{rupees(Number(item.price) * item.quantity)}</Text>
              </View>
            ))}

            <View style={styles.summaryRule} />
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>{t.subtotal}</Text>
              <Text style={styles.summaryValue}>{rupees(subtotal)}</Text>
            </View>
            {/* "Free delivery" only when the cart actually worked the fee out as 0. */}
            {(deliveryFee > 0 || feeKnownZero) && (
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>{t.deliveryFee}</Text>
                {deliveryFee > 0 ? (
                  <Text style={styles.summaryValue}>{rupees(deliveryFee)}</Text>
                ) : (
                  <Text style={[styles.summaryValue, styles.saveText]}>{t.freeDelivery}</Text>
                )}
              </View>
            )}
            <View style={styles.dashClip}>
              <View style={styles.dash} />
            </View>
            <View style={styles.totalRow}>
              <DisplayText style={styles.totalLabel}>{t.totalAmount}</DisplayText>
              <DisplayText style={styles.totalAmount}>{rupees(total)}</DisplayText>
            </View>
          </View>

          {/* Payment method */}
          {/* Always shown: with no method resolved it reads "Choose payment method". */}
          <View style={styles.band} />
          <View style={styles.section}>
            <DisplayText style={styles.sectionTitle}>{t.paymentMethod}</DisplayText>
            <View style={styles.methodRow}>
              <View style={styles.methodIcon}>
                <MaterialCommunityIcons
                  name={noMethod ? 'wallet-outline' : isCod ? 'cash' : 'shield-check-outline'}
                  size={24}
                  color={!noMethod && isCod ? SF.save : SF.awning}
                />
              </View>
              <View style={styles.methodDetails}>
                <Text style={styles.methodTitle}>
                  {noMethod ? t.choosePaymentMethod : isCod ? t.cashOnDelivery : params.upiAppName || t.payOnline}
                </Text>
                <Text style={styles.methodSubtitle}>
                  {noMethod ? t.choosePaymentHint : isCod ? t.codSubtitle : t.onlineSubtitle}
                </Text>
              </View>
              <Pressable
                onPress={openMethods}
                disabled={loading || showPaymentProcessor}
                hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
                style={styles.linkButton}
                accessibilityRole="button"
                accessibilityLabel={`${noMethod ? t.choose : t.change}: ${t.paymentMethod}`}
              >
                <Text style={styles.link}>{noMethod ? t.choose : t.change}</Text>
              </Pressable>
            </View>
          </View>

          {error && (
            <View style={styles.errorNotice} accessibilityLiveRegion="polite">
              <MaterialCommunityIcons name="alert-circle-outline" size={24} color={SF.danger} />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          )}

          {/* Unconfirmed payment: support and the cash alternative */}
          {showCheckStatus && (
            <View style={styles.secondaryActions}>
              <SecondaryButton label={t.callSupport} icon="phone-outline" onPress={() => callSupport()} />
            </View>
          )}
          {!showCheckStatus && !isCod && lastFailure && failureAllowsCod && !showPaymentProcessor && (
            <View style={styles.secondaryActions}>
              <SecondaryButton label={t.payCodInstead} icon="cash" onPress={handlePayWithCod} />
            </View>
          )}
        </ScrollView>
      )}

      {/* Bottom action bar */}
      {!loading && !showPaymentProcessor && (
        <View style={styles.bottomBar}>
          <View style={styles.bottomTotal}>
            <Text style={styles.bottomTotalLabel}>{t.totalAmount}</Text>
            <DisplayText style={styles.bottomTotalValue}>{rupees(total)}</DisplayText>
          </View>
          <Pressable
            onPress={onPrimary}
            disabled={primaryDisabled}
            android_ripple={{ color: SF.cream2 }}
            style={[styles.payButton, primaryDisabled && !checkingStatus && styles.payButtonDisabled]}
            accessibilityRole="button"
            accessibilityState={{ disabled: primaryDisabled, busy: checkingStatus }}
            accessibilityLabel={primaryLabel}
          >
            {checkingStatus ? (
              <ActivityIndicator size="small" color={SF.paper} />
            ) : (
              <DisplayText
                style={[styles.payButtonText, primaryDisabled && styles.payButtonTextDisabled]}
                numberOfLines={2}
              >
                {primaryLabel}
              </DisplayText>
            )}
          </Pressable>
        </View>
      )}

      {/* Payment Processor Overlay.
          Rendered only once a real pending order exists, so the payment is
          always bound to something the server can settle. It stays mounted on
          failure so its Retry / Cash on Delivery / Change method panel shows. */}
      {showPaymentProcessor && (pendingOrderId || pendingMasterOrderId) && (
        <View style={styles.processorContainer}>
          <View style={styles.processorCard}>
            <DisplayText style={styles.processorTitle}>{t.completingPayment}</DisplayText>
            <Text style={styles.processorSubtitle}>{t.completingPaymentSub}</Text>
            <View style={styles.processorRule} />
            <PaymentProcessor
              key={processorKey}
              amount={total}
              orderId={pendingOrderId ?? undefined}
              masterOrderId={pendingMasterOrderId ?? undefined}
              paymentMethod={defaultMethod!.type}
              paymentDetails={defaultMethod!.details}
              onSuccess={handlePaymentSuccess}
              onFailure={handlePaymentFailure}
              onPayWithCod={handlePayWithCod}
              onCheckStatus={() => {
                setShowPaymentProcessor(false);
                handleCheckStatus();
              }}
              forceUpi={preferredMethod === 'upi'} // Force UPI when preferred method is UPI
            />
            {lastFailure && (
              <Pressable
                onPress={closeProcessor}
                android_ripple={{ color: SF.cream2 }}
                style={styles.textButton}
                accessibilityRole="button"
                accessibilityLabel={t.backToSummary}
              >
                <Text style={styles.textButtonLabel}>{t.backToSummary}</Text>
              </Pressable>
            )}
          </View>
        </View>
      )}

      <Portal>
        <Modal overlayAccessibilityLabel={translateNow('Close')}
          visible={successModalVisible}
          onDismiss={goToOrders}
          style={styles.sheetWrap}
          contentContainerStyle={styles.modalContent}
        >
          <View style={styles.successIconWrapper}>
            <SuccessTick play={successModalVisible} />
          </View>
          <DisplayText style={styles.modalTitle}>{t.orderConfirmed}</DisplayText>
          {successInfo && successInfo.orderNumbers.length > 0 && (
            <Text style={styles.modalLine}>
              {t.orderNumber}: {successInfo.orderNumbers.join(', ')}
            </Text>
          )}
          {successInfo && (
            <DisplayText style={styles.modalAmount}>
              {t.amount}: {rupees(successInfo.amount)}
            </DisplayText>
          )}
          {successInfo && (
            <Text style={styles.modalPayment}>
              {successInfo.cod
                ? fill(t.payCashOnDelivery, { amount: rupees(successInfo.amount).slice(1) })
                : t.paidOnline}
            </Text>
          )}
          <PrimaryButton label={t.viewMyOrders} onPress={goToOrders} />
        </Modal>
      </Portal>

      <ConfirmationDialog
        visible={showCancelDialog}
        title={loading || checkingStatus ? t.leaveTitle : t.cancelPaymentTitle}
        message={loading || checkingStatus ? t.leaveMessage : t.cancelPaymentMessage}
        confirmText={loading || checkingStatus ? t.leave : t.yesCancel}
        cancelText={loading || checkingStatus ? t.stay : t.noContinue}
        onConfirm={() => {
          setShowCancelDialog(false);
          if (loading || checkingStatus) {
            // Verification keeps its saved data; the banner on Orders/Home can
            // finish it later.
            router.back();
            return;
          }
          setShowPaymentProcessor(false);
          setError(t.paymentCancelledPending);
        }}
        onCancel={() => setShowCancelDialog(false)}
      />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Buttons (DESIGN.md): primary = awning fill, white display label; secondary =
// white with a line border and a cocoa label.
// ---------------------------------------------------------------------------

function PrimaryButton({ label, onPress, icon }: { label: string; onPress: () => void; icon?: string }) {
  return (
    <Pressable
      onPress={onPress}
      android_ripple={{ color: SF.cream2 }}
      style={styles.primaryButton}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      {icon ? <MaterialCommunityIcons name={icon as any} size={20} color={SF.paper} style={styles.buttonIcon} /> : null}
      <DisplayText style={styles.primaryLabel}>{label}</DisplayText>
    </Pressable>
  );
}

function SecondaryButton({ label, onPress, icon }: { label: string; onPress: () => void; icon?: string }) {
  return (
    <Pressable
      onPress={onPress}
      android_ripple={{ color: SF.cream2 }}
      style={styles.secondaryButton}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      {icon ? <MaterialCommunityIcons name={icon as any} size={20} color={SF.cocoa} style={styles.buttonIcon} /> : null}
      <Text style={styles.secondaryLabel}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  // Task header: white, 48dp back button, title 21.
  header: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 4,
    paddingRight: SPACE.sm,
    backgroundColor: SF.paper,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  backButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: {
    flex: 1,
    fontSize: 21,
    lineHeight: 28,
    color: SF.cocoa,
    marginLeft: 4,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 140, // clears the bottom action bar
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACE.xl,
  },
  loadingText: {
    ...TYPE.body,
    marginTop: SPACE.lg,
    color: SF.ink,
    textAlign: 'center',
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: SF.cream,
    borderRadius: RADIUS.md,
    padding: SPACE.md,
    marginHorizontal: SPACE.lg,
    marginTop: SPACE.md,
  },
  noticeText: {
    ...TYPE.label,
    fontSize: 16,
    lineHeight: 22,
    flex: 1,
    color: SF.cocoa,
    marginLeft: SPACE.sm,
  },
  // Deliver to (same row as the cart)
  deliver: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: 14,
    marginHorizontal: SPACE.lg,
    marginBottom: 18,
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
  deliverText: {
    flex: 1,
    minWidth: 0,
  },
  deliverLabel: {
    ...TYPE.meta,
    color: SF.ink2,
  },
  deliverAddress: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
    color: SF.cocoa,
  },
  linkButton: {
    minHeight: 40,
    justifyContent: 'center',
    marginLeft: SPACE.sm,
  },
  link: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    color: SF.awning,
    textDecorationLine: 'underline',
  },
  locationBlock: {
    marginHorizontal: SPACE.lg,
    marginBottom: SPACE.lg,
  },
  locationBlockText: {
    ...TYPE.body,
    color: SF.danger,
    marginBottom: SPACE.md,
  },
  band: {
    height: 6,
    backgroundColor: SF.wash,
  },
  section: {
    paddingHorizontal: SPACE.lg,
    paddingTop: 14,
    paddingBottom: 14,
  },
  sectionTitle: {
    fontSize: 18,
    lineHeight: 24,
    color: SF.cocoa,
    marginBottom: SPACE.xs,
  },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: SPACE.md,
  },
  itemDivider: {
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  itemInfo: {
    flex: 1,
    paddingRight: SPACE.md,
  },
  itemName: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    color: SF.cocoa,
  },
  itemQuantity: {
    ...TYPE.meta,
    color: SF.ink2,
    marginTop: 2,
  },
  itemPrice: {
    fontSize: 15.5,
    lineHeight: 21,
    fontWeight: '600',
    color: SF.cocoa,
  },
  summaryRule: {
    height: 1,
    backgroundColor: SF.line,
    marginBottom: SPACE.sm,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 5,
  },
  summaryLabel: {
    fontSize: 15.5,
    lineHeight: 21,
    color: SF.ink,
  },
  summaryValue: {
    fontSize: 15.5,
    lineHeight: 21,
    color: SF.ink,
  },
  saveText: {
    color: SF.save,
    fontWeight: '600',
  },
  dashClip: {
    height: 1.5,
    overflow: 'hidden',
    marginTop: 6,
  },
  dash: {
    height: 4,
    borderWidth: 1.5,
    borderColor: SF.line,
    borderStyle: 'dashed',
    borderRadius: 1,
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    paddingTop: 10,
  },
  totalLabel: {
    flexShrink: 1,
    fontSize: 22,
    lineHeight: 28,
    color: SF.cocoa,
    marginRight: SPACE.sm,
  },
  totalAmount: {
    fontSize: 22,
    lineHeight: 28,
    color: SF.cocoa,
  },
  // Chosen payment method: a 56dp row with an icon well
  methodRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    paddingVertical: SPACE.sm,
  },
  methodIcon: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.md,
    backgroundColor: SF.cream,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: SPACE.md,
  },
  methodDetails: {
    flex: 1,
    minWidth: 0,
  },
  methodTitle: {
    ...TYPE.bodyStrong,
    color: SF.cocoa,
  },
  methodSubtitle: {
    ...TYPE.meta,
    color: SF.ink2,
    marginTop: 2,
  },
  errorNotice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: SF.wash,
    borderRadius: RADIUS.md,
    padding: SPACE.md,
    marginHorizontal: SPACE.lg,
    marginTop: SPACE.md,
  },
  errorText: {
    ...TYPE.body,
    color: SF.danger,
    marginLeft: SPACE.sm,
    flex: 1,
  },
  secondaryActions: {
    marginHorizontal: SPACE.lg,
    marginTop: SPACE.sm,
  },
  // Buttons per brief
  primaryButton: {
    minHeight: 52,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.awning,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    paddingVertical: SPACE.sm,
    overflow: 'hidden',
  },
  primaryLabel: {
    ...TYPE.button,
    color: SF.paper,
    textAlign: 'center',
  },
  buttonIcon: {
    marginRight: SPACE.sm,
  },
  secondaryButton: {
    minHeight: 52,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.paper,
    borderWidth: 1.5,
    borderColor: SF.line,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    paddingVertical: SPACE.sm,
    marginTop: SPACE.sm,
    overflow: 'hidden',
  },
  secondaryLabel: {
    ...TYPE.label,
    fontSize: 16,
    color: SF.cocoa,
    textAlign: 'center',
    flexShrink: 1,
  },
  textButton: {
    minHeight: 52,
    borderRadius: RADIUS.lg,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: SPACE.xs,
    overflow: 'hidden',
  },
  textButtonLabel: {
    ...TYPE.label,
    fontSize: 16,
    color: SF.cocoa,
    textDecorationLine: 'underline',
  },
  // Bottom bar
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: SF.paper,
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.md,
    paddingBottom: SPACE.xl, // safety padding
    borderTopWidth: 1,
    borderTopColor: SF.line,
    elevation: 12,
    shadowColor: SF.cocoa,
    shadowOffset: { width: 0, height: -6 },
    shadowOpacity: 0.1,
    shadowRadius: 18,
    zIndex: 10,
  },
  bottomTotal: {
    flexShrink: 0,
    marginRight: SPACE.md,
  },
  bottomTotalLabel: {
    ...TYPE.meta,
    color: SF.ink2,
  },
  bottomTotalValue: {
    fontSize: 20,
    lineHeight: 26,
    color: SF.cocoa,
  },
  payButton: {
    flex: 1,
    minHeight: 56,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.awning,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.sm,
    overflow: 'hidden',
  },
  payButtonDisabled: {
    backgroundColor: SF.line,
  },
  payButtonText: {
    ...TYPE.button,
    color: SF.paper,
    textAlign: 'center',
  },
  payButtonTextDisabled: {
    color: SF.ink2,
  },
  // Payment sheet
  processorContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(46, 33, 29, 0.5)', // SF.cocoa scrim
    justifyContent: 'flex-end',
    zIndex: 20,
  },
  processorCard: {
    backgroundColor: SF.paper,
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 40,
    minHeight: 400,
  },
  processorTitle: {
    fontSize: 22,
    lineHeight: 28,
    color: SF.cocoa,
    marginBottom: SPACE.xs,
    textAlign: 'center',
  },
  processorSubtitle: {
    ...TYPE.body,
    color: SF.ink2,
    textAlign: 'center',
    marginBottom: SPACE.sm,
  },
  processorRule: {
    height: 1,
    backgroundColor: SF.line,
    marginVertical: SPACE.md,
  },
  // Success sheet
  sheetWrap: {
    justifyContent: 'flex-end',
    marginBottom: 0,
  },
  modalContent: {
    backgroundColor: SF.paper,
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    paddingHorizontal: 20,
    paddingTop: SPACE.xl,
    paddingBottom: 32,
  },
  successIconWrapper: {
    alignItems: 'center',
    marginBottom: SPACE.lg,
  },
  modalTitle: {
    textAlign: 'center',
    marginBottom: SPACE.md,
    color: SF.cocoa,
    fontSize: 22,
    lineHeight: 28,
  },
  modalLine: {
    ...TYPE.body,
    textAlign: 'center',
    marginBottom: SPACE.sm,
    color: SF.ink,
  },
  modalAmount: {
    textAlign: 'center',
    marginBottom: SPACE.sm,
    color: SF.cocoa,
    fontSize: 22,
    lineHeight: 28,
  },
  modalPayment: {
    ...TYPE.label,
    fontSize: 16,
    textAlign: 'center',
    marginBottom: SPACE.xl,
    color: SF.save,
  },
});

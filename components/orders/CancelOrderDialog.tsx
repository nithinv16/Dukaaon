import React, { useEffect, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text, Button, Portal, Modal } from 'react-native-paper';
import { MaterialIcons } from '@expo/vector-icons';
import { supabase } from '../../services/supabase/supabase';
import { useAuthStore } from '../../store/auth';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { callSupport, whatsappSupport } from '../../constants/support';
import { userFacingError, withTimeout, translateNow } from '../../utils/userFacingError';
import { RADIUS, SF } from '../../constants/shopfront';
import { authkeyWhatsAppService } from '../../services/whatsapp/AuthkeyWhatsAppService';

/**
 * The retailer may cancel or edit an order until the delivery partner picks it
 * up. The server (retailer_order_changeable) also refuses once the delivery
 * batch is picked up, which the app cannot see from the order row alone.
 */
export const CANCELLABLE_STATUSES = ['pending', 'placed', 'confirmed', 'accepted', 'processing'];
/** Cash orders can be edited; an online-paid order's amount is fixed. */
const EDITABLE_PAYMENT_METHODS = ['cod', 'cash', 'credit'];

export interface CancellableOrder {
  id: string;
  order_number?: string | number | null;
  status?: string | null;
  payment_method?: string | null;
  payment_status?: string | null;
  master_order_id?: string | null;
}

export function canCancelOrder(order: CancellableOrder | null | undefined): boolean {
  return !!order && CANCELLABLE_STATUSES.includes((order.status || '').toLowerCase().trim());
}

/** True when the retailer can change items and quantities (cash orders, before pickup). */
export function canEditOrder(order: CancellableOrder | null | undefined): boolean {
  if (!canCancelOrder(order) || isPaidOrder(order)) return false;
  const method = (order?.payment_method || 'cod').toLowerCase().trim();
  return EDITABLE_PAYMENT_METHODS.includes(method);
}
/** Money already taken: cancelling needs a refund, which only support can do. */
export function isPaidOrder(order: CancellableOrder | null | undefined): boolean {
  const status = (order?.payment_status || '').toLowerCase();
  return status === 'paid' || status === 'completed';
}

const TEXTS = {
  title: 'Cancel this order?',
  paidTitle: 'This order is already paid',
  paidMessage: 'Call support to cancel a paid order. Support will arrange your refund.',
  multiSeller: 'Only this seller\'s order will be cancelled. Your orders from other sellers will continue.',
  sellerTold: 'The seller will be told that you cancelled.',
  confirm: 'Yes, cancel order',
  keep: 'No, keep order',
  callSupport: 'Call Support',
  whatsappSupport: 'WhatsApp Support',
  goBack: 'Go back',
  orderLabel: 'Order',
  noLongerCancellable: 'This order can no longer be cancelled. It has already been picked up for delivery.',
};

interface Props {
  order: CancellableOrder | null;
  visible: boolean;
  onDismiss: () => void;
  /** Called after the order was cancelled on the server. */
  onCancelled: () => void;
}

export function CancelOrderDialog({ order, visible, onDismiss, onCancelled }: Props) {
  const { t } = useInstantTranslation(TEXTS);
  const userId = useAuthStore((state) => state.user?.id);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (visible) setErrorMessage(null);
  }, [visible, order?.id]);

  // Every order has a master order, even with one seller. The "other sellers"
  // note only applies when the master order really has orders from 2+ sellers.
  const [sellerOrderCount, setSellerOrderCount] = useState(1);
  useEffect(() => {
    const masterId = order?.master_order_id;
    if (!visible || !masterId) {
      setSellerOrderCount(1);
      return;
    }
    let alive = true;
    supabase
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .eq('master_order_id', masterId)
      .then(({ count }) => {
        if (alive && typeof count === 'number') setSellerOrderCount(count);
      }, () => {});
    return () => {
      alive = false;
    };
  }, [visible, order?.master_order_id]);
  if (!order) return null;
  const paid = isPaidOrder(order);
  const partOfMultiSeller = !!order.master_order_id && sellerOrderCount > 1;
  const orderNumber = order.order_number ? `${t.orderLabel} #${order.order_number}` : '';

  const notifySeller = async (orderId: string) => {
    // Same mechanism as before: only notify when the seller has a phone; the
    // notify-order-whatsapp edge function resolves everything else server-side.
    try {
      const { data: orderWithSeller } = await supabase
        .from('orders')
        .select('id, seller:profiles!orders_seller_id_fkey(id, phone_number)')
        .eq('id', orderId)
        .single();
      const seller: any = (orderWithSeller as any)?.seller;
      // In-app notice on the seller's Notifications screen; WhatsApp can fail.
      if (seller?.id) {
        await supabase
          .from('seller_notifications')
          .insert({
            seller_id: seller.id,
            type: 'order_cancelled',
            order_id: orderId,
            message: `The shop cancelled order #${order?.order_number ?? ''}.`,
            status: 'unread',
          })
          .then(undefined, () => undefined);
      }
      if (seller?.phone_number) {
        // (static import above: dynamic import() failed at runtime with "Requiring unknown module")
        const result = await authkeyWhatsAppService.notifyOrderCancelledByRetailer(orderId);
        if (!(result.sent > 0)) console.warn('[CancelOrder] WhatsApp cancellation notice not sent');
      }
    } catch (whatsappError) {
      // Never fail the cancellation because the notice failed.
      console.warn('[CancelOrder] Error sending WhatsApp cancellation notice:', whatsappError);
    }
  };

  const handleConfirm = async () => {
    if (busy || paid) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      let query = supabase
        .from('orders')
        .update({ status: 'cancelled', cancellation_reason: 'Cancelled by user' })
        .eq('id', order.id)
        // Guard against the seller confirming in the meantime.
        .in('status', CANCELLABLE_STATUSES);
      if (userId) query = query.eq('user_id', userId);

      const { data, error } = await withTimeout(query.select('id'), 15000);
      if (error) throw error;
      if (!data || data.length === 0) {
        setErrorMessage(t.noLongerCancellable);
        return;
      }

      void notifySeller(order.id);
      onCancelled();
    } catch (error) {
      console.error('[CancelOrder] Error cancelling order:', error);
      const message = String((error as any)?.message || '');
      setErrorMessage(
        message.includes('ORDER_PICKED_UP')
          ? t.noLongerCancellable
          : userFacingError(error, 'Could not cancel the order. Please try again.')
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Portal>
      <Modal overlayAccessibilityLabel={translateNow('Close')}
        visible={visible}
        onDismiss={busy ? undefined : onDismiss}
        dismissable={!busy}
        contentContainerStyle={styles.modalContainer}
      >
        <View style={styles.modalContent}>
          <View style={styles.iconCircle}>
            <MaterialIcons name={paid ? 'support-agent' : 'warning'} size={32} color={SF.danger} />
          </View>
          <Text style={styles.title}>{paid ? t.paidTitle : t.title}</Text>
          {!!orderNumber && <Text style={styles.orderNumber}>{orderNumber}</Text>}

          {paid ? (
            <Text style={styles.message}>{t.paidMessage}</Text>
          ) : (
            <>
              {partOfMultiSeller && <Text style={styles.message}>{t.multiSeller}</Text>}
              <Text style={styles.message}>{t.sellerTold}</Text>
            </>
          )}

          {!!errorMessage && (
            <Text style={styles.errorText} accessibilityLiveRegion="polite">
              {errorMessage}
            </Text>
          )}

          <View style={styles.actions}>
            {paid ? (
              <>
                <Button
                  mode="contained"
                  icon="phone"
                  onPress={() => callSupport()}
                  buttonColor={SF.awning}
                  textColor={SF.paper}
                  style={styles.button}
                  contentStyle={styles.buttonContent}
                  labelStyle={styles.buttonLabel}
                >
                  {t.callSupport}
                </Button>
                <Button
                  mode="outlined"
                  icon="whatsapp"
                  onPress={() =>
                    whatsappSupport(`Please cancel my paid order ${order.order_number ?? order.id} and refund me.`)
                  }
                  textColor={SF.cocoa}
                  style={[styles.button, styles.outlined]}
                  contentStyle={styles.buttonContent}
                  labelStyle={styles.buttonLabel}
                >
                  {t.whatsappSupport}
                </Button>
                <Button
                  mode="text"
                  onPress={onDismiss}
                  textColor={SF.cocoa}
                  style={styles.button}
                  contentStyle={styles.buttonContent}
                  labelStyle={styles.buttonLabel}
                >
                  {t.goBack}
                </Button>
              </>
            ) : (
              <>
                <Button
                  mode="contained"
                  onPress={handleConfirm}
                  loading={busy}
                  disabled={busy}
                  buttonColor={SF.danger}
                  textColor={SF.paper}
                  style={styles.button}
                  contentStyle={styles.buttonContent}
                  labelStyle={styles.buttonLabel}
                >
                  {t.confirm}
                </Button>
                <Button
                  mode="outlined"
                  onPress={onDismiss}
                  disabled={busy}
                  textColor={SF.cocoa}
                  style={[styles.button, styles.outlined]}
                  contentStyle={styles.buttonContent}
                  labelStyle={styles.buttonLabel}
                >
                  {t.keep}
                </Button>
              </>
            )}
          </View>
        </View>
      </Modal>
    </Portal>
  );
}

const styles = StyleSheet.create({
  modalContainer: {
    margin: 20,
    justifyContent: 'center',
  },
  modalContent: {
    backgroundColor: SF.paper,
    borderRadius: RADIUS.xl,
    padding: 24,
    alignItems: 'center',
    elevation: 5,
  },
  iconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#FBE9E7', // danger tint (danger text on it 5.6:1)
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    color: SF.cocoa,
    marginBottom: 6,
    textAlign: 'center',
  },
  orderNumber: {
    fontSize: 16,
    color: SF.ink2,
    marginBottom: 12,
    textAlign: 'center',
  },
  message: {
    fontSize: 16,
    color: SF.cocoa,
    textAlign: 'center',
    marginBottom: 12,
    lineHeight: 22,
  },
  errorText: {
    fontSize: 16,
    color: SF.danger,
    textAlign: 'center',
    marginBottom: 12,
    fontWeight: '600',
  },
  actions: {
    width: '100%',
    gap: 10,
    marginTop: 8,
  },
  button: {
    borderRadius: RADIUS.lg,
  },
  outlined: {
    borderWidth: 1.5,
    borderColor: SF.line,
  },
  buttonContent: {
    minHeight: 52,
  },
  buttonLabel: {
    fontSize: 16,
    fontWeight: '700',
  },
});

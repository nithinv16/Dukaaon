/**
 * PendingPaymentBanner: "Payment not confirmed for your order ₹X".
 *
 * Shows when the signed-in buyer has an online payment the server has not
 * confirmed:
 *   1. a Razorpay callback saved on this phone (services/payment/pendingPayment),
 *      e.g. the app was killed or lost network while verifying; or
 *   2. one of their own online orders still waiting for payment, started in the
 *      last few minutes (the sheet was opened but no callback came back).
 *
 * "Check status" re-runs server verification with the saved callback. Without
 * one there is nothing to verify, so it re-reads the order and otherwise points
 * to support. No props: mount it at the top of any screen.
 */
import React, { useCallback, useRef, useState } from 'react';
import { View, StyleSheet, Pressable, Text } from 'react-native';
import { ActivityIndicator } from 'react-native-paper';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';
import { supabase } from '../../services/supabase/supabase';
import { useAuthStore } from '../../store/auth';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { withTimeout } from '../../utils/userFacingError';
import { callSupport } from '../../constants/support';
import { SF, RADIUS, SPACE, TYPE, MIN_TOUCH } from '../../constants/shopfront';
import { DisplayText } from '../shopfront/DisplayText';
import { formatRupees } from '../shopfront/PackTile';
import {
  PendingPaymentRecord,
  loadPendingPayment,
  reverifyPendingPayment,
  isOrderPaid,
  notifySellersOfPaidOrder,
} from '../../services/payment/pendingPayment';
import {
  PAYMENT_NOT_TAKEN_MESSAGE,
  PAYMENT_UNKNOWN_MESSAGE,
} from '../../services/payment/razorpayService';

const TEXTS = {
  title: 'Payment not confirmed for your order ₹{amount}',
  body: "Don't pay again. Tap Check status to confirm your payment.",
  checkStatus: 'Check status',
  dismiss: 'Dismiss',
  callSupport: 'Call support',
  viewOrders: 'View my orders',
  confirmed: 'Payment confirmed. Your order is placed. Check your cart before ordering again.',
  notTaken: PAYMENT_NOT_TAKEN_MESSAGE,
  stillChecking: PAYMENT_UNKNOWN_MESSAGE,
  rejected: 'We could not confirm this payment. Please call support before paying again.',
  noSavedData:
    "We could not find the payment details on this phone. If money left your account, call support. Don't pay again.",
};

/** Online orders started this recently may still be in flight. */
const RECENT_ORDER_WINDOW_MS = 20 * 60 * 1000;

type Pending =
  | { kind: 'record'; key: string; amount: number; record: PendingPaymentRecord }
  | { kind: 'order'; key: string; amount: number; orderId?: string; masterOrderId?: string };

type Result = 'confirmed' | 'notTaken' | 'stillChecking' | 'rejected' | 'noSavedData' | null;

// Dismissed for this app session (survives moving between screens).
const dismissedKeys = new Set<string>();

async function findRecentPendingOrder(userId: string): Promise<Pending | null> {
  try {
    const since = new Date(Date.now() - RECENT_ORDER_WINDOW_MS).toISOString();
    const { data, error } = await withTimeout(
      supabase
        .from('orders')
        .select('id, master_order_id, total_amount, delivery_fee, payment_method, payment_initiated_at, status')
        .eq('user_id', userId)
        .eq('payment_status', 'pending')
        .not('payment_method', 'in', '(cash,cod,credit)')
        .gte('payment_initiated_at', since)
        .neq('status', 'cancelled')
        .order('payment_initiated_at', { ascending: false })
        .limit(20),
      15000
    );
    if (error || !Array.isArray(data) || data.length === 0) return null;

    const first: any = data[0];
    if (first.master_order_id) {
      // One payment covers every child order of the master order.
      const amount = data
        .filter((o: any) => o.master_order_id === first.master_order_id)
        .reduce((sum: number, o: any) => sum + Number(o.total_amount || 0) + Number(o.delivery_fee || 0), 0);
      return { kind: 'order', key: `m:${first.master_order_id}`, amount, masterOrderId: first.master_order_id };
    }
    return {
      kind: 'order',
      key: `o:${first.id}`,
      amount: Number(first.total_amount || 0) + Number(first.delivery_fee || 0),
      orderId: first.id,
    };
  } catch (e) {
    console.warn('[PendingPaymentBanner] Could not check recent orders:', e);
    return null;
  }
}

export function PendingPaymentBanner() {
  const { t } = useInstantTranslation(TEXTS);
  const router = useRouter();
  const userId = useAuthStore(state => state.user?.id);
  const [pending, setPending] = useState<Pending | null>(null);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const loadId = useRef(0);

  const load = useCallback(async () => {
    const id = ++loadId.current;
    if (!userId) {
      setPending(null);
      return;
    }
    const record = await loadPendingPayment(userId);
    let next: Pending | null = record
      ? {
          kind: 'record',
          key: `r:${record.razorpay_payment_id}`,
          amount: Number(record.amount || 0),
          record,
        }
      : await findRecentPendingOrder(userId);
    if (next && dismissedKeys.has(next.key)) next = null;
    if (id === loadId.current) {
      setPending(next);
      setResult(null);
    }
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const handleCheck = async () => {
    if (!pending || checking) return;
    setChecking(true);
    try {
      if (pending.kind === 'record') {
        const outcome = await reverifyPendingPayment(pending.record, userId);
        if (outcome.status === 'paid') {
          await notifySellersOfPaidOrder({
            orderId: pending.record.orderId,
            masterOrderId: pending.record.masterOrderId,
          });
          setResult('confirmed');
        } else if (outcome.status === 'failed') {
          setResult('notTaken');
        } else if (outcome.status === 'rejected') {
          setResult('rejected');
        } else {
          setResult('stillChecking');
        }
        return;
      }
      const paid = await isOrderPaid({ orderId: pending.orderId, masterOrderId: pending.masterOrderId });
      if (paid) {
        // Paid by an earlier verification that never reached the success screen.
        await notifySellersOfPaidOrder({ orderId: pending.orderId, masterOrderId: pending.masterOrderId });
        setResult('confirmed');
      } else {
        setResult('noSavedData');
      }
    } catch (e) {
      console.error('[PendingPaymentBanner] Status check failed:', e);
      setResult('stillChecking');
    } finally {
      setChecking(false);
    }
  };

  const dismiss = () => {
    if (pending) dismissedKeys.add(pending.key);
    setPending(null);
    setResult(null);
  };

  if (!pending) return null;

  const done = result === 'confirmed' || result === 'notTaken';
  const needsSupport = result === 'rejected' || result === 'noSavedData' || result === 'stillChecking';
  const message = result ? t[result] : t.body;

  return (
    <View
      style={[styles.banner, result === 'confirmed' && styles.bannerSuccess]}
      accessibilityLiveRegion="polite"
    >
      <View style={styles.headerRow}>
        <MaterialCommunityIcons
          name={result === 'confirmed' ? 'check-circle-outline' : 'clock-alert-outline'}
          size={26}
          color={result === 'confirmed' ? SF.save : SF.awning}
          style={styles.headerIcon}
        />
        {result === 'confirmed' ? (
          <Text style={styles.confirmedText}>{t.confirmed}</Text>
        ) : (
          <DisplayText style={styles.title}>
            {t.title.replace('{amount}', formatRupees(pending.amount).slice(1))}
          </DisplayText>
        )}
        <Pressable
          onPress={dismiss}
          style={styles.closeButton}
          android_ripple={{ color: SF.cream2, borderless: true }}
          accessibilityRole="button"
          accessibilityLabel={t.dismiss}
        >
          <MaterialCommunityIcons name="close" size={24} color={SF.ink} />
        </Pressable>
      </View>

      {result !== 'confirmed' && <Text style={styles.body}>{message}</Text>}

      <View style={styles.actions}>
        {!done && (
          <BannerButton
            kind="primary"
            label={t.checkStatus}
            onPress={handleCheck}
            disabled={checking}
            loading={checking}
          />
        )}
        {needsSupport && (
          <BannerButton kind="secondary" icon="phone-outline" label={t.callSupport} onPress={() => callSupport()} />
        )}
        {result === 'confirmed' && (
          <BannerButton
            kind="primary"
            label={t.viewOrders}
            onPress={() => {
              dismiss();
              router.push('/(main)/orders');
            }}
          />
        )}
        {done && <BannerButton kind="secondary" label={t.dismiss} onPress={dismiss} />}
      </View>
    </View>
  );
}

/** Primary = awning fill with a white display label; secondary = white with a line border. */
function BannerButton({
  kind,
  label,
  onPress,
  icon,
  disabled,
  loading,
}: {
  kind: 'primary' | 'secondary';
  label: string;
  onPress: () => void;
  icon?: string;
  disabled?: boolean;
  loading?: boolean;
}) {
  const primary = kind === 'primary';
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      android_ripple={{ color: SF.cream2 }}
      style={[styles.button, primary ? styles.buttonPrimary : styles.buttonSecondary]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, busy: !!loading }}
    >
      {loading ? (
        <ActivityIndicator size="small" color={primary ? SF.paper : SF.awning} style={styles.buttonIcon} />
      ) : icon ? (
        <MaterialCommunityIcons name={icon as any} size={20} color={primary ? SF.paper : SF.cocoa} style={styles.buttonIcon} />
      ) : null}
      {primary ? (
        <DisplayText style={styles.buttonLabelPrimary}>{label}</DisplayText>
      ) : (
        <Text style={styles.buttonLabelSecondary}>{label}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banner: {
    backgroundColor: SF.cream,
    borderRadius: RADIUS.lg,
    paddingVertical: SPACE.md,
    paddingLeft: 14,
    paddingRight: 6,
    marginHorizontal: SPACE.lg,
    marginVertical: SPACE.sm,
  },
  bannerSuccess: {
    backgroundColor: SF.wash,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerIcon: {
    marginRight: 10,
  },
  title: {
    flex: 1,
    fontSize: 18,
    lineHeight: 24,
    color: SF.cocoa,
  },
  confirmedText: {
    ...TYPE.label,
    flex: 1,
    fontSize: 16,
    lineHeight: 22,
    color: SF.cocoa,
  },
  closeButton: {
    minWidth: MIN_TOUCH,
    minHeight: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    ...TYPE.body,
    marginTop: SPACE.xs,
    marginRight: SPACE.sm,
    color: SF.ink,
  },
  actions: {
    marginTop: SPACE.md,
    marginRight: SPACE.sm,
  },
  button: {
    minHeight: 52,
    borderRadius: RADIUS.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    paddingVertical: SPACE.sm,
    marginBottom: SPACE.sm,
    overflow: 'hidden',
  },
  buttonPrimary: {
    backgroundColor: SF.awning,
  },
  buttonSecondary: {
    backgroundColor: SF.paper,
    borderWidth: 1.5,
    borderColor: SF.line,
  },
  buttonIcon: {
    marginRight: SPACE.sm,
  },
  buttonLabelPrimary: {
    ...TYPE.button,
    color: SF.paper,
    textAlign: 'center',
  },
  buttonLabelSecondary: {
    ...TYPE.label,
    fontSize: 16,
    color: SF.cocoa,
    textAlign: 'center',
    flexShrink: 1,
  },
});

export default PendingPaymentBanner;

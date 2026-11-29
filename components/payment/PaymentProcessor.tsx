import React, { useState, useEffect } from 'react';
import { View, StyleSheet, Text, Pressable } from 'react-native';
import { ActivityIndicator } from 'react-native-paper';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { PaymentMethodType } from '../../types/payment';

import { useAuthStore } from '../../store/auth';
import { useRouter } from 'expo-router';
import {
  razorpayService,
  isPaymentFlowError,
  PaymentFailureKind,
  PAYMENT_UNKNOWN_MESSAGE,
} from '../../services/payment/razorpayService';
import { beginCriticalFlow } from '../../hooks/useOtaUpdates';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { translateNow } from '../../utils/userFacingError';
import { callSupport } from '../../constants/support';
import { SF, RADIUS, SPACE, TYPE } from '../../constants/shopfront';
import { DisplayText } from '../shopfront/DisplayText';

const TEXTS = {
  starting: 'Opening payment…',
  startingSub: 'Please wait. Do not close the app.',
  checking: 'Checking your payment…',
  failedTitle: "Payment didn't go through",
  unknownTitle: 'Payment not confirmed yet',
  retry: 'Try again',
  payCod: 'Pay with cash on delivery instead',
  changeMethod: 'Change payment method',
  checkStatus: 'Check payment status',
  callSupport: 'Call support',
};

export interface PaymentFailure {
  kind: PaymentFailureKind;
  /** Translated, plain message for the buyer. */
  message: string;
}

interface PaymentProcessorProps {
  /**
   * Total shown to the buyer, in rupees. Display and cross-check only: the
   * charged amount is computed server-side from the order row.
   */
  amount: number;
  /** Internal `orders.id` — single-seller. Exactly one id is required. */
  orderId?: string;
  /** Internal `master_orders.id` — multi-seller. */
  masterOrderId?: string;
  paymentMethod: PaymentMethodType;
  paymentDetails: {
    upi_id?: string;
    card_last4?: string;
    preferred_upi_app?: string; // Preferred UPI app ID
  };
  onSuccess: (paymentData: {
    razorpay_payment_id: string;
    razorpay_order_id: string;
    razorpay_signature: string;
  }) => void;
  onFailure: (failure: PaymentFailure) => void;
  /** Shown as "Pay with Cash on Delivery instead" when the payment did not go through. */
  onPayWithCod?: () => void;
  /** Shown as "Check payment status" when the outcome is unknown. */
  onCheckStatus?: () => void;
  forceUpi?: boolean; // If true, pre-select UPI method to show UPI apps directly
}

export function PaymentProcessor({
  amount,
  orderId,
  masterOrderId,
  paymentMethod,
  paymentDetails,
  onSuccess,
  onFailure,
  onPayWithCod,
  onCheckStatus,
  forceUpi = false,
}: PaymentProcessorProps) {
  const { t } = useInstantTranslation(TEXTS);
  const [status, setStatus] = useState<'processing' | 'success' | 'failed'>('processing');
  const [failure, setFailure] = useState<PaymentFailure | null>(null);
  const user = useAuthStore(state => state.user);
  const router = useRouter();

  // Block OTA update restarts while a payment is in flight.
  //
  // Guarded here as well as in the checkout screen because this component is what
  // actually opens the Razorpay sheet, and it is reachable from more than one
  // place. The counter in useOtaUpdates is reference-counted, so the nested
  // checkout + processor case releases correctly.
  useEffect(() => beginCriticalFlow(), []);

  // Auto-trigger payment when component mounts
  useEffect(() => {
    if (status === 'processing') {
      processPayment();
    }
  }, []);

  const processPayment = async () => {
    try {
      // A payment must always be attached to a real, already-created order, so
      // the captured money can be bound to something. The service refuses to
      // open the sheet without one.

      // For Razorpay, use the Razorpay service
      // For other payment methods (upi, card, netbanking), also route through Razorpay
      // since Razorpay supports all these payment methods
      const actualPaymentMethod = paymentMethod === 'razorpay' 
        ? 'upi' // Default to UPI for Razorpay, user can choose in Razorpay UI
        : paymentMethod;

      // Format phone number for Razorpay (requires +91 prefix)
      // User's phone_number is stored without prefix, so add +91 if missing
      let formattedContact = '';
      if (user?.phone_number) {
        const phone = user.phone_number.trim();
        // If phone doesn't start with +91, add it
        if (phone.startsWith('+91')) {
          formattedContact = phone;
        } else if (phone.startsWith('91') && phone.length === 12) {
          // If it starts with 91 but no +, add +
          formattedContact = '+' + phone;
        } else if (phone.length === 10) {
          // If it's a 10-digit number, add +91 prefix
          formattedContact = '+91' + phone;
        } else {
          // Use as-is if it's already formatted or doesn't match expected patterns
          formattedContact = phone.startsWith('+') ? phone : '+91' + phone;
        }
      }

      // CRITICAL: Razorpay requires contact (mobile number) for UPI payments
      // If contact is missing, Razorpay will prompt user to enter it manually
      if (!formattedContact) {
        console.warn('[PaymentProcessor] Warning: No phone number found for user. Razorpay will prompt for mobile number.');
      }

      const response = await razorpayService.initializePayment({
        amount,
        orderId,
        masterOrderId,
        paymentMethod: actualPaymentMethod,
        userDetails: {
          // Get name from business_details.ownerName or business_details.shopName, or use empty string
          name: user?.business_details?.ownerName || 
                user?.business_details?.shopName || 
                '',
          email: user?.email || '',
          contact: formattedContact, // Use formatted phone number with +91 prefix
        },
        forceUpi: forceUpi || paymentDetails.preferred_upi_app !== undefined, // Force UPI if explicitly requested or preferred app is set
      });

      // Hand the callback triple over immediately. The checkout screen saves it
      // to the device before verifying, so a delay here would only widen the
      // window in which an app kill loses the proof of payment.
      setStatus('success');
      onSuccess({
        razorpay_payment_id: response.razorpay_payment_id,
        razorpay_order_id: response.razorpay_order_id,
        razorpay_signature: response.razorpay_signature,
      });
    } catch (error: any) {
      console.error('Payment processing error:', error);

      // The service classifies every failure. Anything else is unexpected, so
      // assume the worst for the buyer's money: unknown, do not pay again.
      const next: PaymentFailure = isPaymentFlowError(error)
        ? { kind: error.kind, message: error.userMessage }
        : { kind: 'unknown', message: translateNow(PAYMENT_UNKNOWN_MESSAGE) };

      setFailure(next);
      setStatus('failed');
      onFailure(next);
    }
  };

  const retry = () => {
    // Same order id: razorpay-function reuses the Razorpay order already bound
    // to it, so a retry can never create a second collectable order.
    setFailure(null);
    setStatus('processing');
    processPayment();
  };

  const isUnknown = failure?.kind === 'unknown';
  const isHandOff = failure?.kind === 'already_paid' || failure?.kind === 'order_missing';

  return (
    <View style={styles.container}>
      {status === 'processing' && (
        <>
          <ActivityIndicator size="large" color={SF.awning} />
          <Text style={styles.text}>{t.starting}</Text>
          <Text style={styles.subtext}>{t.startingSub}</Text>
        </>
      )}

      {status === 'success' && (
        <>
          <ActivityIndicator size="large" color={SF.awning} />
          <Text style={styles.text}>{t.checking}</Text>
          <Text style={styles.subtext}>{t.startingSub}</Text>
        </>
      )}

      {status === 'failed' && isHandOff && (
        <>
          <ActivityIndicator size="large" color={SF.awning} />
          <Text style={styles.subtext}>{failure?.message}</Text>
        </>
      )}

      {status === 'failed' && !isHandOff && (
        <View style={styles.failedBox} accessibilityLiveRegion="polite">
          <DisplayText style={[styles.errorTitle, !isUnknown && styles.errorTitleFailed]}>
            {isUnknown ? t.unknownTitle : t.failedTitle}
          </DisplayText>
          <Text style={styles.errorSubtext}>{failure?.message}</Text>

          {isUnknown ? (
            <>
              {onCheckStatus && <ActionButton kind="primary" label={t.checkStatus} onPress={onCheckStatus} />}
              <ActionButton kind="secondary" icon="phone-outline" label={t.callSupport} onPress={() => callSupport()} />
            </>
          ) : (
            <>
              <ActionButton kind="primary" label={t.retry} onPress={retry} />
              {onPayWithCod && <ActionButton kind="secondary" icon="cash" label={t.payCod} onPress={onPayWithCod} />}
              <ActionButton
                kind="secondary"
                label={t.changeMethod}
                onPress={() => router.push('/(main)/payment/methods')}
              />
            </>
          )}
        </View>
      )}
    </View>
  );
}

/** Primary = awning fill with a white display label; secondary = white with a line border. */
function ActionButton({
  kind,
  label,
  onPress,
  icon,
}: {
  kind: 'primary' | 'secondary';
  label: string;
  onPress: () => void;
  icon?: string;
}) {
  const primary = kind === 'primary';
  return (
    <Pressable
      onPress={onPress}
      android_ripple={{ color: SF.cream2 }}
      style={[styles.button, primary ? styles.buttonPrimary : styles.buttonSecondary]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      {icon ? (
        <MaterialCommunityIcons
          name={icon as any}
          size={20}
          color={primary ? SF.paper : SF.cocoa}
          style={styles.buttonIcon}
        />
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
  container: {
    padding: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: {
    ...TYPE.label,
    fontSize: 18,
    lineHeight: 24,
    marginTop: SPACE.lg,
    color: SF.cocoa,
    textAlign: 'center',
  },
  subtext: {
    ...TYPE.body,
    marginTop: SPACE.sm,
    color: SF.ink2,
    textAlign: 'center',
  },
  failedBox: {
    width: '100%',
    alignItems: 'stretch',
  },
  errorTitle: {
    color: SF.cocoa,
    fontSize: 20,
    lineHeight: 26,
    marginBottom: SPACE.sm,
    textAlign: 'center',
  },
  errorTitleFailed: {
    color: SF.danger,
  },
  errorSubtext: {
    ...TYPE.body,
    lineHeight: 24,
    color: SF.ink,
    textAlign: 'center',
    marginBottom: 20,
  },
  button: {
    minHeight: 52,
    borderRadius: RADIUS.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    paddingVertical: SPACE.sm,
    marginBottom: SPACE.md,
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

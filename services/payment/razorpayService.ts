import RazorpayCheckout from 'react-native-razorpay';
import { razorpayConfig } from '../../config/razorpay';
import { supabaseConfig } from '../../config/secrets';
import { PaymentMethodType } from '../../types/payment';
import { translateNow, userFacingErrorEnglish } from '../../utils/userFacingError';
import { supabase } from '../../services/supabase/supabase';

/**
 * Plain English messages shown to buyers. Each has a bundled translation in
 * constants/translations/purchase.ts.
 *
 * "No money was taken" is only said where it is true: before the Razorpay sheet
 * opened, or when Razorpay itself reports the payment failed or was cancelled.
 * When the outcome is unknown the buyer is told not to pay again.
 */
export const PAYMENT_NOT_TAKEN_MESSAGE =
  "Payment didn't go through. No money was taken. Try again or choose Cash on Delivery.";
export const PAYMENT_CANCELLED_MESSAGE =
  'Payment cancelled. No money was taken. You can try again or choose Cash on Delivery.';
export const PAYMENT_UNKNOWN_MESSAGE = "We are checking your payment. Don't pay again.";
export const PAYMENT_TOTAL_CHANGED_MESSAGE =
  'The order total changed. Please go back to your cart and check it. No money was taken.';
export const PAYMENT_ALREADY_PAID_MESSAGE = 'This order is already paid.';
export const PAYMENT_ORDER_EXPIRED_MESSAGE =
  'This payment timed out. No money was taken. Tap Pay to start again.';

/**
 * - not_started: the Razorpay sheet never opened. No money was taken.
 * - cancelled: Razorpay reports the buyer cancelled. No money was taken.
 * - failed: Razorpay reports the payment failed. No money was taken.
 * - unknown: the sheet opened and we did not get a clear answer. Do not pay again.
 * - already_paid: the server says this order is already paid.
 * - order_missing: the server no longer has the order (expired). Start again.
 */
export type PaymentFailureKind =
  | 'not_started'
  | 'cancelled'
  | 'failed'
  | 'unknown'
  | 'already_paid'
  | 'order_missing';

const MESSAGE_FOR_KIND: Record<PaymentFailureKind, string> = {
  not_started: PAYMENT_NOT_TAKEN_MESSAGE,
  cancelled: PAYMENT_CANCELLED_MESSAGE,
  failed: PAYMENT_NOT_TAKEN_MESSAGE,
  unknown: PAYMENT_UNKNOWN_MESSAGE,
  already_paid: PAYMENT_ALREADY_PAID_MESSAGE,
  order_missing: PAYMENT_ORDER_EXPIRED_MESSAGE,
};

/**
 * Error thrown by this service. `message` is plain English for the buyer
 * (never technical); `userMessage` is the same text translated. Technical
 * details are logged, not attached.
 */
export class PaymentFlowError extends Error {
  readonly kind: PaymentFailureKind;
  readonly userMessage: string;
  readonly code?: string;

  constructor(kind: PaymentFailureKind, englishMessage?: string, code?: string) {
    const english = englishMessage || MESSAGE_FOR_KIND[kind];
    super(english);
    this.name = 'PaymentFlowError';
    this.kind = kind;
    this.code = code;
    this.userMessage = translateNow(english);
  }
}

export function isPaymentFlowError(error: unknown): error is PaymentFlowError {
  return !!error && (error as any).name === 'PaymentFlowError' && typeof (error as any).kind === 'string';
}

/** A "no money taken" error for failures before the sheet opens (offline/timeout get their own wording). */
function notStarted(cause: unknown, code?: string): PaymentFlowError {
  return new PaymentFlowError('not_started', userFacingErrorEnglish(cause, PAYMENT_NOT_TAKEN_MESSAGE), code);
}

export interface RazorpayPaymentOptions {
  /**
   * The total shown to the buyer, in rupees. This does NOT authorize the
   * charge — the server computes the payable amount from the order row. It is
   * passed only so a disagreement with the server can be caught before the
   * sheet opens, rather than the buyer being charged something they never saw.
   */
  amount: number;
  /** Internal `orders.id` — single-seller. Exactly one id is required. */
  orderId?: string;
  /** Internal `master_orders.id` — multi-seller. */
  masterOrderId?: string;
  paymentMethod: PaymentMethodType;
  userDetails: {
    name: string;
    email: string;
    contact: string;
  };
  description?: string;
  prefill?: {
    email?: string;
    contact?: string;
    name?: string;
  };
  notes?: Record<string, string>;
  forceUpi?: boolean; // If true, pre-select UPI method to show UPI apps directly
}

export interface RazorpayPaymentResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

export interface RazorpayOrderResponse {
  id: string;
  entity: string;
  amount: number;
  amount_paid: number;
  amount_due: number;
  currency: string;
  receipt: string;
  status: string;
  attempts: number;
  created_at: number;
}

/**
 * What the server decided this order costs. The amount is authoritative: it is
 * derived from the order row in the database, not from anything the app sent.
 */
export interface ServerPaymentOrder {
  razorpayOrderId: string;
  amountInPaise: number;
  currency: string;
}

class RazorpayServiceClass {
  private readonly keyId: string;
  private readonly merchantName: string;
  private readonly supabaseUrl: string;

  constructor() {
    this.keyId = razorpayConfig.keyId;
    this.merchantName = razorpayConfig.merchantName;
    
    // Single source of truth. `process.env.SUPABASE_URL` never resolved at
    // runtime (only EXPO_PUBLIC_* reach the bundle), so this previously always
    // fell through to a hardcoded project URL.
    this.supabaseUrl = supabaseConfig.url;
    
    // Debug: Log the actual key ID being used (first 15 chars for security)
    console.log('[RazorpayService] Initialized with Key ID:', 
      this.keyId ? `${this.keyId.substring(0, 15)}... (length: ${this.keyId.length})` : 'NOT SET'
    );
    
    if (!this.keyId) {
      console.warn('[RazorpayService] Warning: Razorpay Key ID is not configured');
    } else if (this.keyId.length < 14) {
      console.error('[RazorpayService] ERROR: Key ID is too short!', {
        keyId: this.keyId,
        length: this.keyId.length,
        expected: '14+ characters',
        source: 'Check EXPO_PUBLIC_RAZORPAY_KEY_ID environment variable or app.config.js',
        fix: 'Restart app with --clear flag: npx expo start --clear'
      });
    }
  }

  /**
   * Ask the server to create (or reuse) the Razorpay order for an internal
   * order, and to tell us what that order costs.
   *
   * The app deliberately sends no amount and no receipt. The payable amount is
   * computed in the database from the order row and bound to the returned
   * Razorpay order id, so the app cannot influence what is charged and a
   * captured payment cannot later be applied to a different order.
   */
  async createRazorpayOrder(
    target: { orderId?: string; masterOrderId?: string },
    notes?: Record<string, string>
  ): Promise<ServerPaymentOrder> {
    const { orderId, masterOrderId } = target;

    if (!orderId && !masterOrderId) {
      console.error('[RazorpayService] Cannot start a payment without an order.');
      throw new PaymentFlowError('not_started', undefined, 'NO_ORDER');
    }
    if (orderId && masterOrderId) {
      console.error('[RazorpayService] Provide either an order id or a master order id, not both.');
      throw new PaymentFlowError('not_started', undefined, 'BOTH_ORDER_IDS');
    }

    try {
      // Import supabase client dynamically to avoid circular dependencies
      // (static import above: dynamic import() failed at runtime with "Requiring unknown module")
      
      // Get current session for authentication
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      
      if (sessionError || !session) {
        console.error('[RazorpayService] No session for payment:', sessionError);
        throw new PaymentFlowError(
          'not_started',
          'Please log in again to pay. No money was taken.',
          'NO_SESSION'
        );
      }

      console.log('[RazorpayService] Requesting Razorpay order from Edge Function...');

      // Call Supabase Edge Function to create Razorpay order
      const { data, error } = await supabase.functions.invoke('razorpay-function', {
        body: {
          ...(orderId ? { order_id: orderId } : { master_order_id: masterOrderId }),
          notes,
        },
      });

      if (error) {
        // Log detailed error information
        console.error('[RazorpayService] Edge Function error details:', {
          error,
          message: error.message,
          context: error.context,
          status: error.status,
          // Try to get response body if available
          response: (error as any).response,
        });
        
        // Read the function's JSON body (code / message) for classification.
        // Technical details are logged only; the buyer sees plain text.
        let errorBody: any = null;
        try {
          const ctx: any = (error as any).context;
          if (ctx && typeof ctx.json === 'function') {
            errorBody = await (typeof ctx.clone === 'function' ? ctx.clone() : ctx).json();
          }
        } catch {
          // Body not JSON or already read.
        }
        const statusCode = (error as any).context?.status || (error as any).status || (error as any).statusCode;
        const detail = String(errorBody?.message || errorBody?.error || '').toLowerCase();
        console.error('[RazorpayService] Payment could not start:', {
          statusCode,
          code: errorBody?.code,
          detail,
        });

        // create_payment_intent refuses an order that is already paid.
        if (detail.includes('already paid')) {
          throw new PaymentFlowError('already_paid', undefined, 'ALREADY_PAID');
        }
        // The order no longer exists (e.g. removed as abandoned). Only trust
        // this when the function itself answered, not a gateway 404.
        if (errorBody?.code === 'PAYMENT_INTENT_FAILED' && statusCode === 404) {
          throw new PaymentFlowError('order_missing', undefined, 'ORDER_MISSING');
        }
        if (statusCode === 401) {
          throw new PaymentFlowError(
            'not_started',
            'Please log in again to pay. No money was taken.',
            'UNAUTHORIZED'
          );
        }
        // Network failures reaching the function get the no-internet wording.
        throw notStarted(error, `HTTP_${statusCode || 'unknown'}`);
      }

      if (!data || !data.order_id) {
        console.error('[RazorpayService] Invalid response from razorpay-function:', data);
        throw new PaymentFlowError('not_started', undefined, 'INVALID_RESPONSE');
      }

      const amountInPaise = Number(data.amount);
      if (!Number.isFinite(amountInPaise) || amountInPaise <= 0) {
        // Without a server amount there is nothing safe to charge: falling back
        // to a client figure is the exact hole this flow closes.
        console.error('[RazorpayService] Server did not return a payable amount:', data);
        throw new PaymentFlowError('not_started', undefined, 'NO_AMOUNT');
      }

      console.log('[RazorpayService] Razorpay order ready:', {
        razorpayOrderId: data.order_id,
        amountInPaise,
        reused: data.reused === true,
      });

      return {
        razorpayOrderId: data.order_id,
        amountInPaise,
        currency: data.currency || 'INR',
      };
    } catch (error: any) {
      console.error('[RazorpayService] Error in createRazorpayOrder:', error);
      if (isPaymentFlowError(error)) throw error;
      throw notStarted(error, 'CREATE_ORDER_FAILED');
    }
  }

  /**
   * Initialize Razorpay payment
   * This opens the Razorpay checkout UI
   */
  async initializePayment(options: RazorpayPaymentOptions): Promise<RazorpayPaymentResponse> {
    // Everything that fails before the sheet opens means no money moved.
    let sheetOpened = false;
    try {
      if (!this.keyId) {
        throw new Error('Razorpay Key ID is not configured');
      }

      // Validate key format - Razorpay keys are typically 14+ characters
      if (!this.keyId.startsWith('rzp_')) {
        throw new Error(`Invalid Razorpay Key ID format. Must start with 'rzp_'. Current: ${this.keyId.substring(0, 10)}...`);
      }
      
      // Check if key ID looks incomplete (too short)
      // Minimum valid Razorpay key is around 14 characters (rzp_live_xxxxx)
      if (this.keyId.length < 14) {
        const errorMsg = `Invalid Razorpay Key ID: Key appears incomplete (${this.keyId.length} characters). Expected format: rzp_live_xxxxxxxxxxxxx or rzp_test_xxxxxxxxxxxxx. Please check your EXPO_PUBLIC_RAZORPAY_KEY_ID environment variable.`;
        console.error('[RazorpayService]', errorMsg);
        console.error('[RazorpayService] Current Key ID:', this.keyId);
        throw new Error(errorMsg);
      }

      const internalOrderId = options.orderId;
      const internalMasterOrderId = options.masterOrderId;

      if (!internalOrderId && !internalMasterOrderId) {
        throw new Error('Cannot start a payment without an order.');
      }

      // Used for the description and notes only — never to authorize an amount.
      const orderReference = (internalOrderId ?? internalMasterOrderId)!;

      // Step 1: the server creates the Razorpay order, binds it to this order,
      // and tells us what it costs.
      //
      // A failure here aborts the payment. Previously the code fell through with
      // an empty order id "to be helpful", which meant the sheet could open for
      // a charge that no internal order was bound to. There is no safe way to
      // continue without the server's answer.
      const serverOrder = await this.createRazorpayOrder(
        { orderId: internalOrderId, masterOrderId: internalMasterOrderId },
        {
          payment_method: options.paymentMethod,
          ...options.notes,
        }
      );

      const amountInPaise = serverOrder.amountInPaise;
      const razorpayOrderId = serverOrder.razorpayOrderId;

      // Validate amount
      if (amountInPaise < 100) {
        throw new Error('Minimum payment amount is ₹1.00');
      }

      // The buyer must be charged exactly what the screen showed them. A drift
      // means the cart and the stored order disagree, so stop and let them look
      // rather than silently charging a different number.
      const displayedPaise = Math.round(Number(options.amount) * 100);
      if (
        Number.isFinite(displayedPaise) &&
        Math.abs(displayedPaise - amountInPaise) > 1
      ) {
        console.error('[RazorpayService] Cart total disagrees with the server order', {
          displayedPaise,
          serverPaise: amountInPaise,
        });
        throw new PaymentFlowError(
          'not_started',
          PAYMENT_TOTAL_CHANGED_MESSAGE,
          'TOTAL_CHANGED'
        );
      }

      // Validate key ID format
      if (this.keyId.length < 14 || !this.keyId.startsWith('rzp_')) {
        throw new Error(`Invalid Razorpay Key ID format. Expected format: rzp_live_xxxxx or rzp_test_xxxxx. Current: ${this.keyId.substring(0, 10)}...`);
      }

      // Step 2: Prepare Razorpay checkout options
      // IMPORTANT: Do NOT specify 'method' field to show ALL payment methods
      // When method is not specified, Razorpay shows all available methods
      // UPI Intent flow (direct app redirection) works automatically when:
      // 1. Android queries are configured in AndroidManifest (we added them in app.config.js)
      // 2. UPI apps are installed on the device
      // 3. User selects UPI as payment method
      const razorpayOptions: any = {
        description: options.description || `${this.merchantName} - Order ${orderReference}`,
        currency: 'INR',
        key: this.keyId,
        amount: amountInPaise,
        name: this.merchantName,
        prefill: {
          email: options.userDetails.email || options.prefill?.email || '',
          // CRITICAL: Razorpay requires contact (mobile number) in format: +{country code}{phone number}
          // Example: +919876543210 (for India)
          // If contact is missing or empty, Razorpay will prompt user to enter it manually
          contact: options.userDetails.contact || options.prefill?.contact || '',
          name: options.userDetails.name || options.prefill?.name || '',
        },
        theme: {
          color: '#FF7D00', // Your app's primary color
        },
        // The receipt on the Razorpay order is set server-side to the payment
        // intent id, which is what ties it back to one internal order.
        notes: {
          ...(internalOrderId
            ? { internal_order_id: internalOrderId }
            : { internal_master_order_id: internalMasterOrderId }),
          payment_method: options.paymentMethod,
          ...options.notes,
        },
      };

      // CRITICAL: React Native SDK UPI Intent Configuration
      // Based on research: React Native SDK behaves differently than Web SDK
      // 
      // Key Findings:
      // 1. Setting 'method' field might prevent UPI apps from showing
      // 2. React Native SDK auto-detects UPI apps when Android queries are configured
      // 3. User must select "UPI" in Razorpay UI first, then UPI apps appear
      // 4. The 'method' field format might not be supported in React Native SDK
      //
      // Solution: Don't set 'method' field - let Razorpay show all methods
      // When user selects UPI, UPI apps (Google Pay, PhonePe, Paytm) will appear
      // if Android queries are properly configured (which they are)
      
      // NOTE: We're NOT setting the method field because:
      // - React Native SDK might not support method: { upi: { flow: 'intent' } } format
      // - Setting method might restrict or break UPI Intent flow
      // - Android queries in AndroidManifest.xml are sufficient for UPI Intent
      // - Razorpay will automatically use UPI Intent when user selects UPI
      
      if (options.forceUpi) {
        console.log('[RazorpayService] Force UPI requested - but not setting method field');
        console.log('[RazorpayService] User will need to select UPI in Razorpay UI to see UPI apps');
        console.log('[RazorpayService] UPI apps will appear when UPI is selected (if Android queries are configured)');
      } else {
        console.log('[RazorpayService] All payment methods will be shown');
        console.log('[RazorpayService] When user selects UPI, UPI apps will appear (if Android queries are configured)');
      }
      
      console.log('[RazorpayService] Razorpay options:', {
        amount: amountInPaise,
        currency: 'INR',
        method: 'NOT SET (all methods will be shown)',
        hasOrderId: !!razorpayOrderId,
        forceUpi: options.forceUpi,
        note: 'User must select UPI in Razorpay UI to see UPI apps',
      });

      // CRITICAL: UPI Intent requires order_id to be present
      // Don't proceed without order_id - it's required for UPI Intent flow
      if (!razorpayOrderId) {
        const errorMsg = 'Razorpay order creation failed. UPI Intent requires order_id. Cannot proceed with payment.';
        console.error('[RazorpayService]', errorMsg);
        throw new Error(errorMsg);
      }
      
      razorpayOptions.order_id = razorpayOrderId;
      console.log('[RazorpayService] Using Razorpay order_id:', razorpayOrderId);

      console.log('[RazorpayService] Initializing payment with options:', {
        amount: amountInPaise,
        currency: razorpayOptions.currency,
        orderId: orderReference,
        razorpayOrderId: razorpayOrderId || 'none',
        paymentMethod: options.paymentMethod,
        keyId: this.keyId.substring(0, 15) + '...', // Log partial key for debugging
        hasOrderId: !!razorpayOrderId,
      });

      // Open Razorpay checkout
      console.log('[RazorpayService] Opening Razorpay checkout...');
      let response;
      sheetOpened = true;
      try {
        response = await RazorpayCheckout.open(razorpayOptions);
        console.log('[RazorpayService] Payment response received:', {
          hasPaymentId: !!response?.razorpay_payment_id,
          hasOrderId: !!response?.razorpay_order_id,
          hasSignature: !!response?.razorpay_signature,
        });
      } catch (checkoutError: any) {
        // Log the full error structure
        console.error('[RazorpayService] Razorpay checkout error:', {
          error: checkoutError,
          errorString: JSON.stringify(checkoutError, null, 2),
          code: checkoutError?.code,
          description: checkoutError?.description,
          message: checkoutError?.message,
          errorObject: checkoutError?.error,
          keyId: this.keyId.substring(0, 15) + '...',
          amount: amountInPaise,
          hasOrderId: !!razorpayOrderId,
        });
        throw checkoutError;
      }

      // Check if response is valid
      if (!response || !response.razorpay_payment_id) {
        // The sheet closed "successfully" without a payment id: we cannot tell
        // whether money moved.
        console.error('[RazorpayService] Invalid payment response from Razorpay');
        throw new PaymentFlowError('unknown', undefined, 'NO_PAYMENT_ID');
      }

      // Razorpay returns payment details
      return {
        razorpay_payment_id: response.razorpay_payment_id,
        // Fall back to the server-created Razorpay order id, never to the
        // internal order id: the signature is over the Razorpay order.
        razorpay_order_id: response.razorpay_order_id || razorpayOrderId,
        razorpay_signature: response.razorpay_signature,
      };
    } catch (error: any) {
      // Log comprehensive error details for debugging
      console.error('[RazorpayService] Payment initialization error - Full details:', {
        error,
        errorType: typeof error,
        errorKeys: error ? Object.keys(error) : [],
        code: error?.code,
        description: error?.description,
        message: error?.message,
        keyId: this.keyId?.substring(0, 15) + '...',
        keyIdLength: this.keyId?.length,
        // Try to stringify the entire error for inspection
        errorStringified: JSON.stringify(error, Object.getOwnPropertyNames(error), 2),
      });
      
      if (isPaymentFlowError(error)) throw error;

      // Anything before the sheet opened (bad key, missing order, server could
      // not create the Razorpay order) means no money moved.
      if (!sheetOpened) {
        throw notStarted(error, 'BEFORE_SHEET');
      }

      // The sheet opened. Work out what Razorpay told us.
      let errorCode: any = error?.code;
      let reason: string | undefined = error?.error?.reason;
      let description = '';
      if (error?.error) {
        errorCode = error.error.code || errorCode;
        description = String(error.error.description || '');
      } else if (typeof error?.description === 'string') {
        description = error.description;
        try {
          const parsed = JSON.parse(error.description);
          if (parsed?.error) {
            errorCode = parsed.error.code || errorCode;
            reason = parsed.error.reason || reason;
            description = String(parsed.error.description || description);
          }
        } catch {
          // Plain-text description.
        }
      }
      const lowerDescription = description.toLowerCase();

      // "Post payment parsing error" (SDK numeric code 0 with no usable reason):
      // the SDK could not read the callback after the payment step, commonly a
      // UPI intent that came back malformed. The payment status is UNKNOWN, so
      // the buyer must not be invited to pay again.
      if (lowerDescription.includes('post payment parsing error')) {
        throw new PaymentFlowError('unknown', undefined, 'POST_PAYMENT_PARSING');
      }
      // Razorpay explicitly reports a cancel.
      if (
        reason === 'payment_cancelled' ||
        errorCode === 'PAYMENT_CANCELLED' ||
        lowerDescription.includes('cancelled by user') ||
        lowerDescription.includes('payment processing cancelled')
      ) {
        throw new PaymentFlowError('cancelled', undefined, 'CANCELLED');
      }
      // Razorpay explicitly reports a failure.
      if (reason === 'payment_failed' || reason === 'payment_error') {
        throw new PaymentFlowError('failed', undefined, 'FAILED');
      }
      // Bad options / key: rejected before any payment could be made.
      if (errorCode === 3 || errorCode === 'INVALID_OPTIONS' || errorCode === 'AUTHORIZATION_ERROR') {
        throw new PaymentFlowError('failed', undefined, String(errorCode));
      }
      // Code 0 without a clear reason, network errors inside the sheet, server
      // errors and anything else: the outcome is unknown.
      throw new PaymentFlowError('unknown', undefined, String(errorCode ?? 'UNKNOWN'));
    }
  }

  /**
   * Map payment method type to Razorpay method
   */
  private getPaymentMethod(paymentMethod: PaymentMethodType): any {
    switch (paymentMethod) {
      case 'upi':
        return {
          upi: {
            flow: 'collect', // or 'intent'
          },
        };
      case 'card':
        return {
          card: {},
        };
      case 'netbanking':
        return {
          netbanking: {},
        };
      default:
        return {}; // All methods
    }
  }

  /**
   * Close Razorpay checkout (if needed)
   */
  closeCheckout(): void {
    try {
      RazorpayCheckout.close();
    } catch (error) {
      console.error('[RazorpayService] Error closing checkout:', error);
    }
  }
}

// Export singleton instance
export const razorpayService = new RazorpayServiceClass();
export default razorpayService;


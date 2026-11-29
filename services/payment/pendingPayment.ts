/**
 * Pending online payment: the Razorpay callback that has not been confirmed by
 * the server yet.
 *
 * Razorpay hands the app a {payment id, order id, signature} triple when the
 * buyer finishes paying. Only verify-razorpay-payment can turn that into
 * payment_status = 'paid', and there is no Razorpay webhook. If the verifier
 * call fails (no network, app killed, server error), the triple is the only
 * proof of payment the app has. It is saved to AsyncStorage BEFORE the
 * verifier is called, so "Check payment status" can re-run verification later,
 * from checkout or from the pending-payment banner, instead of the buyer paying
 * again.
 *
 * Verification is idempotent on the server (settle_razorpay_payment treats the
 * same payment id arriving twice as a no-op), so re-verifying is always safe.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../supabase/supabase';
import { classifyError, withTimeout } from '../../utils/userFacingError';
import { authkeyWhatsAppService } from '../whatsapp/AuthkeyWhatsAppService';

const STORAGE_KEY = 'dukaaon.pendingPayment.v1';
/** Keep a saved callback this long; after that only support can resolve it. */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const VERIFY_TIMEOUT_MS = 30000;

export interface PendingPaymentRecord {
  /** Internal orders.id (single-seller). Exactly one of orderId / masterOrderId. */
  orderId?: string;
  /** Internal master_orders.id (multi-seller). */
  masterOrderId?: string;
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
  /** Amount shown to the buyer, in rupees. Display only. */
  amount: number;
  /** Epoch ms when the callback arrived. */
  createdAt: number;
  /** Owner, so another account on the same phone never sees it. */
  userId?: string;
}

/**
 * - paid: the server confirmed the order is paid.
 * - failed: Razorpay reports this payment failed; no money was taken.
 * - pending: not confirmed yet (network, timeout, payment still processing,
 *   server error). Keep the saved data and try again later. Do not pay again.
 * - rejected: the server refused this payment for this order (signature or
 *   amount mismatch, unknown order). Only support can resolve it.
 */
export type VerifyStatus = 'paid' | 'failed' | 'pending' | 'rejected';

export interface VerifyOutcome {
  status: VerifyStatus;
  /** Server error code, for logs only. */
  code?: string;
  /** True when the check failed because of the network. */
  offline?: boolean;
}

const NOTIFIED_PREFIX = 'dukaaon.paidOrderNotified.';

/**
 * Tell the sellers about an order whose payment the server has just confirmed.
 *
 * Online orders are not announced at creation (the buyer may never pay), so
 * whoever confirms the payment, checkout or the pending-payment banner, must
 * announce it. A per-order flag on the device stops the same phone from
 * announcing twice. Best-effort: never throws.
 *
 * @param sellerIds sellers to put in seller_notifications. When omitted they are
 *   read from the order rows.
 */
export async function notifySellersOfPaidOrder(
  target: { orderId?: string; masterOrderId?: string },
  sellerIds?: string[]
): Promise<void> {
  const id = target.masterOrderId || target.orderId;
  if (!id) return;
  const flagKey = `${NOTIFIED_PREFIX}${id}`;
  try {
    if (await AsyncStorage.getItem(flagKey)) return;
  } catch {
    // Storage unreadable: notifying twice is better than not at all.
  }

  try {
    // seller_notifications.order_id references orders(id), so each seller is
    // notified against their own order row (the child order for a master order).
    let rows: { seller_id: string; order_id: string }[] = [];
    if (target.orderId) {
      if (sellerIds && sellerIds.length > 0) {
        rows = sellerIds.map(sellerId => ({ seller_id: sellerId, order_id: target.orderId! }));
      } else {
        const { data } = await supabase.from('orders').select('id, seller_id').eq('id', target.orderId).maybeSingle();
        if ((data as any)?.seller_id) rows = [{ seller_id: (data as any).seller_id, order_id: target.orderId }];
      }
    } else if (target.masterOrderId) {
      const { data } = await (supabase.from('orders').select('id, seller_id') as any).eq(
        'master_order_id',
        target.masterOrderId
      );
      rows = (Array.isArray(data) ? data : [])
        .filter((r: any) => r?.seller_id && r?.id)
        .map((r: any) => ({ seller_id: r.seller_id, order_id: r.id }));
    }
    if (rows.length > 0) {
      const { error } = await supabase.from('seller_notifications').insert(
        rows.map(row => ({
          seller_id: row.seller_id,
          type: 'new_order',
          order_id: row.order_id,
          message: 'New order received — payment verified',
          status: 'unread',
        }))
      );
      if (error) console.warn('[pendingPayment] seller_notifications insert failed:', error);
    }
  } catch (error) {
    console.warn('[pendingPayment] Seller in-app notification failed (non-fatal):', error);
  }

  try {
    // (static import above: dynamic import() failed at runtime with "Requiring unknown module")
    const result = await authkeyWhatsAppService.notifyOrderSellers(
      target.masterOrderId ? { masterOrderId: target.masterOrderId } : { orderId: target.orderId! }
    );
    console.log(`[pendingPayment] WhatsApp after verification: ${result.sent} sent, ${result.failed} failed`);
  } catch (error) {
    console.warn('[pendingPayment] WhatsApp notification failed (non-fatal):', error);
  }

  try {
    await AsyncStorage.setItem(flagKey, String(Date.now()));
  } catch {
    // ignore
  }
}

export async function savePendingPayment(record: PendingPaymentRecord): Promise<void> {
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(record));
  } catch (error) {
    // Never block verification on storage; log so the gap is visible.
    console.error('[pendingPayment] Could not save pending payment:', error);
  }
}

export async function loadPendingPayment(userId?: string | null): Promise<PendingPaymentRecord | null> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const record = JSON.parse(raw) as PendingPaymentRecord;
    if (!record?.razorpay_payment_id || (!record.orderId && !record.masterOrderId)) return null;
    if (userId && record.userId && record.userId !== userId) return null;
    if (Date.now() - (record.createdAt || 0) > MAX_AGE_MS) return null;
    return record;
  } catch (error) {
    console.error('[pendingPayment] Could not read pending payment:', error);
    return null;
  }
}

export async function clearPendingPayment(): Promise<void> {
  try {
    await AsyncStorage.removeItem(STORAGE_KEY);
  } catch (error) {
    console.error('[pendingPayment] Could not clear pending payment:', error);
  }
}

/** Read the JSON body of a non-2xx edge function response, if there is one. */
async function readErrorBody(error: any): Promise<any> {
  try {
    const ctx = error?.context;
    if (ctx && typeof ctx.json === 'function') {
      const response = typeof ctx.clone === 'function' ? ctx.clone() : ctx;
      return await response.json();
    }
  } catch {
    // Body already read or not JSON.
  }
  return null;
}

function classifyVerifierRefusal(body: any, httpStatus?: number): VerifyOutcome {
  const code: string | undefined = body?.code;
  const message = String(body?.error || body?.message || '').toLowerCase();

  if (code === 'PAYMENT_NOT_CAPTURED') {
    // 'failed' is final on Razorpay's side. 'created' / 'authorized' can still
    // complete, so the buyer must not pay again.
    return body?.payment_status === 'failed'
      ? { status: 'failed', code }
      : { status: 'pending', code };
  }
  if (
    code === 'PAYMENT_BINDING_REJECTED' ||
    code === 'PAYMENT_ORDER_MISMATCH' ||
    message.includes('invalid payment signature') ||
    httpStatus === 404 ||
    message.includes('not found or access denied')
  ) {
    return { status: 'rejected', code: code || (httpStatus ? `HTTP_${httpStatus}` : 'REJECTED') };
  }
  // PAYMENT_LOOKUP_FAILED, SETTLEMENT_FAILED, 5xx, unknown: retry later.
  return { status: 'pending', code: code || (httpStatus ? `HTTP_${httpStatus}` : undefined) };
}

/** Read the order back: the server's word on payment_status is the only truth. */
export async function isOrderPaid(target: { orderId?: string; masterOrderId?: string }): Promise<boolean> {
  try {
    const table = target.masterOrderId ? 'master_orders' : 'orders';
    const id = target.masterOrderId || target.orderId;
    if (!id) return false;
    const { data } = await withTimeout(
      supabase.from(table).select('id, payment_status').eq('id', id).single(),
      15000
    );
    return (data as any)?.payment_status === 'paid';
  } catch (error) {
    console.warn('[pendingPayment] Could not read order payment status:', error);
    return false;
  }
}

/**
 * Call verify-razorpay-payment with a Razorpay callback and report what
 * happened. Never throws.
 */
export async function verifyPayment(record: PendingPaymentRecord): Promise<VerifyOutcome> {
  const body: Record<string, string> = {
    razorpay_payment_id: record.razorpay_payment_id,
    razorpay_order_id: record.razorpay_order_id,
    razorpay_signature: record.razorpay_signature,
  };
  if (record.masterOrderId) {
    body.master_order_id = record.masterOrderId;
  } else if (record.orderId) {
    body.order_id = record.orderId;
  } else {
    return { status: 'rejected', code: 'NO_ORDER' };
  }

  let data: any = null;
  let error: any = null;
  try {
    // No amount is sent: the server reads the captured amount from Razorpay.
    const response = await withTimeout(
      supabase.functions.invoke('verify-razorpay-payment', { body }),
      VERIFY_TIMEOUT_MS
    );
    data = (response as any)?.data ?? null;
    error = (response as any)?.error ?? null;
  } catch (invokeError) {
    console.error('[pendingPayment] Verification call failed:', invokeError);
    return { status: 'pending', code: 'NETWORK', offline: classifyError(invokeError) !== 'other' };
  }

  if (error) {
    const errorBody = (await readErrorBody(error)) ?? data ?? { error: error?.message };
    const httpStatus = error?.context?.status ?? error?.status;
    console.error('[pendingPayment] Verification refused:', { httpStatus, code: errorBody?.code });
    const name = String(error?.name || '');
    if (name === 'FunctionsFetchError' || name === 'FunctionsRelayError') {
      return { status: 'pending', code: name, offline: name === 'FunctionsFetchError' };
    }
    return classifyVerifierRefusal(errorBody, httpStatus);
  }

  if (!data?.verified) {
    console.error('[pendingPayment] Verification not confirmed:', data?.code || data?.error);
    return classifyVerifierRefusal(data);
  }

  // The verifier said yes; confirm against the row before telling the buyer.
  const paid = await isOrderPaid(record);
  return paid ? { status: 'paid' } : { status: 'pending', code: 'NOT_YET_PAID' };
}

/**
 * Re-run verification for a saved callback (or the one in storage). Clears the
 * saved data once the outcome is final (paid, or Razorpay says it failed).
 */
export async function reverifyPendingPayment(
  record?: PendingPaymentRecord | null,
  userId?: string | null
): Promise<VerifyOutcome & { record: PendingPaymentRecord | null }> {
  const saved = record ?? (await loadPendingPayment(userId));
  if (!saved) return { status: 'pending', code: 'NO_SAVED_DATA', record: null };

  const outcome = await verifyPayment(saved);
  if (outcome.status === 'paid' || outcome.status === 'failed') {
    await clearPendingPayment();
  }
  return { ...outcome, record: saved };
}

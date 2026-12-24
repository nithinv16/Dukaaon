/**
 * Turn any thrown error into a short, plain, translated message for users.
 *
 * Never show `error.message` directly: it is English, technical, and sometimes
 * leaks internals ("Edge Function not found", "check Razorpay credentials").
 * Log the raw error for debugging and show this instead.
 *
 * Usage:
 *   catch (e) { console.error(e); Alert.alert('', userFacingError(e, 'Could not place order. Please try again.')); }
 *
 * The fallback should be an English string that has a bundled translation in
 * constants/translations/*.ts so it shows in the user's language offline.
 */
import { translationService, type SupportedLanguage } from '../services/translationService';
import { useSettingsStore } from '../store/settings';

export const NO_INTERNET_MESSAGE = 'No internet connection. Please check your network and try again.';
export const SLOW_NETWORK_MESSAGE = 'Slow network. Please try again.';

// Orders are refused when the seller is outside the service area or the shop
// has no saved location. The database trigger enforce_order_service_radius and
// the app's own checks put these codes at the start of the error message.
export const SELLER_OUT_OF_AREA_CODE = 'SELLER_OUT_OF_AREA';
export const SHOP_LOCATION_MISSING_CODE = 'SHOP_LOCATION_MISSING';
export const SELLER_OUT_OF_AREA_MESSAGE =
  'This seller does not deliver to your area yet. Please order from sellers near you.';
export const SHOP_LOCATION_MISSING_MESSAGE = 'Your shop location is not set. We need it to deliver your order.';
// The database refuses to confirm an order (or edit a confirmed one) when the seller does
// not have the free stock to hold it (trigger erp_orders_sync_stock, web-console-erp
// migration 20261224000000). The message starts with this code.
export const INSUFFICIENT_STOCK_CODE = 'INSUFFICIENT_STOCK';
export const INSUFFICIENT_STOCK_MESSAGE =
  'Not enough stock for this order. Update your stock or ask the buyer to change the order.';

/** 'out_of_area' / 'no_location' when an order was refused for its delivery area, else null. */
export function serviceAreaErrorKind(error: unknown): 'out_of_area' | 'no_location' | null {
  const e = error as { message?: string } | null | undefined;
  const message = typeof error === 'string' ? error : String(e?.message ?? '');
  if (message.includes(SELLER_OUT_OF_AREA_CODE)) return 'out_of_area';
  if (message.includes(SHOP_LOCATION_MISSING_CODE)) return 'no_location';
  return null;
}

export type ErrorKind = 'offline' | 'timeout' | 'other';

export function classifyError(error: unknown): ErrorKind {
  const e = error as { name?: string; message?: string; code?: string } | null | undefined;
  const name = e?.name ?? '';
  const message = (e?.message ?? String(error ?? '')).toLowerCase();
  if (
    name === 'AbortError' ||
    name === 'TimeoutError' ||
    message.includes('timeout') ||
    message.includes('timed out') ||
    message.includes('aborted')
  ) {
    return 'timeout';
  }
  if (
    name === 'FunctionsFetchError' ||
    message.includes('network request failed') ||
    message.includes('failed to fetch') ||
    message.includes('failed to send a request') ||
    message.includes('network error') ||
    message.includes('networkerror') ||
    message.includes('no internet')
  ) {
    return 'offline';
  }
  return 'other';
}

/** Translate a bundled English UI string into the user's current language, synchronously. */
export function translateNow(english: string): string {
  try {
    const language = (useSettingsStore.getState().language || 'en') as SupportedLanguage;
    return translationService.getCachedTranslationSync(english, language) ?? english;
  } catch {
    return english;
  }
}

/** English message for an error (service area, offline and timeout get standard wording, else the fallback). */
export function userFacingErrorEnglish(error: unknown, fallbackEnglish: string): string {
  const area = serviceAreaErrorKind(error);
  if (area === 'out_of_area') return SELLER_OUT_OF_AREA_MESSAGE;
  if (area === 'no_location') return SHOP_LOCATION_MISSING_MESSAGE;
  const raw = typeof error === 'string' ? error : String((error as { message?: string } | null)?.message ?? '');
  if (raw.includes(INSUFFICIENT_STOCK_CODE)) return INSUFFICIENT_STOCK_MESSAGE;
  switch (classifyError(error)) {
    case 'offline':
      return NO_INTERNET_MESSAGE;
    case 'timeout':
      return SLOW_NETWORK_MESSAGE;
    default:
      return fallbackEnglish;
  }
}

/** Translated message for an error. */
export function userFacingError(error: unknown, fallbackEnglish: string): string {
  return translateNow(userFacingErrorEnglish(error, fallbackEnglish));
}

/** Rejects with a TimeoutError if `promise` does not settle within `ms`. */
export function withTimeout<T>(promise: PromiseLike<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error(`Request timed out after ${ms}ms`);
      err.name = 'TimeoutError';
      reject(err);
    }, ms);
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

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

/** English message for an error (offline/timeout get standard wording, else the fallback). */
export function userFacingErrorEnglish(error: unknown, fallbackEnglish: string): string {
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

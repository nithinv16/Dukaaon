import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Session, User } from '@supabase/supabase-js';
import { supabase, setCachedAccessToken } from '../supabase/supabase';
import { supabaseAuthStorageKey } from '../../config/secrets';
import { withTimeout } from '../../utils/userFacingError';

/**
 * Phone OTP login through our own edge functions (`otp-send`, `otp-verify`).
 *
 * Replaces `supabase.auth.signInWithOtp` / `supabase.auth.verifyOtp`. The OTP
 * provider (currently MSG91) is only known to the edge functions, so changing
 * provider later needs no app change.
 *
 * Return shapes mirror supabase-js (`{ error }` and `{ data: { user, session }, error }`)
 * so call sites keep their existing error handling.
 *
 * Errors carry the server's machine-readable `code` when there is one
 * (`invalid_phone`, `rate_limited`, `invalid_otp`, `expired`, `already_used`,
 * `too_many_attempts`, `invalid_request`, ...). Network failures keep the name
 * `FunctionsFetchError` and timeouts are named `TimeoutError`, so
 * `userFacingError()` can tell them apart.
 */

export type OtpError = Error & { code?: string; status?: number };

/** How long to wait for the OTP edge functions before giving up. */
const OTP_REQUEST_TIMEOUT_MS = 20000;
/** setSession can stall on React Native; the server session is already valid by then. */
const SET_SESSION_TIMEOUT_MS = 10000;

const requestIdKey = (phone: string) => `otp_request_id:${phone}`;

function makeError(message: string, extra: { name?: string; code?: string; status?: number } = {}): OtpError {
  const err = new Error(message) as OtpError;
  if (extra.name) err.name = extra.name;
  if (extra.code) err.code = extra.code;
  if (extra.status) err.status = extra.status;
  return err;
}

/** Pull the server's `{ error, code }` out of a FunctionsHttpError; keep network/timeout identity. */
async function functionError(error: any): Promise<OtpError> {
  // FunctionsFetchError: the request never got a response. Its context is the
  // underlying fetch error (an AbortError when our timeout fired).
  if (error?.name === 'FunctionsFetchError') {
    const cause = error?.context;
    if (cause?.name === 'AbortError' || cause?.name === 'TimeoutError') {
      return makeError('Request timed out', { name: 'TimeoutError' });
    }
    return makeError(error.message || 'Failed to send a request to the Edge Function', {
      name: 'FunctionsFetchError',
    });
  }
  const status: number | undefined = error?.context?.status;
  try {
    const body = await error?.context?.json?.();
    if (body?.error) return makeError(body.error, { code: body.code, status });
  } catch {
    // fall through
  }
  return makeError(error?.message || 'OTP service temporarily unavailable. Please try again.', {
    name: error?.name,
    status,
  });
}

/** Send (or resend) a login code. A resend issues a fresh code and request id. */
export async function sendPhoneOtp(phone: string): Promise<{ error: OtpError | null }> {
  try {
    const { data, error } = await withTimeout(
      supabase.functions.invoke('otp-send', { body: { phone }, timeout: OTP_REQUEST_TIMEOUT_MS }),
      OTP_REQUEST_TIMEOUT_MS + 2000,
    );
    if (error) return { error: await functionError(error) };
    if (!data?.requestId) return { error: makeError('OTP service temporarily unavailable. Please try again.') };
    await AsyncStorage.setItem(requestIdKey(phone), data.requestId);
    return { error: null };
  } catch (e: any) {
    // withTimeout rejection (TimeoutError) or an unexpected throw.
    return { error: makeError(e?.message || 'Request timed out', { name: e?.name || 'TimeoutError' }) };
  }
}

/**
 * Resend the current code on another channel ("Get the code on WhatsApp").
 * Uses the request id from the last send; the server must have the channel
 * enabled (otp-send returns code "channel_unavailable" otherwise).
 */
export async function resendPhoneOtpVia(
  phone: string,
  channel: 'whatsapp' | 'sms'
): Promise<{ error: OtpError | null }> {
  const requestId = await AsyncStorage.getItem(requestIdKey(phone));
  if (!requestId) return sendPhoneOtp(phone);
  try {
    const { data, error } = await withTimeout(
      supabase.functions.invoke('otp-send', { body: { phone, requestId, channel }, timeout: OTP_REQUEST_TIMEOUT_MS }),
      OTP_REQUEST_TIMEOUT_MS + 2000,
    );
    if (error) return { error: await functionError(error) };
    if (data?.requestId) await AsyncStorage.setItem(requestIdKey(phone), data.requestId);
    return { error: null };
  } catch (e: any) {
    return { error: makeError(e?.message || 'Request timed out', { name: e?.name || 'TimeoutError' }) };
  }
}

/**
 * Store the issued session ourselves when supabase.auth.setSession stalls.
 * Same storage key and shape supabase-js uses, and the in-memory token that
 * customFetch reads, so the rest of the app sees the user as signed in.
 */
async function persistIssuedSession(issued: Session): Promise<void> {
  await AsyncStorage.setItem(supabaseAuthStorageKey, JSON.stringify(issued));
  setCachedAccessToken(issued.access_token);
}

/** Verify the code and store the resulting Supabase session in the client. */
export async function verifyPhoneOtp(
  phone: string,
  token: string,
): Promise<{ data: { user: User | null; session: Session | null }; error: OtpError | null }> {
  const empty = { user: null, session: null };
  const requestId = await AsyncStorage.getItem(requestIdKey(phone));
  if (!requestId) {
    return { data: empty, error: makeError('Verification code has expired. Please request a new one.', { code: 'expired' }) };
  }

  let issued: Session | undefined;
  try {
    const { data, error } = await withTimeout(
      supabase.functions.invoke('otp-verify', {
        body: { phone, requestId, otp: token },
        timeout: OTP_REQUEST_TIMEOUT_MS,
      }),
      OTP_REQUEST_TIMEOUT_MS + 2000,
    );
    if (error) return { data: empty, error: await functionError(error) };
    issued = data?.session;
  } catch (e: any) {
    return { data: empty, error: makeError(e?.message || 'Request timed out', { name: e?.name || 'TimeoutError' }) };
  }

  if (!issued?.access_token || !issued?.refresh_token) {
    return { data: empty, error: makeError('Login failed. Please try again.') };
  }

  // The code is used up on the server now; forget its request id either way.
  await AsyncStorage.removeItem(requestIdKey(phone));

  // Same effect as verifyOtp: persists the session and fires SIGNED_IN.
  try {
    const { data: sessionData, error: sessionError } = await withTimeout(
      supabase.auth.setSession({
        access_token: issued.access_token,
        refresh_token: issued.refresh_token,
      }),
      SET_SESSION_TIMEOUT_MS,
    );
    if (sessionError) {
      console.warn('[phoneOtp] setSession failed, storing issued session directly:', sessionError.message);
      await persistIssuedSession(issued);
      return { data: { user: issued.user ?? null, session: issued }, error: null };
    }
    return { data: { user: sessionData.user, session: sessionData.session }, error: null };
  } catch (e) {
    console.warn('[phoneOtp] setSession stalled, storing issued session directly:', e);
    await persistIssuedSession(issued);
    return { data: { user: issued.user ?? null, session: issued }, error: null };
  }
}

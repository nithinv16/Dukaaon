// Supabase Auth "send SMS" hook — delivers the OTP over WhatsApp via the provider
// in _shared/whatsappProvider.ts (used only by app builds older than otp-send/otp-verify).
//
// SECURITY CONTRACT
// ----------------
// This function runs with `verify_jwt = false` because Supabase Auth calls it
// server-to-server with a Standard Webhooks signature rather than a JWT. Three
// things previously undermined that:
//
//   1. Signature verification was advisory. A failure was caught, logged as a
//      warning, and processing continued — so the function accepted unsigned
//      requests from anyone.
//   2. It accepted a "direct API call format (fallback)" of `{ phone, token }`.
//      Nothing in the app has ever posted that shape: OTP is sent through
//      `supabase.auth.signInWithOtp`, and GoTrue generates the code. The branch
//      existed only as an abuse surface, and a powerful one — a caller could send
//      any phone number a message containing an attacker-chosen code, which is
//      both a billing attack and a ready-made phishing primitive ("your DukaaOn
//      OTP is 123456") arriving through our own verified WhatsApp sender.
//   3. There was no per-number limit, so a scripted loop against the public
//      signup endpoint could bill us indefinitely and bomb one victim's phone.
//
// Now: the signature is required and fatal, only the Auth hook payload shape is
// accepted, and every send is counted against a per-number quota.
//
// Required function secrets:
//   SEND_SMS_HOOK_SECRETS   the hook secret Supabase shows when you enable the
//                           send_sms hook (format: v1,whsec_...)
//   AUTHKEY                 AuthKey API credential
//   WHATSAPP_OTP_TEMPLATE_ID optional; defaults to 40559
//
// Escape hatch, for a misconfigured-secret incident only:
//   SMS_HOOK_ALLOW_UNVERIFIED=true  restores the old advisory behaviour. Leaves
//                                   the endpoint open; use it to restore login,
//                                   then set the secret and remove it.

import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from "jsr:@supabase/supabase-js@2"
import { createHash } from "node:crypto"

import { Webhook } from 'https://esm.sh/standardwebhooks@1.0.0'
import { getWhatsAppProvider } from '../_shared/whatsappProvider.ts';
import { SECRET_KEY } from '../_shared/keys.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const ALLOW_UNVERIFIED = Deno.env.get('SMS_HOOK_ALLOW_UNVERIFIED') === 'true';

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

/** `98XXXXXX10` — enough to correlate a support report, not enough to identify. */
function maskPhone(phone: string): string {
  if (phone.length < 4) return '*'.repeat(phone.length);
  return `${phone.slice(0, 2)}${'X'.repeat(Math.max(0, phone.length - 4))}${phone.slice(-2)}`;
}

/**
 * Salted hash of the phone number, used as the rate-limit key.
 *
 * Salted with the hook secret so the stored counters cannot be turned into a
 * lookup table of who has attempted to sign in — a 10-digit space is trivially
 * enumerable against an unsalted digest.
 */
function phoneHash(phone: string, salt: string): string {
  return createHash('sha256').update(`${salt}:${phone}`, 'utf8').digest('hex');
}

/**
 * Turn SEND_SMS_HOOK_SECRETS into keys `standardwebhooks` accepts.
 *
 * Supabase shows the hook secret as `v1,whsec_<base64>`. The library strips only
 * a `whsec_` prefix and base64-decodes the rest, so passing the dashboard value
 * verbatim makes every verification fail. The value may also hold several
 * space-separated secrets while one is being rotated; any of them may sign.
 */
function parseHookSecrets(raw: string): string[] {
  return raw
    .split(/[\s|]+/)
    .map((s) => s.trim().replace(/^v1,/, ''))
    .filter((s) => s.length > 0);
}

function verifyHookSignature(payload: string, headers: Record<string, string>, raw: string): void {
  let lastError: unknown = new Error('No usable hook secret');
  for (const secret of parseHookSecrets(raw)) {
    try {
      new Webhook(secret).verify(payload, headers);
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

/**
 * Reduce a GoTrue phone value to the 10-digit Indian mobile number.
 *
 * The app sends the bare 10 digits, so GoTrue usually stores `9XXXXXXXXX`.
 * Stripping a leading "91" unconditionally (the previous behaviour) turned real
 * numbers in the 91XXXXXXXX range into 8 digits and rejected them, so those
 * users could never receive an OTP. The country code is removed only when the
 * length shows it is actually present.
 */
function toIndianMobile(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

Deno.serve(async (req) => {
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return json({ error: 'Only POST is supported' }, 405);
  }

  try {
    const payload = await req.text()
    const hookSecret = Deno.env.get('SEND_SMS_HOOK_SECRETS')
    const headers = Object.fromEntries(req.headers)

    // ---------------------------------------------------------------------
    // 1. Verify the request actually came from Supabase Auth.
    //
    //    Fatal, not advisory. Without this the function is an open OTP sender.
    // ---------------------------------------------------------------------
    if (!hookSecret) {
      if (!ALLOW_UNVERIFIED) {
        console.error('SEND_SMS_HOOK_SECRETS is not configured — refusing to send');
        return json(
          {
            error: 'OTP delivery is not configured',
            message: 'Set SEND_SMS_HOOK_SECRETS to the send_sms hook secret from the Supabase dashboard.',
          },
          503,
        );
      }
      console.warn('Running without webhook verification (SMS_HOOK_ALLOW_UNVERIFIED=true)');
    } else {
      try {
        verifyHookSignature(payload, headers, hookSecret)
      } catch (verifyError) {
        if (!ALLOW_UNVERIFIED) {
          // Do not echo the verification error to the caller: it distinguishes
          // "wrong signature" from "malformed headers" and helps an attacker
          // iterate.
          console.error(`Webhook verification failed: ${verifyError.message}`);
          return json({ error: 'Unauthorized' }, 401);
        }
        console.warn(`Webhook verification failed but allowed by override: ${verifyError.message}`);
      }
    }

    // Parse the JSON payload
    let data: any;
    try {
      data = JSON.parse(payload)
    } catch {
      return json({ error: 'Malformed JSON body' }, 400);
    }

    // ---------------------------------------------------------------------
    // 2. Accept only the Supabase Auth hook shape.
    //
    //    The OTP must be one GoTrue generated and stored, so that verifyOtp can
    //    match it. A caller-supplied token could never verify — its only use is
    //    to make a convincing message.
    // ---------------------------------------------------------------------
    const phone: string | undefined = data?.user?.phone;
    const token: string | undefined = data?.sms?.otp;
    const type: string = data?.sms?.type || 'signup';

    if (!data?.user || !data?.sms) {
      console.error('Rejected payload that is not a Supabase Auth send_sms hook');
      return json(
        {
          error: 'Unsupported payload',
          message: 'This endpoint only accepts Supabase Auth send_sms hook events.',
        },
        400,
      );
    }

    // Validate required fields
    if (!phone || !token) {
      console.error('Missing required fields: phone or token');
      return json({ error: 'Missing required fields: phone or token' }, 400);
    }

    // Extract just the 10-digit mobile number (remove country code only if present)
    const cleanPhone = toIndianMobile(phone);

    // Validate phone number format (should be 10 digits for Indian numbers)
    if (!/^\d{10}$/.test(cleanPhone)) {
      console.error(`Invalid phone number format: ${maskPhone(cleanPhone)}`);
      return json({ error: 'Invalid phone number format' }, 400);
    }

    // ---------------------------------------------------------------------
    // 3. Per-number quota. A valid signature still does not entitle a caller to
    //    unlimited sends: every message costs money and lands on a real phone.
    // ---------------------------------------------------------------------
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = SECRET_KEY;

    if (supabaseUrl && serviceRoleKey) {
      try {
        const admin = createClient(supabaseUrl, serviceRoleKey);
        const { data: quota, error: quotaError } = await admin.rpc('consume_otp_send_quota', {
          p_phone_hash: phoneHash(cleanPhone, hookSecret ?? 'unsalted'),
          p_purpose: type,
        });

        if (quotaError) {
          // A missing function or an unreachable database must not take login
          // down. Log it loudly and continue: the signature check above is the
          // control that keeps this endpoint closed.
          console.error(`OTP quota check unavailable, continuing: ${quotaError.message}`);
        } else if (quota && quota.allowed === false) {
          console.warn(
            `OTP quota exceeded for ${maskPhone(cleanPhone)} (${quota.reason}, used ${quota.used}/${quota.limit})`
          );
          return json(
            {
              error: 'Too many verification requests',
              message: 'Too many verification codes requested for this number. Please try again later.',
              retry_after: quota.retry_after ?? null,
            },
            429,
          );
        }
      } catch (quotaException) {
        console.error(`OTP quota check threw, continuing: ${(quotaException as Error).message}`);
      }
    } else {
      console.warn('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY unavailable — OTP quota not enforced');
    }

    // WhatsApp OTP through the configured provider (_shared/whatsappProvider.ts).
    // Fails closed when the provider is not configured; there is no fallback key.
    // The OTP itself is never logged, and the phone number is masked.
    const provider = getWhatsAppProvider();
    console.log(`Sending WhatsApp OTP to: ${maskPhone(cleanPhone)}, type: ${type}, provider: ${provider.name}`);
    const sent = await provider.sendOtp(cleanPhone, token);
    if (!sent.ok) {
      console.error(`WhatsApp OTP sending failed (${provider.name}): ${sent.error ?? 'unknown'}`);
      return json({ error: 'Failed to send WhatsApp OTP' }, 500);
    }
    console.log('WhatsApp OTP sent successfully');
    return json({ success: true, message: 'OTP sent successfully via WhatsApp' }, 200);

  } catch (error) {
    console.error(`Error in SMS Hook: ${error.message}`);
    return json({ error: 'Internal server error' }, 500);
  }
});

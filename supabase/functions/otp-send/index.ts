// Sends a login OTP to a phone number through the configured OTP provider.
//
// POST { phone: "9XXXXXXXXX" }  ->  200 { requestId }
//
// Runs with verify_jwt = false: it is called before login, like
// supabase.auth.signInWithOtp was. It only ever sends a provider-generated code
// to the number given, so the worst a caller can do is request codes, which the
// provider's own limits and the MSG91 widget monthly cap bound.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { getOtpProvider, maskPhone, OtpProviderError, toIndianMobile } from "../_shared/otpProvider.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Only POST is supported" }, 405);

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Malformed JSON body" }, 400);
  }

  const phone = toIndianMobile(body?.phone);
  if (!phone) return json({ error: "Invalid phone number format", code: "invalid_phone" }, 400);
  // Optional: { phone, requestId, channel: "whatsapp" | "sms" } resends the code
  // for that request on another channel. WhatsApp stays off until
  // OTP_WHATSAPP_ENABLED=true (owner decision: SMS is the login path for now).
  const channel = body?.channel === "whatsapp" || body?.channel === "sms" ? body.channel : null;
  const priorRequestId = typeof body?.requestId === "string" ? body.requestId : "";
  if (channel) {
    if (channel === "whatsapp" && Deno.env.get("OTP_WHATSAPP_ENABLED") !== "true") {
      return json({ error: "WhatsApp codes are not available right now.", code: "channel_unavailable" }, 403);
    }
    if (!/^[A-Za-z0-9]{8,64}$/.test(priorRequestId)) {
      return json({ error: "Please request a new code.", code: "invalid_request" }, 400);
    }
  }
  try {
    const { requestId } = channel
      ? await getOtpProvider().retry(priorRequestId, channel)
      : await getOtpProvider().send(phone);
    console.log(`otp-send: sent to ${maskPhone(phone)}${channel ? ` via ${channel} retry` : ""}`);
    return json({ requestId });
  } catch (error) {
    if (error instanceof OtpProviderError) {
      console.error(`otp-send: ${error.code} for ${maskPhone(phone)}: ${error.message}`);
      if (error.code === "not_configured") return json({ error: "OTP service is not configured", code: error.code }, 503);
      if (error.code === "too_many_attempts" || error.code === "rate_limited") {
        return json({ error: "Too many requests. Please try again later.", code: "rate_limited" }, 429);
      }
      return json({ error: "OTP service temporarily unavailable. Please try again.", code: error.code }, 502);
    }
    console.error(`otp-send: unexpected error: ${(error as Error).message}`);
    return json({ error: "Internal server error" }, 500);
  }
});

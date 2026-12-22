// Verifies a login OTP with the OTP provider and returns a Supabase session.
//
// POST { phone: "9XXXXXXXXX", requestId, otp }  ->  200 { session }
//
// Supabase cannot check a code it did not generate, so this function does the
// check with the provider and then mints the session itself:
//   1. Provider verifies the code and tells us which number it verified.
//   2. That number must equal the number the caller claimed; otherwise a valid
//      code for the caller's own phone could log in as someone else.
//   3. Find the auth user by phone (create it on first login, as signInWithOtp did).
//   4. Set a random one-time password and sign in with it to get a normal
//      Supabase session. Setting the password revokes the user's other
//      sessions, so logging in on one device signs out the others.
//
// The result is an ordinary session for the same auth user id, so profiles,
// RLS and token refresh behave exactly as with Supabase phone OTP.
//
// Runs with verify_jwt = false (called before login). It needs the default
// SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY and SUPABASE_DB_URL,
// plus the provider secrets read by _shared/otpProvider.ts.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import postgres from "npm:postgres@3.4.4";
import { getOtpProvider, maskPhone, OtpProviderError, toIndianMobile } from "../_shared/otpProvider.ts";
import { SECRET_KEY, PUBLISHABLE_KEY } from "../_shared/keys.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const ANON_KEY = PUBLISHABLE_KEY;
const SERVICE_ROLE_KEY = SECRET_KEY;
const DB_URL = Deno.env.get("SUPABASE_DB_URL") ?? "";

// One small connection pool per isolate, used only for the read-only user lookup.
const sql = DB_URL ? postgres(DB_URL, { max: 1, prepare: false, idle_timeout: 20 }) : null;

function randomPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Find the auth user for a 10-digit mobile. Existing users are stored as bare
 * 10 digits (the app always sent that to signInWithOtp); `91` + 10 digits is
 * checked too in case any were stored with the country code.
 */
async function findUserByPhone(mobile10: string): Promise<{ id: string; phone: string } | null> {
  if (!sql) throw new Error("SUPABASE_DB_URL is not available");
  const rows = await sql<{ id: string; phone: string }[]>`
    select id, phone from auth.users
    where phone in (${mobile10}, ${"91" + mobile10}) and deleted_at is null
    order by (phone = ${mobile10}) desc, created_at asc
    limit 1`;
  return rows[0] ?? null;
}

const OTP_ERRORS: Record<string, { status: number; message: string }> = {
  invalid_otp: { status: 400, message: "Invalid verification code. Please try again." },
  expired: { status: 400, message: "Verification code has expired. Please request a new one." },
  already_used: { status: 400, message: "Verification code has expired. Please request a new one." },
  too_many_attempts: { status: 429, message: "Too many attempts (rate limited). Please try again later." },
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Only POST is supported" }, 405);

  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_ROLE_KEY || !sql) {
    console.error("otp-verify: Supabase environment incomplete");
    return json({ error: "Server configuration error" }, 500);
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Malformed JSON body" }, 400);
  }

  const phone = toIndianMobile(body?.phone);
  const requestId = typeof body?.requestId === "string" ? body.requestId : "";
  const otp = typeof body?.otp === "string" ? body.otp : "";
  if (!phone) return json({ error: "Invalid phone number format", code: "invalid_phone" }, 400);
  if (!/^[A-Za-z0-9]{8,64}$/.test(requestId)) {
    return json({ error: "Verification session not found. Please request a new code.", code: "invalid_request" }, 400);
  }
  if (!/^\d{4,9}$/.test(otp)) return json({ error: "Invalid verification code. Please try again.", code: "invalid_otp" }, 400);

  // 1-2. Provider check, bound to the claimed number.
  try {
    const { verifiedMobile10 } = await getOtpProvider().verify(requestId, otp);
    if (verifiedMobile10 !== phone) {
      console.warn(`otp-verify: number mismatch, claimed ${maskPhone(phone)}, verified ${maskPhone(verifiedMobile10)}`);
      return json({ error: "Invalid verification code. Please try again.", code: "invalid_otp" }, 400);
    }
  } catch (error) {
    if (error instanceof OtpProviderError) {
      const mapped = OTP_ERRORS[error.code];
      if (mapped) return json({ error: mapped.message, code: error.code }, mapped.status);
      console.error(`otp-verify: provider ${error.code}: ${error.message}`);
      const status = error.code === "not_configured" ? 503 : 502;
      return json({ error: "OTP service temporarily unavailable. Please try again.", code: error.code }, status);
    }
    console.error(`otp-verify: provider call failed: ${(error as Error).message}`);
    return json({ error: "OTP service temporarily unavailable. Please try again." }, 502);
  }

  // 3-4. Mint the session.
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const anon = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

  try {
    const password = randomPassword();
    let user = await findUserByPhone(phone);

    if (user) {
      const { error } = await admin.auth.admin.updateUserById(user.id, { password, phone_confirm: true });
      if (error) throw new Error(`updateUserById: ${error.message}`);
    } else {
      const { data, error } = await admin.auth.admin.createUser({ phone, phone_confirm: true, password });
      if (error) {
        // Lost a race with a parallel first login: the user exists now.
        user = await findUserByPhone(phone);
        if (!user) throw new Error(`createUser: ${error.message}`);
        const retry = await admin.auth.admin.updateUserById(user.id, { password, phone_confirm: true });
        if (retry.error) throw new Error(`updateUserById: ${retry.error.message}`);
      } else {
        user = { id: data.user.id, phone: data.user.phone ?? phone };
      }
    }

    const { data: signIn, error: signInError } = await anon.auth.signInWithPassword({ phone: user.phone, password });
    if (signInError || !signIn.session) throw new Error(`signInWithPassword: ${signInError?.message ?? "no session"}`);

    // Do NOT change the password again here. GoTrue's admin update calls
    // user.UpdatePassword(tx, nil), which revokes every session of the user,
    // including the one just issued (the client then gets session_not_found /
    // "Auth session missing!"). The password is 256 random bits, never leaves
    // this function, and is replaced on the next login.

    console.log(`otp-verify: session issued for ${maskPhone(phone)}`);
    return json({ session: signIn.session });
  } catch (error) {
    console.error(`otp-verify: session creation failed for ${maskPhone(phone)}: ${(error as Error).message}`);
    return json({ error: "Login failed. Please try again." }, 500);
  }
});

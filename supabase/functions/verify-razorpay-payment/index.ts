// Supabase Edge Function to verify and settle a Razorpay payment.
//
// This is the ONLY writer of payment_status = 'paid' (via the
// settle_razorpay_payment RPC).
//
// A valid HMAC only proves the callback triple came from Razorpay. It says
// nothing about how much was paid or which order it was for. So verification
// here is four independent things, all of which must hold:
//
//   1. The HMAC over `razorpay_order_id|razorpay_payment_id` recomputes.
//   2. The internal order named by the caller belongs to the caller (RLS).
//   3. Razorpay itself, asked directly, reports that this payment belongs to
//      this Razorpay order, is captured, and states the amount and currency.
//      The client's claimed amount is ignored entirely.
//   4. settle_razorpay_payment resolves the internal order from the Razorpay
//      order id through payment_intents and requires the captured amount to
//      equal the amount that order owes.
//
// Step 3 is what stops underpayment: a genuine 1-rupee payment can no longer be
// presented as settlement of a 50,000-rupee order. Step 4 is what stops
// cross-order replay: the caller does not choose which order gets paid, and the
// payment id is claimed before any paid state is written.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import crypto from "node:crypto";
import { SECRET_KEY, PUBLISHABLE_KEY } from "../_shared/keys.ts";

const RAZORPAY_KEY_ID = Deno.env.get("RAZORPAY_KEY_ID") || "";
const RAZORPAY_KEY_SECRET = Deno.env.get("RAZORPAY_KEY_SECRET") || "";

interface VerifyPaymentRequest {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
  order_id?: string; // Our internal order ID (single-seller)
  master_order_id?: string; // Our internal master order ID (multi-seller)
  // `amount` may still arrive from older clients. It is deliberately unused:
  // the captured amount is read from Razorpay, never from the caller.
  amount?: unknown;
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return json({ error: "Missing authorization header" }, 401);
    }

    // Caller's auth (anon key + user JWT). Used ONLY for the ownership check,
    // where RLS enforces "this order belongs to this user".
    const supabaseClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      PUBLISHABLE_KEY,
      { global: { headers: { Authorization: authHeader } } },
    );

    const {
      data: { user },
      error: userError,
    } = await supabaseClient.auth.getUser();

    if (userError || !user) {
      return json({ error: "Unauthorized" }, 401);
    }

    const body: VerifyPaymentRequest = await req.json();
    const {
      razorpay_payment_id,
      razorpay_order_id,
      razorpay_signature,
      order_id,
      master_order_id,
    } = body;

    if (!razorpay_payment_id || !razorpay_order_id || !razorpay_signature) {
      return json({ error: "Missing required Razorpay fields" }, 400);
    }

    if (!order_id && !master_order_id) {
      return json(
        { error: "Either order_id or master_order_id must be provided" },
        400,
      );
    }

    if (order_id && master_order_id) {
      return json(
        { error: "Only one of order_id or master_order_id should be provided" },
        400,
      );
    }

    if (!RAZORPAY_KEY_SECRET || !RAZORPAY_KEY_ID) {
      console.error("Razorpay credentials not configured");
      return json(
        {
          verified: false,
          error: "Razorpay credentials not configured",
          message:
            "Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in Supabase secrets",
        },
        500,
      );
    }

    // -------------------------------------------------------------------------
    // 1. Signature. Razorpay signs `razorpay_order_id|razorpay_payment_id`.
    // -------------------------------------------------------------------------
    const expectedSignature = crypto
      .createHmac("sha256", RAZORPAY_KEY_SECRET)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest("hex");

    const encoder = new TextEncoder();
    const receivedBytes = encoder.encode(razorpay_signature);
    const expectedBytes = encoder.encode(expectedSignature);
    const isSignatureValid = receivedBytes.length === expectedBytes.length &&
      crypto.timingSafeEqual(receivedBytes, expectedBytes);

    if (!isSignatureValid) {
      // Do not log either signature: the comparison result is the only useful
      // fact, and echoing a computed HMAC into logs is needless exposure.
      console.error("Invalid payment signature", {
        razorpayOrderId: razorpay_order_id,
      });
      return json(
        { verified: false, error: "Invalid payment signature" },
        400,
      );
    }

    // -------------------------------------------------------------------------
    // 2. Ownership. Confirms the caller owns the order they are pointing at.
    //    Kept as a distinct check so an unrelated user cannot probe order ids,
    //    even though step 4 no longer trusts this id to select the target row.
    // -------------------------------------------------------------------------
    if (order_id) {
      const { data: order, error: orderError } = await supabaseClient
        .from("orders")
        .select("id, user_id, payment_status")
        .eq("id", order_id)
        .eq("user_id", user.id)
        .single();

      if (orderError || !order) {
        return json({ error: "Order not found or access denied" }, 404);
      }
    } else if (master_order_id) {
      const { data: masterOrder, error: masterOrderError } = await supabaseClient
        .from("master_orders")
        .select("id, user_id, payment_status")
        .eq("id", master_order_id)
        .eq("user_id", user.id)
        .single();

      if (masterOrderError || !masterOrder) {
        return json({ error: "Master order not found or access denied" }, 404);
      }
    }

    // -------------------------------------------------------------------------
    // 3. Ask Razorpay what actually happened. This is the authoritative source
    //    for the amount, the currency and the capture state.
    // -------------------------------------------------------------------------
    const paymentResponse = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(razorpay_payment_id)}`,
      {
        headers: {
          Authorization: `Basic ${btoa(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`)}`,
        },
      },
    );

    if (!paymentResponse.ok) {
      console.error("Could not fetch payment from Razorpay", {
        status: paymentResponse.status,
        razorpayOrderId: razorpay_order_id,
      });
      return json(
        {
          verified: false,
          error: "Could not confirm the payment with Razorpay — please retry",
          code: "PAYMENT_LOOKUP_FAILED",
        },
        502,
      );
    }

    const payment = await paymentResponse.json();

    // The payment must belong to the Razorpay order it was signed against.
    if (String(payment.order_id) !== razorpay_order_id) {
      console.error("Payment does not belong to the signed Razorpay order", {
        razorpayOrderId: razorpay_order_id,
      });
      return json(
        {
          verified: false,
          error: "Payment does not belong to this order",
          code: "PAYMENT_ORDER_MISMATCH",
        },
        400,
      );
    }

    // Only captured money settles an order. 'authorized' means the funds are
    // held but not taken, so treating it as paid would ship goods against money
    // that may never arrive.
    if (payment.status !== "captured") {
      console.warn("Payment is not captured", {
        razorpayOrderId: razorpay_order_id,
        status: payment.status,
      });
      return json(
        {
          verified: false,
          error: payment.status === "authorized"
            ? "Payment is authorized but not yet captured — your order stays pending. Do not pay again."
            : `Payment is not captured (status: ${payment.status})`,
          code: "PAYMENT_NOT_CAPTURED",
          payment_status: payment.status,
        },
        400,
      );
    }

    const capturedAmountPaise = Number(payment.amount);
    if (!Number.isInteger(capturedAmountPaise) || capturedAmountPaise <= 0) {
      return json(
        {
          verified: false,
          error: "Razorpay reported an unusable captured amount",
          code: "INVALID_CAPTURED_AMOUNT",
        },
        502,
      );
    }

    // -------------------------------------------------------------------------
    // 4. Settle. The RPC resolves the internal order from the Razorpay order id
    //    and requires the captured amount to equal what that order owes.
    // -------------------------------------------------------------------------
    const serviceRoleKey = SECRET_KEY;
    if (!serviceRoleKey) {
      console.error("SUPABASE_SERVICE_ROLE_KEY not configured");
      return json(
        {
          verified: false,
          error:
            "Server configuration error — cannot complete payment transition",
        },
        500,
      );
    }

    const supabaseServiceClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      serviceRoleKey,
    );

    const { data: settlement, error: settleError } = await supabaseServiceClient
      .rpc("settle_razorpay_payment", {
        p_razorpay_order_id: razorpay_order_id,
        p_razorpay_payment_id: razorpay_payment_id,
        p_amount_paise: capturedAmountPaise,
        p_currency: String(payment.currency ?? "INR"),
        p_expected_order_id: order_id ?? null,
        p_expected_master_order_id: master_order_id ?? null,
      });

    if (settleError) {
      // A mismatch here is a refusal, not a transient fault: the amount did not
      // match, the payment was already applied elsewhere, or the Razorpay order
      // is not bound to the order the caller named.
      console.error("settle_razorpay_payment failed:", {
        code: settleError.code,
        message: settleError.message,
        razorpayOrderId: razorpay_order_id,
      });

      const isRefusal = settleError.code === "22023" || // invalid_parameter_value
        settleError.code === "42501" || // insufficient_privilege
        settleError.code === "P0002"; // no_data_found

      return json(
        {
          verified: false,
          error: isRefusal
            ? "This payment does not match the amount owed on this order. Your order has not been marked paid — contact support before paying again."
            : "Payment confirmed but the order update failed — please retry",
          code: isRefusal ? "PAYMENT_BINDING_REJECTED" : "SETTLEMENT_FAILED",
          detail: settleError.message,
        },
        isRefusal ? 400 : 500,
      );
    }

    const result = (settlement ?? {}) as Record<string, unknown>;

    return json(
      {
        verified: true,
        ...(result.order_id ? { order_id: result.order_id } : {}),
        ...(result.master_order_id
          ? { master_order_id: result.master_order_id }
          : {}),
        payment_id: razorpay_payment_id,
        amount_paise: capturedAmountPaise,
        already_settled: result.already_settled === true,
        message: "Payment confirmed with Razorpay and order marked as paid",
      },
      200,
    );
  } catch (error) {
    console.error("Error verifying payment:", error);
    return json(
      {
        error: "Internal server error",
        message: error instanceof Error ? error.message : "Unknown error",
      },
      500,
    );
  }
});

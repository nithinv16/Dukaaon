// Supabase Edge Function to create Razorpay orders.
//
// The amount is NEVER taken from the caller. It is computed inside the database
// by create_payment_intent() from the order row itself, and the resulting
// Razorpay order id is bound to that intent. Settlement later resolves the
// internal order from the Razorpay order id, so a caller can neither choose the
// amount it pays nor the order a payment is applied to.
//
// Contract:
//   POST { order_id }         -> single-seller `orders` row
//   POST { master_order_id }  -> multi-seller `master_orders` row
//   Exactly one of the two. `amount` and `receipt` are rejected outright: a
//   client that still sends them is an old build whose payments must not
//   succeed, and failing loudly is safer than silently ignoring them.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { SECRET_KEY, PUBLISHABLE_KEY } from "../_shared/keys.ts";

const RAZORPAY_KEY_ID = Deno.env.get("RAZORPAY_KEY_ID") || "";
const RAZORPAY_KEY_SECRET = Deno.env.get("RAZORPAY_KEY_SECRET") || "";

interface CreateOrderRequest {
  order_id?: string;
  master_order_id?: string;
  notes?: Record<string, string>;
  // Rejected if present — see contract above.
  amount?: unknown;
  receipt?: unknown;
}

interface PaymentIntent {
  intent_id: string;
  amount_paise: number;
  currency: string;
  razorpay_order_id: string | null;
  order_id: string | null;
  master_order_id: string | null;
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

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return json({ error: "Missing authorization header" }, 401);
    }

    if (!RAZORPAY_KEY_ID || !RAZORPAY_KEY_SECRET) {
      console.error("Razorpay credentials missing", {
        hasKeyId: !!RAZORPAY_KEY_ID,
        hasKeySecret: !!RAZORPAY_KEY_SECRET,
      });
      return json(
        {
          error: "Razorpay credentials not configured",
          message:
            "Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in Supabase secrets",
        },
        500,
      );
    }

    const serviceRoleKey = SECRET_KEY;
    if (!serviceRoleKey) {
      console.error("SUPABASE_SERVICE_ROLE_KEY not configured");
      return json(
        {
          error: "Server configuration error",
          message: "Cannot determine the amount owed without service role access",
        },
        500,
      );
    }

    // Caller identity comes from the JWT, never from the body.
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

    const body: CreateOrderRequest = await req.json();
    const { order_id, master_order_id, notes } = body;

    // An old client that still proposes its own amount must not be able to pay.
    if (body.amount !== undefined || body.receipt !== undefined) {
      return json(
        {
          error: "Client-supplied amount is not accepted",
          code: "CLIENT_AMOUNT_REJECTED",
          message:
            "The payable amount is computed server-side from the order. Send only order_id or master_order_id. Please update the app.",
        },
        400,
      );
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

    const internalId = order_id ?? master_order_id!;
    if (!UUID_RE.test(internalId)) {
      return json({ error: "Order id must be a UUID" }, 400);
    }

    const supabaseServiceClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      serviceRoleKey,
    );

    // The database computes the amount from the order row, verifies that the
    // order belongs to this user, and refuses orders already paid.
    const { data: intentData, error: intentError } = await supabaseServiceClient
      .rpc("create_payment_intent", {
        p_user_id: user.id,
        p_order_id: order_id ?? null,
        p_master_order_id: master_order_id ?? null,
      });

    if (intentError || !intentData) {
      console.error("create_payment_intent failed:", intentError);
      // 42501 = insufficient_privilege (not the caller's order),
      // P0002 = no_data_found (unknown order).
      const status = intentError?.code === "42501"
        ? 403
        : intentError?.code === "P0002"
        ? 404
        : 400;
      return json(
        {
          error: "Could not start payment for this order",
          code: "PAYMENT_INTENT_FAILED",
          message: intentError?.message ?? "No payment intent returned",
        },
        status,
      );
    }

    const intent = intentData as PaymentIntent;
    const amountInPaise = Number(intent.amount_paise);
    const currency = intent.currency || "INR";

    if (!Number.isInteger(amountInPaise) || amountInPaise <= 0) {
      console.error("Payment intent returned an unusable amount", {
        intentId: intent.intent_id,
      });
      return json(
        { error: "Order amount is not payable", code: "INVALID_ORDER_AMOUNT" },
        400,
      );
    }

    // A retry reuses the Razorpay order already bound to this intent, so one
    // cart never produces several independently collectable Razorpay orders.
    if (intent.razorpay_order_id) {
      return json(
        {
          success: true,
          order_id: intent.razorpay_order_id,
          amount: amountInPaise,
          currency,
          intent_id: intent.intent_id,
          reused: true,
        },
        200,
      );
    }

    const razorpayResponse = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${btoa(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`)}`,
      },
      body: JSON.stringify({
        amount: amountInPaise,
        currency,
        // The intent id is the receipt, so a Razorpay order is traceable back to
        // exactly one internal order. Caller-supplied receipts are not accepted.
        receipt: intent.intent_id,
        notes: {
          ...(notes ?? {}),
          intent_id: intent.intent_id,
          ...(intent.order_id ? { internal_order_id: intent.order_id } : {}),
          ...(intent.master_order_id
            ? { internal_master_order_id: intent.master_order_id }
            : {}),
        },
      }),
    });

    if (!razorpayResponse.ok) {
      let errorData: any;
      try {
        errorData = await razorpayResponse.json();
      } catch {
        errorData = { message: await razorpayResponse.text() };
      }
      console.error("Razorpay API error:", {
        status: razorpayResponse.status,
        intentId: intent.intent_id,
      });
      return json(
        {
          error: "Failed to create Razorpay order",
          message: errorData?.error?.description || errorData?.message ||
            "Unknown error",
        },
        razorpayResponse.status,
      );
    }

    const razorpayOrder = await razorpayResponse.json();

    // Razorpay must have created the order for the amount we asked for.
    if (
      Number(razorpayOrder.amount) !== amountInPaise ||
      String(razorpayOrder.currency).toUpperCase() !== currency.toUpperCase()
    ) {
      console.error("Razorpay order does not match the requested amount", {
        intentId: intent.intent_id,
        requested: amountInPaise,
        returned: razorpayOrder.amount,
      });
      return json(
        {
          error: "Razorpay order does not match the amount owed",
          code: "AMOUNT_MISMATCH",
        },
        502,
      );
    }

    // Bind before returning: an unbound Razorpay order can never be settled, so
    // this must succeed for the payment to be completable.
    const { error: attachError } = await supabaseServiceClient
      .rpc("attach_razorpay_order", {
        p_intent_id: intent.intent_id,
        p_razorpay_order_id: razorpayOrder.id,
      });

    if (attachError) {
      console.error("attach_razorpay_order failed:", attachError);
      return json(
        {
          error: "Could not bind the payment to this order — please retry",
          code: "PAYMENT_BINDING_FAILED",
        },
        500,
      );
    }

    return json(
      {
        success: true,
        order_id: razorpayOrder.id,
        amount: razorpayOrder.amount,
        currency: razorpayOrder.currency,
        receipt: razorpayOrder.receipt,
        status: razorpayOrder.status,
        intent_id: intent.intent_id,
      },
      200,
    );
  } catch (error) {
    console.error("Error creating Razorpay order:", error);
    return json(
      {
        error: "Internal server error",
        message: error instanceof Error ? error.message : "Unknown error",
      },
      500,
    );
  }
});

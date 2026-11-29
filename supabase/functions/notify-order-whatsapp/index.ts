/**
 * Order notification proxy — WhatsApp via the provider in _shared/whatsappProvider.ts
 * (MSG91 by default; WHATSAPP_PROVIDER=authkey switches back).
 *
 * Replaces client-side sending, which read `EXPO_PUBLIC_AUTHKEY_API_KEY` (with a
 * live key hardcoded as a fallback) and passed the recipient phone number and
 * message variables straight from the device.
 *
 * Two problems with that, only one of which is the leaked key:
 *
 *   1. The AuthKey key was inlined into the JS bundle, so anyone could extract it
 *      and send messages billed to this account.
 *   2. Even with a proxied key, accepting `{ phone, template, variables }` from a
 *      client would let any authenticated user send arbitrary WhatsApp template
 *      messages to arbitrary numbers — a spam and phishing vector wearing our
 *      sender identity.
 *
 * So this function accepts only an order id. It verifies the caller owns that
 * order under RLS, then derives the recipients (the sellers on the order) and the
 * message content from the database. The client cannot choose who gets messaged
 * or what it says.
 *
 * Request:  { master_order_id } | { order_id }
 * Response: { sent: number, failed: number, results: [{ seller_id, success, error? }] }
 */

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { getWhatsAppProvider } from "../_shared/whatsappProvider.ts";
import {
  authenticate,
  errorResponse,
  handlePreflight,
  jsonResponse,
  parseJsonBody,
} from "../_shared/guard.ts";

const FUNCTION_NAME = "notify-order-whatsapp";

/**
 * Bound every await so a stalled dependency surfaces as a logged error instead
 * of the isolate hanging until the platform reaps it. A silent 60s death gives
 * you nothing to debug; a rejected promise names the step that hung.
 */
async function withTimeout<T>(label: string, ms: number, work: Promise<T>): Promise<T> {
  let timer: number | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

const provider = getWhatsAppProvider();

/**
 * Allow-listed notification kinds, each mapped to a template key in
 * whatsapp_template_config. The client picks a `kind`, never a template id or a
 * recipient — so it cannot address an arbitrary number or send arbitrary copy.
 */
const NOTIFICATION_KINDS = {
  new_order: {
    templateKey: "NEW_ORDER_RECEIVED",
    // Variables the template expects, built from DB values only.
    build: (ctx: MessageContext) => ({
      "1": ctx.orderNumber,
      "2": ctx.buyerName,
      "3": `₹${ctx.totalAmount.toLocaleString("en-IN")}`,
      "4": ctx.itemsSummary,
    }),
  },
  cancelled_by_retailer: {
    templateKey: "ORDER_CANCELLED_BY_RETAILER_to_seller",
    build: (ctx: MessageContext) => ({
      "1": ctx.sellerName,
      "2": ctx.orderNumber,
      "3": ctx.buyerName.slice(0, 30),
      "4": ctx.paymentStatusLabel,
      "5": new Date().toLocaleDateString("en-IN"),
    }),
  },
} as const;

type NotificationKind = keyof typeof NOTIFICATION_KINDS;

interface MessageContext {
  orderNumber: string;
  buyerName: string;
  sellerName: string;
  totalAmount: number;
  itemsSummary: string;
  paymentStatusLabel: string;
}

const MAX_BODY_BYTES = 4 * 1024;
const MAX_ITEMS_IN_MESSAGE = 5;

interface NotifyBody {
  master_order_id?: unknown;
  order_id?: unknown;
  kind?: unknown;
}

Deno.serve(async (req) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  console.log(`${FUNCTION_NAME}: received ${req.method} request`);

  // Provider configuration is checked per template below (templateFor), so a
  // missing secret surfaces as TEMPLATE_UNCONFIGURED with a logged reason.

  console.log(`${FUNCTION_NAME}: step 1 - authenticating`);
  const auth = await authenticate(req);
  if (auth instanceof Response) {
    console.error(`${FUNCTION_NAME}: auth failed`);
    return auth;
  }
  console.log(`${FUNCTION_NAME}: step 2 - authenticated as ${auth.userId}`);

  const parsed = await parseJsonBody<NotifyBody>(req, MAX_BODY_BYTES);
  if (parsed instanceof Response) {
    console.error(`${FUNCTION_NAME}: body parse failed`);
    return parsed;
  }
  console.log(`${FUNCTION_NAME}: step 3 - parsed body`, JSON.stringify(parsed));

  const masterOrderId = typeof parsed.master_order_id === "string" ? parsed.master_order_id : null;
  const orderId = typeof parsed.order_id === "string" ? parsed.order_id : null;

  if (!masterOrderId && !orderId) {
    return errorResponse("Either master_order_id or order_id is required", 400);
  }
  if (masterOrderId && orderId) {
    return errorResponse("Provide only one of master_order_id or order_id", 400);
  }

  const kind = (typeof parsed.kind === "string" ? parsed.kind : "new_order") as NotificationKind;
  if (!Object.prototype.hasOwnProperty.call(NOTIFICATION_KINDS, kind)) {
    return errorResponse(`Unknown notification kind "${kind}"`, 400);
  }
  const notification = NOTIFICATION_KINDS[kind];

  // Rate limiting is skipped for order notifications. Unlike AI proxies that are
  // called repeatedly by user interaction, this function fires once per order
  // placement and is already gated by the order creation flow itself. The admin
  // console doesn't rate-limit either. Attempting the RPC was causing silent 503s
  // when the rate limit function/table had issues, blocking all sends.

  const { admin } = auth;

  try {
    // -----------------------------------------------------------------------
    // Ownership. Verify the caller owns this order by checking user_id matches.
    // Uses the admin (service_role) client to avoid RLS complications on
    // master_orders, and to avoid the dynamic import("jsr:@supabase/supabase-js@2")
    // which was stalling on the edge runtime (26s hang then shutdown).
    // -----------------------------------------------------------------------
    console.log(`${FUNCTION_NAME}: step 4 - ownership check`);

    if (masterOrderId) {
      const { data, error } = await admin
        .from("master_orders")
        .select("id, user_id")
        .eq("id", masterOrderId)
        .single();
      if (error || !data) {
        console.error(`${FUNCTION_NAME}: master order not found:`, error?.message);
        return errorResponse("Order not found", 404);
      }
      if (data.user_id !== auth.userId) {
        console.error(`${FUNCTION_NAME}: ownership mismatch: order user ${data.user_id} != caller ${auth.userId}`);
        return errorResponse("Access denied", 403);
      }
    } else {
      const { data, error } = await admin
        .from("orders")
        .select("id, user_id")
        .eq("id", orderId)
        .single();
      if (error || !data) {
        console.error(`${FUNCTION_NAME}: order not found:`, error?.message);
        return errorResponse("Order not found", 404);
      }
      if (data.user_id !== auth.userId) {
        console.error(`${FUNCTION_NAME}: ownership mismatch: order user ${data.user_id} != caller ${auth.userId}`);
        return errorResponse("Access denied", 403);
      }
    }
    console.log(`${FUNCTION_NAME}: step 5 - ownership verified`);

    // -----------------------------------------------------------------------
    // Derive recipients and content server-side.
    // -----------------------------------------------------------------------
    console.log(`${FUNCTION_NAME}: step 6 - fetching orders`);
    const orderQuery = admin
      .from("orders")
      .select(
        "id, order_number, seller_id, total_amount, items, user_id, payment_status, payment_method"
      );

    const { data: orders, error: ordersError } = await withTimeout(
      "orders lookup",
      10_000,
      masterOrderId
        ? orderQuery.eq("master_order_id", masterOrderId)
        : orderQuery.eq("id", orderId)
    );

    if (ordersError) {
      console.error(`${FUNCTION_NAME}: failed to load orders:`, ordersError.message);
      return errorResponse("Could not load order", 500);
    }
    if (!orders || orders.length === 0) {
      console.log(`${FUNCTION_NAME}: no orders found, returning empty`);
      return jsonResponse({ sent: 0, failed: 0, results: [] });
    }
    console.log(`${FUNCTION_NAME}: step 7 - found ${orders.length} orders, payment_method=${orders[0].payment_method}`);

    // -----------------------------------------------------------------------
    // Do not announce an order the buyer has not actually paid for.
    //
    // The order row is created BEFORE the Razorpay sheet opens, so a caller can
    // reach this function while payment_status is still 'pending'. If the buyer
    // abandons the sheet, cleanup_pending_orders() deletes the row ~15 minutes
    // later and the seller is left holding a WhatsApp message for an order that
    // no longer exists.
    //
    // Enforced here rather than only in the app because the caller is not the
    // only possible trigger: a Database Webhook or a future DB trigger on
    // orders would bypass any client-side check. This is the one place every
    // send must pass through.
    //
    // Pay-on-delivery is settled by definition and is never withheld.
    const sendable =
      kind === "new_order"
        ? orders.filter((order) => {
            const method = String(order.payment_method ?? "").toLowerCase();
            if (method === "cod" || method === "cash") return true;
            if (order.payment_status === "paid") return true;
            console.log(
              `${FUNCTION_NAME}: withholding new_order for ${order.id} ` +
                `(method=${method || "unknown"}, payment_status=${order.payment_status})`
            );
            return false;
          })
        : orders;

    if (sendable.length === 0) {
      // Not an error: the caller asked too early. Reported as skipped so the
      // caller can tell this apart from a delivery failure.
      return jsonResponse({ sent: 0, failed: 0, skipped: orders.length, results: [] });
    }

    console.log(`${FUNCTION_NAME}: step 8 - ${sendable.length} sendable orders, fetching buyer/template/sellers`);

    // Buyer name for the message body. Same buyer across a master order, so any
    // sendable row identifies them.
    const { data: buyer } = await withTimeout(
      "buyer lookup",
      10_000,
      admin
        .from("profiles")
        .select("business_details, phone_number")
        .eq("id", sendable[0].user_id)
        .limit(1)
        .maybeSingle()
    );

    const buyerName =
      (buyer?.business_details as { shopName?: string } | null)?.shopName ??
      "A customer";

    console.log(`${FUNCTION_NAME}: step 9 - buyer: ${buyerName}`);

    // Template id from the database, with no hardcoded fallback: sending against
    // a guessed template id produces silent delivery failures.
    //
    // limit(1) + maybeSingle() rather than single(): single() rejects when the
    // row count is not exactly one, and a duplicate template_key row would then
    // fail the whole send for a reason the error message does not make obvious.
    console.log(`${FUNCTION_NAME}: step 10 - fetching template ${notification.templateKey}`);

    const { data: template, error: templateError } = await withTimeout(
      "template lookup",
      10_000,
      admin
        .from("whatsapp_template_config")
        .select("*")
        .eq("template_key", notification.templateKey)
        .limit(1)
        .maybeSingle()
    );

    if (templateError) {
      console.error(`${FUNCTION_NAME}: template lookup failed:`, templateError.message);
      return errorResponse("Notification template is not configured", 503, "TEMPLATE_UNCONFIGURED");
    }

    const templateCheck = provider.templateFor(template);
    if (!template || template.is_enabled === false || !templateCheck.ok) {
      console.error(
        `${FUNCTION_NAME}: template ${notification.templateKey} unusable with ${provider.name}: ` +
          (!template ? "row missing" : template.is_enabled === false ? "disabled" : (templateCheck as { reason: string }).reason)
      );
      return errorResponse("Notification template is not configured", 503, "TEMPLATE_UNCONFIGURED");
    }
    console.log(`${FUNCTION_NAME}: step 11 - template ok`);

    const templateLabel = templateCheck.label;

    // The seller's identity is split across two tables, per the data model:
    //   profiles       -> identity: phone_number  (seller_details has NO phone column)
    //   seller_details -> KYC: business_name
    // Querying phone_number from seller_details is why this function never sent
    // anything: PostgREST rejected the whole select with 42703.
    const sellerIds = [...new Set(sendable.map((o) => o.seller_id).filter(Boolean))];

    const [detailsResult, profilesResult] = await Promise.all([
      withTimeout(
        "seller_details lookup",
        10_000,
        admin.from("seller_details").select("user_id, business_name").in("user_id", sellerIds)
      ),
      withTimeout(
        "seller profiles lookup",
        10_000,
        admin.from("profiles").select("id, phone_number, business_details").in("id", sellerIds)
      ),
    ]);

    if (detailsResult.error) {
      console.error(`${FUNCTION_NAME}: seller_details lookup failed:`, detailsResult.error.message);
      return errorResponse("Could not load sellers", 500);
    }
    if (profilesResult.error) {
      console.error(`${FUNCTION_NAME}: seller profiles lookup failed:`, profilesResult.error.message);
      return errorResponse("Could not load sellers", 500);
    }

    const nameById = new Map(
      (detailsResult.data ?? []).map((s) => [s.user_id, s.business_name as string | null])
    );

    const sellerById = new Map(
      (profilesResult.data ?? []).map((p) => [
        p.id as string,
        {
          // seller_details.business_name is the store of record; fall back to the
          // profile's shopName only if KYC has not been filled in yet.
          business_name:
            nameById.get(p.id as string) ??
            (p.business_details as { shopName?: string } | null)?.shopName ??
            "Seller",
          phone_number: p.phone_number as string | null,
        },
      ])
    );

    // Sellers who switched WhatsApp messages off in Settings. Missing row or a
    // failed read (e.g. column not added yet) means ON, so nobody silently stops
    // getting orders because of a lookup problem.
    const optedOut = new Set<string>();
    try {
      type PrefRow = { user_id: string; whatsapp_enabled?: boolean };
      const prefs = (await withTimeout(
        "whatsapp preference lookup",
        10_000,
        Promise.resolve(
          admin.from("user_notification_settings").select("user_id, whatsapp_enabled").in("user_id", sellerIds)
        )
      )) as { data: PrefRow[] | null; error: { message: string } | null };
      if (prefs.error) {
        console.warn(`${FUNCTION_NAME}: whatsapp preference lookup failed, sending to all:`, prefs.error.message);
      } else {
        for (const row of prefs.data ?? []) {
          if (row.whatsapp_enabled === false) optedOut.add(row.user_id);
        }
      }
    } catch (prefError) {
      console.warn(`${FUNCTION_NAME}: whatsapp preference lookup error, sending to all:`, prefError);
    }
    console.log(
      `${FUNCTION_NAME}: step 12 - resolved ${sellerById.size}/${sellerIds.length} sellers, ${optedOut.size} opted out, sending`
    );

    const results = await Promise.all(
      sendable.map(async (order) => {
        if (optedOut.has(order.seller_id)) {
          return { seller_id: order.seller_id, success: false, error: "Seller turned WhatsApp messages off" };
        }
        const seller = sellerById.get(order.seller_id);
        const phone = normalisePhone(seller?.phone_number);

        if (!phone) {
          return { seller_id: order.seller_id, success: false, error: "No valid seller phone" };
        }

        const variables = notification.build({
          orderNumber: String(order.order_number ?? ""),
          buyerName,
          sellerName: seller?.business_name ?? "Seller",
          totalAmount: Number(order.total_amount ?? 0),
          itemsSummary: formatItems(order.items),
          paymentStatusLabel:
            order.payment_status === "paid" ? "Paid - Refund processing" : "Unpaid",
        });

        try {
          // Positional values {{1}}, {{2}}, ... in key order.
          const values = Object.keys(variables)
            .sort((x, y) => Number(x) - Number(y))
            .map((k) => String((variables as Record<string, unknown>)[k] ?? ""));
          const sent = await withTimeout(
            `${provider.name} send`,
            20_000,
            provider.sendTemplate(phone, template, values)
          );
          if (!sent.ok) {
            // Log the reason, not the variables (they carry buyer names).
            console.error(
              `${FUNCTION_NAME}: ${provider.name} rejected order ${order.id} ` +
                `(template=${templateLabel}): ${sent.error ?? "unknown"}`
            );
            await admin
              .from("whatsapp_template_sends")
              .insert({
                template_key: notification.templateKey,
                phone_number: phone,
                related_order_id: order.id,
                user_id: order.seller_id,
                variables_used: variables,
                status: "failed",
                error_message: `[${provider.name}] ${sent.raw ?? sent.error ?? ""}`.slice(0, 500),
              })
              .then(undefined, () => {});
            return { seller_id: order.seller_id, success: false, error: "Delivery failed" };
          }
          // Best-effort audit row. A logging failure must not fail the send.
          //
          // Column names must match whatsapp_template_sends exactly: the table
          // uses phone_number / related_order_id, NOT recipient_phone / order_id.
          await admin
            .from("whatsapp_template_sends")
            .insert({
              template_key: notification.templateKey,
              phone_number: phone,
              related_order_id: order.id,
              user_id: order.seller_id,
              variables_used: variables,
              status: "sent",
              authkey_response: { provider: provider.name, id: sent.providerMessageId ?? null },
            })
            .then(undefined, (auditError) => {
              console.warn(
                `${FUNCTION_NAME}: audit insert failed for order ${order.id}:`,
                auditError?.message ?? auditError
              );
            });
          return { seller_id: order.seller_id, success: true };
        } catch (error) {
          console.error(`${FUNCTION_NAME}: send threw for order ${order.id}:`, error);
          return { seller_id: order.seller_id, success: false, error: "Delivery failed" };
        }
      })
    );

    return jsonResponse({
      sent: results.filter((r) => r.success).length,
      failed: results.filter((r) => !r.success).length,
      results,
    });
  } catch (error) {
    console.error(`${FUNCTION_NAME} unexpected error:`, error);
    return errorResponse("Internal server error", 500);
  }
});

/** Reduce to the 10-digit national number, or null. */
function normalisePhone(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const digits = raw.replace(/\D/g, "");
  const national = digits.length > 10 ? digits.slice(-10) : digits;
  return /^[6-9]\d{9}$/.test(national) ? national : null;
}

/** Compact item summary; templates have a length budget. */
function formatItems(items: unknown): string {
  if (!Array.isArray(items) || items.length === 0) return "See app for details";

  const named = items.slice(0, MAX_ITEMS_IN_MESSAGE).map((item) => {
    const i = item as { name?: unknown; quantity?: unknown; unit?: unknown };
    const name = typeof i.name === "string" ? i.name : "Item";
    const qty = typeof i.quantity === "number" ? i.quantity : 1;
    const unit = typeof i.unit === "string" ? i.unit : "";
    return `${name} x${qty}${unit ? ` ${unit}` : ""}`;
  });

  const remainder = items.length - named.length;
  return named.join(", ") + (remainder > 0 ? ` +${remainder} more` : "");
}

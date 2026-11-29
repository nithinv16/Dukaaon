/**
 * What happens when someone taps a button. These are the only paths that place
 * an order or change an order's status, and each is the person's own tap:
 *
 *   Place order (shop)  -> whatsapp_place_cod_order, refused unless the cart
 *                          still matches the summary they were shown
 *   Accept (seller)     -> pending/placed -> confirmed, shop told
 *   Reject (seller)     -> asks again, then pending/placed -> rejected, shop told
 */

import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import type { WhatsAppProvider } from "../_shared/whatsappProvider.ts";
import { type ConversationState, loadState, rememberButtons, saveState, withinWindow } from "./conversation.ts";
import { asLang, type Lang, statusLabel, tr } from "./i18n.ts";
import { type ButtonAction, itemsSummary, type OutMessage, placedMessage, type Preview, problemMessage, summaryMessage } from "./summary.ts";
import type { DaiUser } from "./tools.ts";
import { sellerOrderCard } from "./tools.ts";

export interface ActionContext {
  admin: SupabaseClient;
  provider: WhatsAppProvider;
  user: DaiUser;
  lang: Lang;
  state: ConversationState;
  /** Work to run after the reply has been sent (e.g. telling the sellers). */
  after: Array<() => Promise<void>>;
}

const ACTIONABLE = ["pending", "placed"];

/** Returns the messages to send back, or null when the tap should go to Dai. */
export async function handleButton(ctx: ActionContext, action: ButtonAction): Promise<OutMessage[] | null> {
  switch (action.kind) {
    case "change":
      return null;
    case "place":
      return ctx.user.role === "retailer" ? await placeOrder(ctx, action.hash) : [];
    case "accept":
    case "reject":
    case "rejectYes":
    case "keep":
      return ctx.user.role === "seller" ? await sellerAction(ctx, action.kind, action.orderId) : [];
  }
}

// ---------------------------------------------------------------------------
// Shop: Place order

async function placeOrder(ctx: ActionContext, hash: string): Promise<OutMessage[]> {
  const { data, error } = await ctx.admin.rpc("whatsapp_place_cod_order", { p_user_id: ctx.user.id, p_cart_hash: hash });
  if (error) {
    console.error("[whatsapp-webhook] place order failed", { code: error.code, message: error.message?.slice(0, 200) });
    return [{ text: tr(ctx.lang, "orderFailed") }];
  }
  const result = data as Omit<Preview, "status"> & {
    status: string; preview?: Preview; orders?: PlacedRow[]; master_order_id?: string; pending_count?: number;
  };
  switch (result.status) {
    case "placed": {
      ctx.state.checkout = null;
      // Best effort, after the shop's reply: the order exists whatever happens
      // to the notifications.
      const placed = result.orders ?? [];
      ctx.after.push(() =>
        notifySellersOfOrder(ctx, placed).catch((e) =>
          console.warn("[whatsapp-webhook] seller notify failed", String(e).slice(0, 200))
        )
      );
      return [{
        text: placedMessage(ctx.lang, {
          orders: result.orders ?? [], total: Number(result.total ?? 0), pending_count: result.pending_count,
        }),
      }];
    }
    case "cart_empty":
      return [{ text: tr(ctx.lang, "alreadyPlaced") }];
    case "cart_changed": {
      const p = result.preview as Preview;
      ctx.state.checkout = { hash: String(p.cart_hash), total: Number(p.total), at: new Date().toISOString() };
      return [{ text: tr(ctx.lang, "cartChanged") }, summaryMessage(ctx.lang, p)];
    }
    case "not_retailer":
      return [];
    default:
      return [{ text: problemMessage(ctx.lang, result as Preview) }];
  }
}

interface PlacedRow {
  id: string;
  order_number: string;
  seller_id: string;
  seller_name: string;
  total_amount: number;
  delivery_fee: number;
  price_pending?: boolean;
}

/**
 * Tell each seller, the same way an app order does (template NEW_ORDER_RECEIVED,
 * skipped for sellers who switched WhatsApp off). When the seller has written
 * to us in the last 24 hours, the Accept / Reject card follows.
 */
async function notifySellersOfOrder(ctx: ActionContext, orders: PlacedRow[]): Promise<void> {
  if (orders.length === 0) return;
  const sellerIds = [...new Set(orders.map((o) => o.seller_id))];
  const [{ data: template }, { data: sellers }, { data: prefs }, { data: rows }] = await Promise.all([
    ctx.admin.from("whatsapp_template_config").select("*").eq("template_key", "NEW_ORDER_RECEIVED").limit(1).maybeSingle(),
    ctx.admin.from("profiles").select("id, phone_number, language").in("id", sellerIds),
    ctx.admin.from("user_notification_settings").select("user_id, whatsapp_enabled").in("user_id", sellerIds),
    ctx.admin.from("orders").select("id, order_number, items, total_amount").in("id", orders.map((o) => o.id)),
  ]);
  const optedOut = new Set((prefs ?? []).filter((p) => p.whatsapp_enabled === false).map((p) => p.user_id));
  const sellerById = new Map((sellers ?? []).map((s) => [s.id as string, s]));
  const rowById = new Map((rows ?? []).map((r) => [r.id as string, r]));
  const usable = template && template.is_enabled !== false && ctx.provider.templateFor(template).ok;

  for (const order of orders) {
    if (optedOut.has(order.seller_id)) continue;
    const seller = sellerById.get(order.seller_id);
    const phone = String(seller?.phone_number ?? "").replace(/\D/g, "").slice(-10);
    if (!/^[6-9]\d{9}$/.test(phone)) continue;
    const row = rowById.get(order.id);
    const items = itemsSummary(row?.items, 5).replace(/\n/g, ", ").replace(/• /g, "");
    if (usable) {
      const values = [order.order_number, ctx.user.name, `₹${Number(order.total_amount).toLocaleString("en-IN")}`, items || "See app"];
      const sent = await ctx.provider.sendTemplate(phone, template, values);
      await ctx.admin.from("whatsapp_template_sends").insert({
        template_key: "NEW_ORDER_RECEIVED", phone_number: phone, related_order_id: order.id, user_id: order.seller_id,
        variables_used: { "1": values[0], "2": values[1], "3": values[2], "4": values[3] },
        status: sent.ok ? "sent" : "failed",
        error_message: sent.ok ? null : `[${ctx.provider.name}] ${sent.error ?? ""}`.slice(0, 500),
        authkey_response: sent.ok ? { provider: ctx.provider.name, id: sent.providerMessageId ?? null, source: "whatsapp-dai" } : null,
      }).then(undefined, () => {});
    }
    const sellerState = await loadState(ctx.admin, phone);
    if (withinWindow(sellerState) && row) {
      const card = sellerOrderCard(asLang(seller?.language), { ...row, id: order.id }, ctx.user.name);
      const sent = await ctx.provider.sendButtons(phone, card.text, card.buttons ?? []);
      if (sent.ok) {
        rememberButtons(sellerState, card.buttons ?? []);
        await saveState(ctx.admin, phone, sellerState);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Seller: Accept / Reject

async function sellerAction(ctx: ActionContext, kind: "accept" | "reject" | "rejectYes" | "keep", orderId: string): Promise<OutMessage[]> {
  const { data: order } = await ctx.admin
    .from("orders")
    .select("id, order_number, status, user_id, seller_id")
    .eq("id", orderId)
    .eq("seller_id", ctx.user.id)
    .maybeSingle();
  if (!order) return [{ text: tr(ctx.lang, "orderNotFound") }];
  const n = String(order.order_number ?? "");
  if (!ACTIONABLE.includes(String(order.status))) {
    return [{ text: tr(ctx.lang, "sellerAlreadyHandled", { n, status: statusLabel(ctx.lang, String(order.status)) }) }];
  }
  if (kind === "keep") return [{ text: tr(ctx.lang, "keptOrder", { n }) }];
  if (kind === "reject") {
    // Rejecting can't be undone, so ask once more.
    return [{
      text: tr(ctx.lang, "rejectConfirm", { n }),
      buttons: [
        { id: `so:rejy:${order.id}`, title: tr(ctx.lang, "btnYesReject") },
        { id: `so:keep:${order.id}`, title: tr(ctx.lang, "btnKeep") },
      ],
    }];
  }

  const accept = kind === "accept";
  const now = new Date().toISOString();
  // Same change the seller app makes (wholesaler/orders/details.tsx), as a
  // compare-and-set on the status so a double tap or an app action wins cleanly.
  const { data: updated, error } = await ctx.admin
    .from("orders")
    .update(accept ? { status: "confirmed", updated_at: now } : { status: "rejected", cancellation_reason: "Rejected by seller", updated_at: now })
    .eq("id", order.id)
    .eq("seller_id", ctx.user.id)
    .in("status", ACTIONABLE)
    .select("id");
  if (error || !updated || updated.length === 0) {
    const { data: fresh } = await ctx.admin.from("orders").select("status").eq("id", order.id).maybeSingle();
    return [{ text: tr(ctx.lang, "sellerAlreadyHandled", { n, status: statusLabel(ctx.lang, String(fresh?.status ?? order.status)) }) }];
  }

  await ctx.admin.from("whatsapp_order_responses").insert({
    order_id: order.id, seller_id: ctx.user.id, phone_number: ctx.user.phone,
    action: accept ? "confirm" : "reject", reason: accept ? null : "Rejected by seller",
    processed: true, processed_at: now,
  }).then(undefined, () => {});

  await notifyBuyer(ctx, order, accept);
  return [{ text: tr(ctx.lang, accept ? "sellerAccepted" : "sellerRejected", { n }) }];
}

/** In-app notification like the seller app sends, plus WhatsApp if the shop's window is open. */
async function notifyBuyer(
  ctx: ActionContext,
  order: { id: string; order_number: string | null; user_id: string },
  accepted: boolean,
): Promise<void> {
  const ref = order.order_number ? ` #${order.order_number}` : "";
  const { error } = await ctx.admin.from("notifications").insert({
    user_id: order.user_id,
    seller_id: ctx.user.id,
    title: accepted ? "Order confirmed" : "Order rejected",
    message: accepted ? `Your order${ref} was confirmed by the seller.` : `The seller could not take your order${ref}.`,
    type: "order_update",
    category: "order",
    reference_type: "order",
    reference_id: order.id,
    data: { order_id: order.id, order_number: order.order_number ?? null, status: accepted ? "confirmed" : "rejected", source: "whatsapp" },
  });
  if (error) console.warn("[whatsapp-webhook] buyer notification failed", { code: error.code });

  const [{ data: buyer }, { data: pref }] = await Promise.all([
    ctx.admin.from("profiles").select("phone_number, language").eq("id", order.user_id).maybeSingle(),
    ctx.admin.from("user_notification_settings").select("whatsapp_enabled").eq("user_id", order.user_id).maybeSingle(),
  ]);
  // A shop that sent STOP gets the in-app notice only.
  if (pref?.whatsapp_enabled === false) return;
  const phone = String(buyer?.phone_number ?? "").replace(/\D/g, "").slice(-10);
  if (!/^[6-9]\d{9}$/.test(phone)) return;
  const buyerState = await loadState(ctx.admin, phone);
  if (!withinWindow(buyerState)) return;
  const lang = asLang(buyer?.language);
  const n = String(order.order_number ?? "");
  await ctx.provider.sendText(phone, tr(lang, accepted ? "buyerAccepted" : "buyerRejected", { n, seller: ctx.user.name }));
}

// ---------------------------------------------------------------------------
// Hand-off to a person

/**
 * Sends the support number a template (works outside the 24 h window). At most
 * one hand-off per person per 30 minutes.
 */
export async function requestHandoff(
  admin: SupabaseClient,
  provider: WhatsAppProvider,
  user: DaiUser,
  state: ConversationState,
  summary: string,
): Promise<boolean> {
  if (state.handoffAt && Date.now() - Date.parse(state.handoffAt) < 30 * 60_000) return true;
  const support = (Deno.env.get("WA_SUPPORT_NUMBER") ?? "8089668552").replace(/\D/g, "").slice(-10);
  const { data: template } = await admin
    .from("whatsapp_template_config").select("*").eq("template_key", "GENERAL_RESPONSE").limit(1).maybeSingle();
  if (!template || !provider.templateFor(template).ok) {
    console.error("[whatsapp-webhook] hand-off template GENERAL_RESPONSE unusable");
    return false;
  }
  const who = `${user.name} (${user.role}, ${user.phone})`;
  const message = `Please call ${who}. ${summary}`.slice(0, 900);
  const sent = await provider.sendTemplate(support, template, ["Dukaaon support", message]);
  await admin.from("whatsapp_template_sends").insert({
    template_key: "GENERAL_RESPONSE", phone_number: support, user_id: user.id,
    variables_used: { "1": "Dukaaon support", "2": message }, status: sent.ok ? "sent" : "failed",
    error_message: sent.ok ? null : `[${provider.name}] ${sent.error ?? ""}`.slice(0, 500),
    authkey_response: sent.ok ? { provider: provider.name, id: sent.providerMessageId ?? null, source: "whatsapp-dai-handoff" } : null,
  }).then(undefined, () => {});
  if (sent.ok) state.handoffAt = new Date().toISOString();
  return sent.ok;
}

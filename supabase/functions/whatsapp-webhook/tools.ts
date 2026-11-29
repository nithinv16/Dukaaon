/**
 * Dai's tools on WhatsApp. Every tool acts for ctx.user, the profile the
 * sender's phone number belongs to, and every query is scoped to that id, so
 * nothing a message says can reach another shop's cart or orders.
 *
 * Nothing here places an order or changes an order's status. Those happen only
 * when the person taps a button (actions.ts): Place order for a shop,
 * Accept / Reject for a seller.
 */

import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import type { ConversationState, ShownProduct } from "./conversation.ts";
import type { Lang } from "./i18n.ts";
import { BTN, itemsSummary, type OutMessage, type Preview, summaryMessage } from "./summary.ts";
import { rupees, statusLabel, tr } from "./i18n.ts";

export interface DaiUser {
  id: string;
  role: "retailer" | "seller";
  phone: string;
  name: string;
  ownerName: string;
  lat: number | null;
  lng: number | null;
  address: string;
}

export interface ToolContext {
  admin: SupabaseClient;
  user: DaiUser;
  lang: Lang;
  state: ConversationState;
  /** Messages to send after Dai's reply (summaries with buttons). */
  extra: OutMessage[];
  /** Set by talk_to_person. */
  handoff: string | null;
  toolsUsed: string[];
}

export interface ClaudeTool {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIONABLE = ["pending", "placed"];
/** Sellable product statuses, as in the app (screens/product/[id].tsx). */
const SELLABLE = ["available", "active"];
const PRICE_PENDING_NOTE = "Price not confirmed yet. The shop pays the price on delivery, in cash.";
const SELLER_VISIBLE_METHODS = ["cod", "cash", "credit"];

const obj = (props: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties: props,
  required,
  additionalProperties: false,
});

const TALK_TO_PERSON: ClaudeTool = {
  name: "talk_to_person",
  description:
    "Ask the Dukaaon support team to call this person. Use when they ask for a human, have a complaint, a payment or delivery problem, want to cancel or change a placed order, or when you cannot help.",
  input_schema: obj({ summary: { type: "string", description: "One or two sentences in English: what they need." } }, ["summary"]),
};

export const RETAILER_TOOLS: ClaudeTool[] = [
  {
    name: "search_products",
    description:
      "Search products sold by sellers near the shop. Returns numbered results with product_id, price per unit, minimum order quantity and seller. Search one product at a time.",
    input_schema: obj({
      query: { type: "string", description: "Product name in ENGLISH, translated from the shop's words, e.g. 'salt', 'sunflower oil', 'parle g'." },
      max_results: { type: "integer", minimum: 1, maximum: 10 },
    }, ["query"]),
  },
  {
    name: "get_cart",
    description: "The shop's current cart (the same cart as in the app) at today's prices, with delivery fee and total, or the problems that stop ordering.",
    input_schema: obj({}),
  },
  {
    name: "add_to_cart",
    description: "Add a product to the cart, or add more of it if it is already there. Use a product_id from search_products or the recent products list.",
    input_schema: obj({
      product_id: { type: "string" },
      quantity: { type: "integer", minimum: 1, description: "How many units to add." },
    }, ["product_id", "quantity"]),
  },
  {
    name: "set_cart_quantity",
    description: "Set the quantity of a product already in the cart. 0 removes it.",
    input_schema: obj({ product_id: { type: "string" }, quantity: { type: "integer", minimum: 0 } }, ["product_id", "quantity"]),
  },
  {
    name: "clear_cart",
    description: "Remove everything from the cart. Only after the shop has clearly confirmed they want the whole cart emptied.",
    input_schema: obj({ confirmed: { type: "boolean" } }, ["confirmed"]),
  },
  {
    name: "checkout_summary",
    description:
      "When the shop wants to order, check out or confirm: sends them the order summary with a 'Place order' button that they tap themselves. You cannot place orders.",
    input_schema: obj({}),
  },
  {
    name: "get_my_orders",
    description: "The shop's recent orders with status, seller and amount.",
    input_schema: obj({ limit: { type: "integer", minimum: 1, maximum: 5 } }),
  },
  {
    name: "get_order_details",
    description: "Items, status and amounts of one of the shop's orders.",
    input_schema: obj({ order_number: { type: "string" } }, ["order_number"]),
  },
  {
    name: "repeat_last_order",
    description: "Put the items of the shop's last order back into the cart at today's prices (skips items no longer sold). Does not place the order.",
    input_schema: obj({}),
  },
  TALK_TO_PERSON,
];

export const SELLER_TOOLS: ClaudeTool[] = [
  {
    name: "list_my_orders",
    description: "Orders shops placed with this seller. filter: new (waiting for accept/reject), active (accepted, not delivered), today, recent.",
    input_schema: obj({ filter: { type: "string", enum: ["new", "active", "today", "recent"] } }, ["filter"]),
  },
  {
    name: "get_order_details",
    description: "Items, shop, address, status and amounts of one of this seller's orders.",
    input_schema: obj({ order_number: { type: "string" } }, ["order_number"]),
  },
  {
    name: "offer_order_buttons",
    description:
      "Send the seller an order card with Accept and Reject buttons for a NEW order. The seller taps a button themselves; you cannot accept or reject orders.",
    input_schema: obj({ order_number: { type: "string" } }, ["order_number"]),
  },
  TALK_TO_PERSON,
];

// ---------------------------------------------------------------------------

export async function runTool(ctx: ToolContext, name: string, input: Record<string, unknown>): Promise<unknown> {
  ctx.toolsUsed.push(name);
  const retailer = ctx.user.role === "retailer";
  switch (name) {
    case "talk_to_person":
      ctx.handoff = String(input.summary ?? "").slice(0, 400) || "Asked for a person";
      return { ok: true, note: "The team has been asked to call. Tell the person briefly." };
    case "search_products":
      return retailer ? searchProducts(ctx, input) : notAllowed();
    case "get_cart":
      return retailer ? getCart(ctx) : notAllowed();
    case "add_to_cart":
      return retailer ? addToCart(ctx, input) : notAllowed();
    case "set_cart_quantity":
      return retailer ? setCartQuantity(ctx, input) : notAllowed();
    case "clear_cart":
      return retailer ? clearCart(ctx, input) : notAllowed();
    case "checkout_summary":
      return retailer ? checkoutSummary(ctx) : notAllowed();
    case "get_my_orders":
      return retailer ? getMyOrders(ctx, input) : notAllowed();
    case "repeat_last_order":
      return retailer ? repeatLastOrder(ctx) : notAllowed();
    case "get_order_details":
      return getOrderDetails(ctx, input);
    case "list_my_orders":
      return retailer ? notAllowed() : listSellerOrders(ctx, input);
    case "offer_order_buttons":
      return retailer ? notAllowed() : offerOrderButtons(ctx, input);
    default:
      return { error: `unknown tool ${name}` };
  }
}

const notAllowed = () => ({ error: "not available for this account" });

// ---------------------------------------------------------------------------
// Retailer: products and cart

const STOP_WORDS = new Set(["show", "me", "find", "search", "for", "get", "want", "need", "buy", "order", "the", "a", "some", "please", "of", "kg", "g", "gm", "l", "ltr", "ml", "pcs", "pc", "pack", "packet"]);

export function searchWords(query: string): string[] {
  const words = String(query ?? "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const meaningful = words.filter((w) => w.length > 1 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));
  return [...new Set(meaningful)].slice(0, 5);
}

interface NearbySeller {
  user_id: string;
  business_name: string;
  distance: number;
}

async function nearbySellers(ctx: ToolContext, radiusKm: number): Promise<NearbySeller[]> {
  const args = { radius_km: radiusKm, user_lat: ctx.user.lat, user_lng: ctx.user.lng };
  const [w, m] = await Promise.all([
    ctx.admin.rpc("find_nearby_wholesalers", args),
    ctx.admin.rpc("find_nearby_manufacturers", args),
  ]);
  const rows = [...((w.data as unknown[]) ?? []), ...((m.data as unknown[]) ?? [])] as NearbySeller[];
  const byId = new Map<string, NearbySeller>();
  for (const r of rows) if (r?.user_id && !byId.has(r.user_id)) byId.set(r.user_id, r);
  return [...byId.values()];
}

async function searchProducts(ctx: ToolContext, input: Record<string, unknown>) {
  const words = searchWords(String(input.query ?? ""));
  if (words.length === 0) return { error: "Give a product name in English." };
  if (ctx.user.lat == null || ctx.user.lng == null) {
    return { status: "no_location", note: tr(ctx.lang, "noLocation") };
  }
  const max = Math.min(10, Math.max(1, Number(input.max_results ?? 6) || 6));
  const orFilter = words.flatMap((w) => [`name.ilike.*${w}*`, `brand.ilike.*${w}*`]).join(",");

  for (const radius of [20, 50]) {
    const sellers = await nearbySellers(ctx, radius);
    if (sellers.length === 0) continue;
    const sellerById = new Map(sellers.map((s) => [s.user_id, s]));
    const { data, error } = await ctx.admin
      .from("products")
      .select("id, name, brand, price, mrp, unit, min_quantity, seller_id, is_active, price_review_required")
      .in("seller_id", [...sellerById.keys()])
      .in("status", SELLABLE)
      .gt("stock_available", 0)
      .or(orFilter)
      .limit(80);
    if (error) return { error: "search failed" };
    const phrase = words.join(" ");
    const scored = (data ?? [])
      .filter((p) => p.is_active !== false && Number(p.price) > 0)
      .map((p) => {
        const hay = `${p.name ?? ""} ${p.brand ?? ""}`.toLowerCase();
        const score = words.filter((w) => hay.includes(w)).length + (hay.includes(phrase) ? 1 : 0);
        return { p, score, distance: sellerById.get(p.seller_id)?.distance ?? 999 };
      });
    if (scored.length === 0) continue;
    const best = Math.max(...scored.map((s) => s.score));
    const results = scored
      .filter((s) => s.score === best)
      .sort((a, b) => a.distance - b.distance || Number(a.p.price) - Number(b.p.price))
      .slice(0, max);
    const shown: ShownProduct[] = results.map((r, i) => ({
      n: i + 1,
      id: r.p.id,
      name: r.p.name,
      price: r.p.price_review_required ? null : Number(r.p.price),
      unit: r.p.unit ?? "",
      seller: sellerById.get(r.p.seller_id)?.business_name ?? "Seller",
      min: Math.max(1, Number(r.p.min_quantity ?? 1) || 1),
    }));
    ctx.state.lastProducts = shown;
    return {
      radius_km: radius,
      results: results.map((r, i) => ({
        n: i + 1,
        product_id: r.p.id,
        name: r.p.name,
        brand: r.p.brand ?? undefined,
        price: r.p.price_review_required ? null : Number(r.p.price),
        price_note: r.p.price_review_required ? PRICE_PENDING_NOTE : undefined,
        mrp: r.p.mrp != null ? Number(r.p.mrp) : undefined,
        unit: r.p.unit ?? "",
        min_quantity: shown[i].min,
        seller: shown[i].seller,
        distance_km: Math.round(r.distance * 10) / 10,
      })),
    };
  }
  return { results: [], note: "No seller within 50 km sells this. Suggest another name or brand, or talk_to_person." };
}

async function preview(ctx: ToolContext): Promise<Preview | { error: string }> {
  const { data, error } = await ctx.admin.rpc("whatsapp_checkout_preview", { p_user_id: ctx.user.id });
  if (error) {
    console.warn("[whatsapp-webhook] checkout preview failed", { code: error.code });
    return { error: "cart unavailable" };
  }
  return data as Preview;
}

async function getCart(ctx: ToolContext) {
  const p = await preview(ctx);
  if ("error" in p) return p;
  return {
    status: p.status,
    items: (p.lines ?? []).map((l) => ({
      product_id: l.product_id, name: l.name, unit: l.unit, quantity: l.quantity,
      price: l.price_pending ? null : l.price,
      line_total: l.price_pending ? null : l.line_total,
      price_note: l.price_pending ? PRICE_PENDING_NOTE : undefined,
      seller: l.seller_name, min_quantity: l.min_quantity, problem: l.problem ?? undefined,
    })),
    subtotal: p.subtotal, delivery_fee: p.delivery_fee, total: p.total,
    total_note: Number(p.pending_count ?? 0) > 0 ? "Totals exclude items whose price is set on delivery." : undefined,
  };
}

async function loadProduct(ctx: ToolContext, productId: string) {
  if (!UUID.test(productId)) return null;
  const { data } = await ctx.admin
    .from("products")
    .select("id, name, price, unit, min_quantity, seller_id, status, is_active, price_review_required")
    .eq("id", productId)
    .maybeSingle();
  if (!data || !SELLABLE.includes(String(data.status)) || data.is_active === false || !(Number(data.price) > 0)) return null;
  return data;
}

async function cartRow(ctx: ToolContext, productId: string) {
  const { data } = await ctx.admin
    .from("cart_items")
    .select("id, quantity")
    .eq("retailer_id", ctx.user.id)
    .eq("product_id", productId)
    .is("variant_id", null)
    .maybeSingle();
  return data as { id: string; quantity: number } | null;
}

async function addToCart(ctx: ToolContext, input: Record<string, unknown>) {
  const productId = String(input.product_id ?? "");
  const qty = Math.floor(Number(input.quantity));
  if (!(qty >= 1)) return { error: "quantity must be at least 1" };
  const product = await loadProduct(ctx, productId);
  if (!product) return { error: "product not available; search again" };
  const min = Math.max(1, Number(product.min_quantity ?? 1) || 1);
  const existing = await cartRow(ctx, product.id);
  const newQty = (existing?.quantity ?? 0) + qty;
  if (newQty < min) return { error: "below_minimum", min_quantity: min, note: `This seller sells at least ${min}.` };
  const price = Number(product.price);
  const result = existing
    ? await ctx.admin.from("cart_items").update({ quantity: newQty, price }).eq("id", existing.id).eq("retailer_id", ctx.user.id)
    : await ctx.admin.from("cart_items").insert({
      retailer_id: ctx.user.id, seller_id: product.seller_id, product_id: product.id, quantity: newQty, price,
    });
  if (result.error) return { error: "could not update the cart" };
  ctx.state.checkout = null;
  if (product.price_review_required) {
    return { ok: true, name: product.name, unit: product.unit ?? "", quantity_in_cart: newQty, price: null, price_note: PRICE_PENDING_NOTE };
  }
  return { ok: true, name: product.name, unit: product.unit ?? "", quantity_in_cart: newQty, price, line_total: price * newQty };
}

async function setCartQuantity(ctx: ToolContext, input: Record<string, unknown>) {
  const productId = String(input.product_id ?? "");
  const qty = Math.floor(Number(input.quantity));
  if (!UUID.test(productId) || !(qty >= 0)) return { error: "invalid product or quantity" };
  if (qty === 0) {
    const { error } = await ctx.admin.from("cart_items").delete().eq("retailer_id", ctx.user.id).eq("product_id", productId);
    if (error) return { error: "could not update the cart" };
    ctx.state.checkout = null;
    return { ok: true, removed: true };
  }
  const product = await loadProduct(ctx, productId);
  if (!product) return { error: "product not available; remove it or search again" };
  const min = Math.max(1, Number(product.min_quantity ?? 1) || 1);
  if (qty < min) return { error: "below_minimum", min_quantity: min };
  const existing = await cartRow(ctx, product.id);
  if (!existing) return addToCart(ctx, { product_id: productId, quantity: qty });
  const { error } = await ctx.admin
    .from("cart_items")
    .update({ quantity: qty, price: Number(product.price) })
    .eq("id", existing.id)
    .eq("retailer_id", ctx.user.id);
  if (error) return { error: "could not update the cart" };
  ctx.state.checkout = null;
  if (product.price_review_required) return { ok: true, name: product.name, quantity_in_cart: qty, price_note: PRICE_PENDING_NOTE };
  return { ok: true, name: product.name, quantity_in_cart: qty, line_total: Number(product.price) * qty };
}

async function clearCart(ctx: ToolContext, input: Record<string, unknown>) {
  if (input.confirmed !== true) return { error: "Ask the shop to confirm emptying the whole cart first." };
  const { error } = await ctx.admin.from("cart_items").delete().eq("retailer_id", ctx.user.id);
  if (error) return { error: "could not clear the cart" };
  ctx.state.checkout = null;
  return { ok: true };
}

async function checkoutSummary(ctx: ToolContext) {
  const p = await preview(ctx);
  if ("error" in p) return p;
  if (p.status !== "ok") {
    return { status: p.status, problems: p.problems, note: "Explain what must change. No summary was sent." };
  }
  ctx.extra.push(summaryMessage(ctx.lang, p));
  ctx.state.checkout = { hash: String(p.cart_hash), total: Number(p.total), at: new Date().toISOString() };
  return {
    status: "sent",
    total: p.total,
    note: "The summary with the Place order button is sent right after your reply. Do not repeat the items or totals; at most one short line.",
  };
}

// ---------------------------------------------------------------------------
// Orders

async function sellerNames(ctx: ToolContext, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const { data } = await ctx.admin.from("seller_details").select("user_id, business_name").in("user_id", unique);
  return new Map((data ?? []).map((r) => [r.user_id as string, (r.business_name as string) || "Seller"]));
}

async function shopNames(ctx: ToolContext, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const { data } = await ctx.admin.from("profiles").select("id, business_details").in("id", unique);
  return new Map((data ?? []).map((r) => {
    const bd = (r.business_details ?? {}) as { shopName?: string; ownerName?: string };
    return [r.id as string, bd.shopName || bd.ownerName || "Shop"];
  }));
}

const ORDER_COLUMNS = "id, order_number, status, total_amount, delivery_fee, payment_method, payment_status, created_at, seller_id, user_id, items, delivery_address";

function orderView(ctx: ToolContext, o: Record<string, unknown>, extra: Record<string, unknown>) {
  const items = Array.isArray(o.items) ? o.items : [];
  return {
    order_number: o.order_number,
    status: o.status,
    status_text: statusLabel(ctx.lang, String(o.status ?? "")),
    goods_total: Number(o.total_amount ?? 0),
    delivery_fee: Number(o.delivery_fee ?? 0),
    payment: o.payment_method,
    payment_status: o.payment_status,
    placed_at: o.created_at,
    items_count: items.length,
    ...extra,
  };
}

async function getMyOrders(ctx: ToolContext, input: Record<string, unknown>) {
  const limit = Math.min(5, Math.max(1, Number(input.limit ?? 3) || 3));
  const { data, error } = await ctx.admin
    .from("orders")
    .select(ORDER_COLUMNS)
    .eq("user_id", ctx.user.id)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return { error: "orders unavailable" };
  const names = await sellerNames(ctx, (data ?? []).map((o) => o.seller_id));
  return { orders: (data ?? []).map((o) => orderView(ctx, o, { seller: names.get(o.seller_id) ?? "Seller" })) };
}

function cleanOrderNumber(v: unknown): string {
  return String(v ?? "").trim().replace(/^#/, "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 40);
}

async function findOrder(ctx: ToolContext, orderNumber: string) {
  const n = cleanOrderNumber(orderNumber);
  if (!n) return null;
  const owner = ctx.user.role === "retailer" ? "user_id" : "seller_id";
  const { data } = await ctx.admin
    .from("orders")
    .select(ORDER_COLUMNS)
    .eq(owner, ctx.user.id)
    .ilike("order_number", n)
    .limit(1)
    .maybeSingle();
  return data;
}

async function getOrderDetails(ctx: ToolContext, input: Record<string, unknown>) {
  const o = await findOrder(ctx, String(input.order_number ?? ""));
  if (!o) return { error: "No such order on this account." };
  const items = (Array.isArray(o.items) ? o.items : []).map((i: Record<string, unknown>) => ({
    name: i.name, unit: i.unit, quantity: i.quantity,
    price: i.price_pending === true ? null : Number(i.price ?? i.unit_price ?? 0),
    price_note: i.price_pending === true ? "Price set on delivery." : undefined,
    out_of_stock: i.outOfStock === true ? true : undefined,
  }));
  if (ctx.user.role === "retailer") {
    const names = await sellerNames(ctx, [o.seller_id]);
    return { ...orderView(ctx, o, { seller: names.get(o.seller_id) ?? "Seller" }), items };
  }
  const shops = await shopNames(ctx, [o.user_id]);
  const address = typeof o.delivery_address === "string" ? o.delivery_address : undefined;
  return { ...orderView(ctx, o, { shop: shops.get(o.user_id) ?? "Shop", delivery_address: address }), items };
}

async function repeatLastOrder(ctx: ToolContext) {
  const { data: last } = await ctx.admin
    .from("orders")
    .select("id, order_number, items, created_at")
    .eq("user_id", ctx.user.id)
    .not("status", "in", "(cancelled,rejected)")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!last) return { error: "No earlier order to repeat." };
  const items = (Array.isArray(last.items) ? last.items : []) as Record<string, unknown>[];
  const added: unknown[] = [];
  const skipped: string[] = [];
  for (const item of items) {
    const name = String(item.name ?? "Item");
    if (item.outOfStock === true) {
      skipped.push(name);
      continue;
    }
    const product = await loadProduct(ctx, String(item.product_id ?? ""));
    if (!product) {
      skipped.push(name);
      continue;
    }
    const min = Math.max(1, Number(product.min_quantity ?? 1) || 1);
    const want = Math.max(min, Math.floor(Number(item.quantity ?? 1)) || 1);
    const existing = await cartRow(ctx, product.id);
    const qty = Math.max(existing?.quantity ?? 0, want);
    const price = Number(product.price);
    const r = existing
      ? await ctx.admin.from("cart_items").update({ quantity: qty, price }).eq("id", existing.id).eq("retailer_id", ctx.user.id)
      : await ctx.admin.from("cart_items").insert({
        retailer_id: ctx.user.id, seller_id: product.seller_id, product_id: product.id, quantity: qty, price,
      });
    if (r.error) skipped.push(name);
    else added.push({
      name: product.name, unit: product.unit ?? "", quantity: qty,
      price: product.price_review_required ? null : price,
      price_note: product.price_review_required ? PRICE_PENDING_NOTE : undefined,
    });
  }
  ctx.state.checkout = null;
  return { from_order: last.order_number, added, skipped, note: "Items are in the cart. Offer checkout_summary when they are ready." };
}

// ---------------------------------------------------------------------------
// Seller

/** Start of today in India, as an ISO timestamp. */
export function startOfTodayIST(now = new Date()): string {
  const ist = new Date(now.getTime() + 5.5 * 3600_000);
  const midnightIstAsUtc = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 5.5 * 3600_000;
  return new Date(midnightIstAsUtc).toISOString();
}

/** Sellers don't see online orders until they are paid (same rule as the app). */
function sellerCanSee(o: { payment_method?: unknown; payment_status?: unknown }): boolean {
  const m = String(o.payment_method ?? "").toLowerCase();
  return !m || SELLER_VISIBLE_METHODS.includes(m) || o.payment_status === "paid";
}

async function listSellerOrders(ctx: ToolContext, input: Record<string, unknown>) {
  const filter = String(input.filter ?? "new");
  let q = ctx.admin.from("orders").select(ORDER_COLUMNS).eq("seller_id", ctx.user.id);
  if (filter === "new") q = q.in("status", ACTIONABLE);
  else if (filter === "active") q = q.in("status", ["confirmed", "accepted", "processing", "picked_up", "in_transit", "out_for_delivery", "shipped"]);
  else if (filter === "today") q = q.gte("created_at", startOfTodayIST());
  const { data, error } = await q.order("created_at", { ascending: false }).limit(filter === "recent" ? 10 : 20);
  if (error) return { error: "orders unavailable" };
  const visible = (data ?? []).filter(sellerCanSee);
  const shops = await shopNames(ctx, visible.map((o) => o.user_id));
  return {
    filter,
    count: visible.length,
    orders: visible.slice(0, 10).map((o) => orderView(ctx, o, { shop: shops.get(o.user_id) ?? "Shop" })),
  };
}

async function offerOrderButtons(ctx: ToolContext, input: Record<string, unknown>) {
  const o = await findOrder(ctx, String(input.order_number ?? ""));
  if (!o || !sellerCanSee(o)) return { error: "No such order for this seller." };
  if (!ACTIONABLE.includes(String(o.status))) {
    return { status: o.status, note: "This order is no longer waiting for accept/reject." };
  }
  const shops = await shopNames(ctx, [o.user_id]);
  ctx.extra.push(sellerOrderCard(ctx.lang, o, shops.get(o.user_id) ?? "Shop"));
  return { status: "sent", note: "The order card with Accept and Reject buttons is sent after your reply. Keep your reply to one short line." };
}

export function sellerOrderCard(lang: Lang, o: Record<string, unknown>, shop: string): OutMessage {
  return {
    text: tr(lang, "sellerNewOrder", {
      n: String(o.order_number ?? ""),
      shop,
      items: itemsSummary(o.items),
      total: rupees(Number(o.total_amount ?? 0)),
    }),
    buttons: [
      { id: BTN.accept(String(o.id)), title: tr(lang, "btnAccept") },
      { id: BTN.reject(String(o.id)), title: tr(lang, "btnReject") },
    ],
  };
}

/**
 * Messages built by code rather than by the AI, because they carry money:
 * the order summary with its Place order button, and the "order placed" and
 * new-order texts. Names are inserted exactly as stored.
 */

import type { ReplyButton } from "../_shared/whatsappProvider.ts";
import { type Lang, rupees, tr } from "./i18n.ts";

export interface OutMessage {
  text: string;
  buttons?: ReplyButton[];
  footer?: string;
}

export interface PreviewLine {
  cart_item_id: string;
  product_id: string;
  name: string;
  unit: string;
  quantity: number;
  price: number;
  line_total: number;
  /** Placeholder price: shown as "price on delivery", counted as 0. */
  price_pending?: boolean;
  min_quantity: number;
  seller_id: string;
  seller_name: string;
  problem: string | null;
}

export interface Preview {
  status: "ok" | "empty" | "needs_changes" | "no_location" | "fee_unavailable" | "too_far";
  lines?: PreviewLine[];
  problems?: { cart_item_id: string; name: string; problem: string; min_quantity: number; quantity: number }[];
  subtotal?: number;
  delivery_fee?: number;
  total?: number;
  cart_hash?: string;
  seller_count?: number;
  pending_count?: number;
  reason?: string;
}

/** Button ids. Kept short; the hash ties a tap to the exact summary shown. */
export const BTN = {
  place: (hash: string) => `co:place:${hash}`,
  change: "co:change",
  accept: (orderId: string) => `so:acc:${orderId}`,
  reject: (orderId: string) => `so:rej:${orderId}`,
  rejectYes: (orderId: string) => `so:rejy:${orderId}`,
  keep: (orderId: string) => `so:keep:${orderId}`,
};

export type ButtonAction =
  | { kind: "place"; hash: string }
  | { kind: "change" }
  | { kind: "accept" | "reject" | "rejectYes" | "keep"; orderId: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseButtonId(id: string | null | undefined): ButtonAction | null {
  if (!id) return null;
  const [scope, verb, arg] = id.split(":");
  if (scope === "co" && verb === "place" && /^[0-9a-f]{32}$/.test(arg ?? "")) return { kind: "place", hash: arg };
  if (scope === "co" && verb === "change") return { kind: "change" };
  if (scope === "so" && UUID.test(arg ?? "")) {
    const kind = ({ acc: "accept", rej: "reject", rejy: "rejectYes", keep: "keep" } as const)[verb as "acc"];
    if (kind) return { kind, orderId: arg };
  }
  return null;
}

const MAX_SUMMARY_LINES = 18;

/** "Salt 1 kg × 12 = ₹180", or "= price on delivery" for an unconfirmed price. */
function lineText(lang: Lang, l: PreviewLine): string {
  const unit = l.unit ? ` (${l.unit})` : "";
  const amount = l.price_pending ? tr(lang, "priceOnDelivery") : `₹${rupees(l.line_total)}`;
  return `• ${l.name}${unit} × ${l.quantity} = ${amount}`;
}

/** The order summary with Place order / Change buttons. Preview must be status ok. */
export function summaryMessage(lang: Lang, p: Preview): OutMessage {
  const lines = p.lines ?? [];
  const bySeller = new Map<string, PreviewLine[]>();
  for (const l of lines) {
    const list = bySeller.get(l.seller_name) ?? [];
    list.push(l);
    bySeller.set(l.seller_name, list);
  }
  const totals = [
    "",
    `${tr(lang, "itemsLabel")}: ₹${rupees(p.subtotal)}`,
    `${tr(lang, "deliveryLabel")}: ₹${rupees(p.delivery_fee)}`,
    `*${tr(lang, "totalLabel")}: ₹${rupees(p.total)}*`,
    tr(lang, "codLine"),
    ...(Number(p.pending_count ?? 0) > 0 ? [tr(lang, "pendingNote")] : []),
  ].join("\n");
  // The totals must always fit, so item lines get what is left of WhatsApp's
  // 1024-character body (with room for the "+N more items" line).
  const budget = 1024 - totals.length - 60;
  const out: string[] = [`🧾 *${tr(lang, "summaryTitle")}*`];
  let used = out[0].length;
  let shown = 0;
  const fits = (s: string) => used + s.length + 1 <= budget;
  outer: for (const [seller, items] of bySeller) {
    const header = `\n*${seller}*`;
    if (shown >= MAX_SUMMARY_LINES || !fits(header + "\n" + lineText(lang, items[0]))) break;
    out.push("", `*${seller}*`);
    used += header.length + 1;
    for (const l of items) {
      const row = lineText(lang, l);
      if (shown >= MAX_SUMMARY_LINES || !fits(row)) break outer;
      out.push(row);
      used += row.length + 1;
      shown++;
    }
  }
  if (lines.length > shown) out.push(tr(lang, "moreItems", { n: lines.length - shown }));
  return {
    text: out.join("\n") + "\n" + totals,
    footer: tr(lang, "summaryFooter"),
    buttons: [
      { id: BTN.place(String(p.cart_hash)), title: tr(lang, "btnPlaceOrder") },
      { id: BTN.change, title: tr(lang, "btnChange") },
    ],
  };
}

/** Text for a preview that can't be ordered yet (needs_changes etc.). */
export function problemMessage(lang: Lang, p: Preview): string {
  switch (p.status) {
    case "empty":
      return tr(lang, "cartEmpty");
    case "no_location":
      return tr(lang, "noLocation");
    case "too_far":
      return tr(lang, "tooFar");
    case "fee_unavailable":
      return tr(lang, "feeUnavailable");
    case "needs_changes": {
      const problems = p.problems ?? [];
      const rows = problems.map((x) =>
        "• " + (x.problem === "below_minimum"
          ? tr(lang, "problemMinimum", { name: x.name, min: x.min_quantity })
          : tr(lang, "problemUnavailable", { name: x.name }))
      );
      return [tr(lang, "needsChanges"), ...rows, "", tr(lang, "fixHint", { name: problems[0]?.name ?? "" })].join("\n");
    }
    default:
      return tr(lang, "orderFailed");
  }
}

interface PlacedOrder {
  order_number: string;
  seller_name: string;
  total_amount: number;
  delivery_fee: number;
  price_pending?: boolean;
}

export function placedMessage(lang: Lang, placed: { orders: PlacedOrder[]; total: number; pending_count?: number }): string {
  const orders = placed.orders
    .map((o) =>
      `• ${o.order_number}, ${o.seller_name}: ₹${rupees(Number(o.total_amount) + Number(o.delivery_fee || 0))}` +
      (o.price_pending ? ` + ${tr(lang, "priceOnDelivery")}` : "")
    )
    .join("\n");
  const text = tr(lang, "placed", { orders, total: rupees(placed.total) });
  return Number(placed.pending_count ?? 0) > 0 ? `${text}\n\n${tr(lang, "pendingNote")}` : text;
}

/** Compact item list for seller messages; WhatsApp bodies are short. */
export function itemsSummary(items: unknown, max = 8): string {
  if (!Array.isArray(items) || items.length === 0) return "";
  const rows = items.slice(0, max).map((raw) => {
    const i = raw as { name?: unknown; quantity?: unknown; unit?: unknown; price_pending?: unknown };
    const unit = typeof i.unit === "string" && i.unit ? ` (${i.unit})` : "";
    // Seller messages are English (approved template); the seller sets this price.
    const pending = i.price_pending === true ? " (price on delivery)" : "";
    return `• ${typeof i.name === "string" ? i.name : "Item"}${unit} × ${Number(i.quantity ?? 1)}${pending}`;
  });
  if (items.length > max) rows.push(`+${items.length - max}`);
  return rows.join("\n");
}

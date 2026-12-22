/**
 * Reorder reminders on WhatsApp (messages we start, so an approved template:
 * REORDER_REMINDER -> MSG91 reorder_reminder1, variables productList,
 * lastOrderDate, message, link).
 *
 * Who gets one: retailers whose last order (not cancelled or rejected) was
 * between WA_REMINDER_MIN_DAYS (default 7) and WA_REMINDER_MAX_DAYS (default 30)
 * days ago, who have not switched WhatsApp off, and who were not reminded in the
 * last 14 days. At most `limit` (default 20, max 100) per run.
 *
 * Replying "repeat" to the reminder reaches Dai, which can put the same items
 * back in the cart (repeat_last_order).
 *
 * Called by pg_cron (supabase/hotfix/20261130_whatsapp_dai/02_schedule_reminders.sql)
 * with header x-cron-secret = WA_REMINDERS_SECRET. Sends only when
 * WA_REMINDERS_ENABLED=true; otherwise, and with {"dry_run": true}, it returns
 * who WOULD get one (counts only).
 */

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { timingSafeEqual } from "node:crypto";
import { getWhatsAppProvider, toMobile10 } from "../_shared/whatsappProvider.ts";
import { SECRET_KEY } from "../_shared/keys.ts";

const TEMPLATE_KEY = "REORDER_REMINDER";
const PLAY_STORE_LINK = "https://play.google.com/store/apps/details?id=com.sixn8.dukaaon";
const DAY = 86_400_000;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function secretOk(req: Request): boolean {
  const expected = Deno.env.get("WA_REMINDERS_SECRET") ?? "";
  const got = req.headers.get("x-cron-secret") ?? "";
  if (!expected || !got) return false;
  const a = new TextEncoder().encode(expected);
  const b = new TextEncoder().encode(got);
  return a.length === b.length && timingSafeEqual(a, b);
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Only POST" }, 405);
  if (!secretOk(req)) return json({ error: "Unauthorized" }, 401);

  let body: { dry_run?: boolean; limit?: number } = {};
  try {
    body = await req.json();
  } catch { /* empty body is fine */ }
  const enabled = Deno.env.get("WA_REMINDERS_ENABLED") === "true";
  const dryRun = !enabled || body.dry_run === true;
  const limit = Math.min(100, Math.max(1, Number(body.limit ?? 20) || 20));
  const minDays = Number(Deno.env.get("WA_REMINDER_MIN_DAYS") ?? 7);
  const maxDays = Number(Deno.env.get("WA_REMINDER_MAX_DAYS") ?? 30);

  const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", SECRET_KEY);
  const provider = getWhatsAppProvider();

  const { data: template } = await admin.from("whatsapp_template_config").select("*").eq("template_key", TEMPLATE_KEY).limit(1).maybeSingle();
  if (!template || template.is_enabled === false || !provider.templateFor(template).ok) {
    return json({ error: "REORDER_REMINDER template is not usable" }, 503);
  }

  const since = new Date(Date.now() - (maxDays + 15) * DAY).toISOString();
  const { data: orders, error } = await admin
    .from("orders")
    .select("user_id, created_at, items, status")
    .gte("created_at", since)
    .not("status", "in", "(cancelled,rejected)")
    .order("created_at", { ascending: false })
    .limit(2000);
  if (error) return json({ error: "orders unavailable" }, 500);

  // Latest order per buyer.
  const latest = new Map<string, { created_at: string; items: unknown }>();
  for (const o of orders ?? []) if (o.user_id && !latest.has(o.user_id)) latest.set(o.user_id, o);
  const now = Date.now();
  const due = [...latest.entries()].filter(([, o]) => {
    const age = (now - Date.parse(o.created_at)) / DAY;
    return age >= minDays && age <= maxDays;
  });
  if (due.length === 0) return json({ dry_run: dryRun, eligible: 0, sent: 0 });

  const ids = due.map(([id]) => id);
  const [{ data: profiles }, { data: prefs }, { data: recent }] = await Promise.all([
    admin.from("profiles").select("id, role, phone_number").in("id", ids),
    admin.from("user_notification_settings").select("user_id, whatsapp_enabled").in("user_id", ids),
    admin.from("whatsapp_template_sends").select("user_id").eq("template_key", TEMPLATE_KEY)
      .gte("created_at", new Date(now - 14 * DAY).toISOString()).in("user_id", ids),
  ]);
  const optedOut = new Set((prefs ?? []).filter((p) => p.whatsapp_enabled === false).map((p) => p.user_id));
  const reminded = new Set((recent ?? []).map((r) => r.user_id));
  const profileById = new Map((profiles ?? []).map((p) => [p.id as string, p]));

  const targets = due
    .filter(([id]) => {
      const p = profileById.get(id);
      return p && String(p.role).toLowerCase() === "retailer" && toMobile10(p.phone_number) && !optedOut.has(id) && !reminded.has(id);
    })
    .slice(0, limit);

  if (dryRun) return json({ dry_run: true, eligible: targets.length });

  let sent = 0;
  let failed = 0;
  for (const [userId, order] of targets) {
    const phone = toMobile10(profileById.get(userId)?.phone_number) as string;
    const names = (Array.isArray(order.items) ? order.items : [])
      .map((i: { name?: unknown }) => (typeof i?.name === "string" ? i.name : ""))
      .filter(Boolean);
    const productList = names.slice(0, 3).join(", ") + (names.length > 3 ? ` +${names.length - 3} more` : "") || "your usual items";
    const lastOrderDate = new Date(order.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
    const values = [productList, lastOrderDate, "Reply REPEAT here to put the same items in your cart.", PLAY_STORE_LINK];
    const result = await provider.sendTemplate(phone, template, values);
    if (result.ok) sent++;
    else failed++;
    await admin.from("whatsapp_template_sends").insert({
      template_key: TEMPLATE_KEY, phone_number: phone, user_id: userId,
      variables_used: { "1": values[0], "2": values[1], "3": values[2], "4": values[3] },
      status: result.ok ? "sent" : "failed",
      error_message: result.ok ? null : `[${provider.name}] ${result.error ?? ""}`.slice(0, 500),
      authkey_response: result.ok ? { provider: provider.name, id: result.providerMessageId ?? null } : null,
    }).then(undefined, () => {});
  }
  console.log("[whatsapp-reminders] run", { eligible: targets.length, sent, failed });
  return json({ dry_run: false, eligible: targets.length, sent, failed });
});

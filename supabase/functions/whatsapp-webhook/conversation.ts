/**
 * Per-phone conversation state, kept in whatsapp_conversations.context (jsonb).
 * No schema change: the table already has one row per phone number.
 *
 *   history        last turns (text only) within WhatsApp's 24-hour window
 *   lastProducts   products Dai showed last, so "add number 2" resolves
 *   checkout       the summary the shop was shown (hash + total)
 *   lastInboundAt  when this number last wrote to us (opens the 24 h window)
 *   ...At          throttles for one-off notices
 */

import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";

export interface Turn {
  r: "u" | "a";
  t: string;
  at: string;
}

export interface ShownProduct {
  n: number;
  id: string;
  name: string;
  /** null = price not confirmed yet (paid on delivery). */
  price: number | null;
  unit: string;
  seller: string;
  min: number;
}

export interface ConversationState {
  history: Turn[];
  lastProducts: ShownProduct[];
  checkout?: { hash: string; total: number; at: string } | null;
  lastInboundAt?: string;
  unknownReplyAt?: string;
  rateNoticeAt?: string;
  handoffAt?: string;
  /** Reply buttons we sent, so a tap that arrives as plain text can be matched. */
  sentButtons?: SentButton[];
}

export interface SentButton {
  id: string;
  title: string;
  at: string;
}

const MAX_SENT_BUTTONS = 12;

const normTitle = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function rememberButtons(state: ConversationState, buttons: { id: string; title: string }[], now = new Date()): void {
  const at = now.toISOString();
  const kept = (state.sentButtons ?? []).filter((b) => now.getTime() - Date.parse(b.at) < WINDOW_MS);
  state.sentButtons = [...kept, ...buttons.map((b) => ({ id: b.id, title: b.title, at }))].slice(-MAX_SENT_BUTTONS);
}

/**
 * The button id for a text that is exactly one of our recent button titles.
 * Place order: the latest summary wins (older summaries are stale anyway and
 * would be refused by the cart hash). Order buttons: only when one order has a
 * button with that title, so a tap can never act on the wrong order.
 */
export function matchButtonTitle(state: ConversationState, text: string, now = Date.now()): string | null {
  const t = normTitle(text);
  if (!t) return null;
  const hits = (state.sentButtons ?? []).filter((b) => now - Date.parse(b.at) < WINDOW_MS && normTitle(b.title) === t);
  if (hits.length === 0) return null;
  const latest = hits[hits.length - 1];
  if (latest.id.startsWith("co:")) return latest.id;
  return new Set(hits.map((b) => b.id)).size === 1 ? latest.id : null;
}

export const WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_TURNS = 14;
const MAX_TURN_CHARS = 1500;
const LOCK_STALE_MS = 120_000;

export function emptyState(): ConversationState {
  return { history: [], lastProducts: [] };
}

export function normaliseState(raw: unknown): ConversationState {
  const s = (raw && typeof raw === "object" ? raw : {}) as Partial<ConversationState>;
  return {
    ...s,
    history: Array.isArray(s.history) ? s.history.filter((t) => t && (t.r === "u" || t.r === "a") && typeof t.t === "string") : [],
    lastProducts: Array.isArray(s.lastProducts) ? s.lastProducts.slice(0, 10) : [],
  };
}

/** Keep the last turns inside the 24-hour window, starting with a user turn. */
export function trimHistory(history: Turn[], now = Date.now()): Turn[] {
  let kept = history
    .filter((t) => now - Date.parse(t.at) < WINDOW_MS)
    .map((t) => ({ ...t, t: t.t.length > MAX_TURN_CHARS ? t.t.slice(0, MAX_TURN_CHARS) + "…" : t.t }))
    .slice(-MAX_TURNS);
  while (kept.length > 0 && kept[0].r !== "u") kept = kept.slice(1);
  return kept;
}

export function withinWindow(state: Pick<ConversationState, "lastInboundAt">, now = Date.now()): boolean {
  return !!state.lastInboundAt && now - Date.parse(state.lastInboundAt) < WINDOW_MS - 5 * 60 * 1000;
}

export async function loadState(admin: SupabaseClient, phone: string): Promise<ConversationState> {
  const { data } = await admin.from("whatsapp_conversations").select("context").eq("phone_number", phone).maybeSingle();
  return normaliseState(data?.context);
}

export async function saveState(
  admin: SupabaseClient,
  phone: string,
  state: ConversationState,
  extra: Record<string, unknown> = {}
): Promise<void> {
  const context = { ...state, history: trimHistory(state.history) };
  const { error } = await admin
    .from("whatsapp_conversations")
    .update({ context, updated_at: new Date().toISOString(), ...extra })
    .eq("phone_number", phone);
  if (error) console.warn("[whatsapp-webhook] conversation save failed", { code: error.code });
}

/** Make sure the row exists, and record who this number belongs to. */
export async function ensureConversation(
  admin: SupabaseClient,
  phone: string,
  userId: string | null,
  role: string | null
): Promise<void> {
  await admin
    .from("whatsapp_conversations")
    .upsert({ phone_number: phone, user_id: userId, user_role: role }, { onConflict: "phone_number", ignoreDuplicates: true });
  if (userId) {
    await admin.from("whatsapp_conversations").update({ user_id: userId, user_role: role }).eq("phone_number", phone);
  }
}

/**
 * One message at a time per phone number, so two quick messages don't edit the
 * same cart at once or answer out of order. Uses pending_action as the lock;
 * a lock older than LOCK_STALE_MS is taken over (a crashed run).
 */
export async function acquireLock(admin: SupabaseClient, phone: string, token: string, maxWaitMs = 60_000): Promise<boolean> {
  const started = Date.now();
  for (;;) {
    // Read, then compare-and-set with simple filters only. An .or() filter on
    // an UPDATE with .select() makes PostgREST re-apply it to the returned
    // columns, which fails ("column pending_action does not exist").
    const { data: row, error: readError } = await admin
      .from("whatsapp_conversations")
      .select("pending_action, updated_at")
      .eq("phone_number", phone)
      .maybeSingle();
    if (readError) console.warn("[whatsapp-webhook] lock read failed", { code: readError.code });
    if (row) {
      const current = (row.pending_action as string | null) ?? null;
      const busy = !!current && current.startsWith("busy:");
      const staleBefore = new Date(Date.now() - LOCK_STALE_MS).toISOString();
      const stale = busy && Date.parse(String(row.updated_at)) < Date.parse(staleBefore);
      if (!busy || stale) {
        let q = admin
          .from("whatsapp_conversations")
          .update({ pending_action: `busy:${token}`, updated_at: new Date().toISOString() })
          .eq("phone_number", phone);
        q = current === null ? q.is("pending_action", null) : q.eq("pending_action", current);
        if (stale) q = q.lt("updated_at", staleBefore);
        const { data, error } = await q.select("id");
        if (error) console.warn("[whatsapp-webhook] lock write failed", { code: error.code });
        if (data && data.length > 0) return true;
      }
    }
    if (Date.now() - started > maxWaitMs) return false;
    await new Promise((r) => setTimeout(r, 1500));
  }
}

export async function releaseLock(admin: SupabaseClient, phone: string, token: string): Promise<void> {
  await admin
    .from("whatsapp_conversations")
    .update({ pending_action: null })
    .eq("phone_number", phone)
    .eq("pending_action", `busy:${token}`);
}

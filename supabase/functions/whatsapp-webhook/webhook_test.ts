// Unit tests for the WhatsApp webhook's pure parts.
// Run: copy supabase/functions to a temp dir with {"nodeModulesDir":"auto"} deno.json,
// then `npx -y deno@2 test whatsapp-webhook/webhook_test.ts`.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { clampInteractive } from "../_shared/whatsappProvider.ts";
import { matchButtonTitle, rememberButtons, trimHistory, withinWindow } from "./conversation.ts";
import { allTexts, asLang, detectLanguage, LANGS, rupees, statusLabel, tr } from "./i18n.ts";
import { findOurButtonId, parseInbound, payloadShape } from "./inbound.ts";
import { BTN, itemsSummary, parseButtonId, placedMessage, type Preview, problemMessage, summaryMessage } from "./summary.ts";
import { searchWords, startOfTodayIST } from "./tools.ts";
import { toWhatsAppText } from "./dai.ts";
import { voiceLanguageOptions } from "./media.ts";

const ORDER_ID = "0b6f1c1e-2a1b-4c3d-9e8f-123456789abc";
const HASH = "0123456789abcdef0123456789abcdef";

Deno.test("inbound: MSG91 text message", () => {
  const e = parseInbound({ direction: "0", customerNumber: "919876543210", text: "10 kg atta", uuid: "u1" });
  assert("message" in e);
  assertEquals(e.message.kind, "text");
  assertEquals(e.message.phone, "9876543210");
  assertEquals(e.message.text, "10 kg atta");
  assertEquals(e.message.messageId, "u1");
});

Deno.test("inbound: delivery reports are ignored", () => {
  assertEquals(parseInbound({ direction: "1", customerNumber: "919876543210", text: "x" }), { ignore: "outbound report" });
});

Deno.test("inbound: interactive button reply inside content JSON", () => {
  const content = JSON.stringify({ type: "interactive", interactive: { type: "button_reply", button_reply: { id: BTN.place(HASH), title: "Place order" } } });
  const e = parseInbound({ direction: "0", customerNumber: "919876543210", content, uuid: "u2" });
  assert("message" in e);
  assertEquals(e.message.kind, "button");
  assertEquals(e.message.buttonId, `co:place:${HASH}`);
  assertEquals(e.message.text, "Place order");
});

Deno.test("inbound: template quick reply (legacy button field)", () => {
  const e = parseInbound({ direction: "0", customerNumber: "919876543210", button: JSON.stringify({ text: "Accept", payload: `so:acc:${ORDER_ID}` }) });
  assert("message" in e);
  assertEquals(e.message.kind, "button");
  assertEquals(e.message.buttonId, `so:acc:${ORDER_ID}`);
});

Deno.test("inbound: image with url and caption", () => {
  const e = parseInbound({
    direction: "0", customerNumber: "919876543210", contentType: "image",
    content: JSON.stringify({ image: { url: "https://media.example.com/a.jpg", mime_type: "image/jpeg", caption: "my list" } }),
  });
  assert("message" in e);
  assertEquals(e.message.kind, "image");
  assertEquals(e.message.media?.url, "https://media.example.com/a.jpg");
  assertEquals(e.message.text, "my list");
});

Deno.test("inbound: voice note without url still classifies", () => {
  const e = parseInbound({ direction: "0", customerNumber: "919876543210", contentType: "audio", content: JSON.stringify({ audio: { id: "m1", mime_type: "audio/ogg; codecs=opus" } }) });
  assert("message" in e);
  assertEquals(e.message.kind, "audio");
  assertEquals(e.message.media?.url, null);
  assertEquals(e.message.media?.id, "m1");
});

Deno.test("inbound: legacy AuthKey body", () => {
  const e = parseInbound({ mobile: "9876543210", message: "status", msgid: "a1" });
  assert("message" in e);
  assertEquals(e.message.kind, "text");
  assertEquals(e.message.text, "status");
});

Deno.test("inbound: http media urls are not followed", () => {
  const e = parseInbound({ direction: "0", customerNumber: "919876543210", contentType: "image", url: "http://insecure/a.jpg" });
  assert("message" in e);
  assertEquals(e.message.media?.url, null);
});

Deno.test("buttons: ids round-trip and junk is refused", () => {
  assertEquals(parseButtonId(BTN.place(HASH)), { kind: "place", hash: HASH });
  assertEquals(parseButtonId(BTN.change), { kind: "change" });
  assertEquals(parseButtonId(BTN.accept(ORDER_ID)), { kind: "accept", orderId: ORDER_ID });
  assertEquals(parseButtonId(BTN.reject(ORDER_ID)), { kind: "reject", orderId: ORDER_ID });
  assertEquals(parseButtonId(BTN.rejectYes(ORDER_ID)), { kind: "rejectYes", orderId: ORDER_ID });
  assertEquals(parseButtonId(BTN.keep(ORDER_ID)), { kind: "keep", orderId: ORDER_ID });
  assertEquals(parseButtonId("co:place:not-a-hash"), null);
  assertEquals(parseButtonId("so:acc:1; drop table"), null);
  assertEquals(parseButtonId("so:delete:" + ORDER_ID), null);
  assertEquals(parseButtonId(null), null);
});

Deno.test("i18n: every text exists in all 8 languages with the same placeholders", () => {
  for (const [key, table] of Object.entries(allTexts())) {
    const want = [...table.en.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
    for (const lang of LANGS) {
      assert(table[lang]?.trim(), `${key}.${lang} missing`);
      const got = [...table[lang].matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
      assertEquals(got, want, `${key}.${lang} placeholders`);
    }
  }
});

Deno.test("i18n: button titles fit WhatsApp's 20 characters", () => {
  for (const [key, table] of Object.entries(allTexts())) {
    if (!key.startsWith("btn")) continue;
    for (const lang of LANGS) assert([...table[lang]].length <= 20, `${key}.${lang} is ${[...table[lang]].length} chars`);
  }
});

Deno.test("i18n: Malayalam uses the agreed brand spelling", () => {
  for (const table of Object.values(allTexts())) {
    if (/Dukaaon/.test(table.en)) assert(table.ml.includes("ദുക്കാഓ"), table.ml);
    assert(!/ഡുകാ|ദുകാ/.test(table.ml), table.ml);
  }
});

Deno.test("i18n: helpers", () => {
  assertEquals(asLang("ml"), "ml");
  assertEquals(asLang("xx"), "en");
  assertEquals(asLang(null), "en");
  assertEquals(detectLanguage("ഉപ്പ് 12 കിലോ"), "ml");
  assertEquals(detectLanguage("चीनी"), "hi");
  assertEquals(detectLanguage("salt"), "en");
  assertEquals(rupees(1234.5), "1,234.5");
  assertEquals(rupees(180), "180");
  assertEquals(statusLabel("en", "placed"), "waiting for the seller");
  assertEquals(tr("en", "sellerAccepted", { n: "ORD1" }), "✅ Order ORD1 accepted. The shop has been told.");
});

const preview: Preview = {
  status: "ok",
  lines: [
    { cart_item_id: "c1", product_id: "p1", name: "Tata Salt", unit: "1 kg", quantity: 12, price: 15, line_total: 180, min_quantity: 1, seller_id: "s1", seller_name: "N Agencies", problem: null },
    { cart_item_id: "c2", product_id: "p2", name: "Aashirvaad Atta", unit: "10 kg", quantity: 2, price: 450, line_total: 900, min_quantity: 1, seller_id: "s2", seller_name: "Kerala Traders", problem: null },
  ],
  subtotal: 1080, delivery_fee: 45, total: 1125, cart_hash: HASH, seller_count: 2,
};

Deno.test("summary: names verbatim, totals, Place order button carries the hash", () => {
  const m = summaryMessage("ml", preview);
  assert(m.text.includes("Tata Salt"));
  assert(m.text.includes("*N Agencies*"));
  assert(m.text.includes("₹1,125"));
  assert(m.text.includes("ആകെ"));
  assertEquals(m.buttons?.[0].id, `co:place:${HASH}`);
  assertEquals(m.buttons?.[1].id, "co:change");
  const c = clampInteractive(m.text, m.buttons ?? [], m.footer);
  assert(c.body.length <= 1024 && c.buttons.every((b) => b.title.length <= 20));
});

Deno.test("summary: long carts are cut to fit one message", () => {
  const many = { ...preview, lines: Array.from({ length: 40 }, (_, i) => ({ ...preview.lines![0], cart_item_id: `c${i}`, name: `Item number ${i} with a long product name` })) };
  const m = summaryMessage("en", many);
  assert(/\+\d+ more items/.test(m.text));
  assert(m.text.includes("*Total: ₹1,125*"), "total must survive");
  assert(m.text.length <= 1024, `body is ${m.text.length}`);
  for (const lang of LANGS) assert(summaryMessage(lang, many).text.length <= 1024, lang);
});

Deno.test("summary: problems and placed messages", () => {
  const p = problemMessage("en", { status: "needs_changes", problems: [{ cart_item_id: "c1", name: "Tata Salt", problem: "below_minimum", min_quantity: 5, quantity: 2 }] });
  assert(p.includes("Tata Salt: order at least 5"));
  const placed = placedMessage("en", { orders: [{ order_number: "ORD1", seller_name: "N Agencies", total_amount: 180, delivery_fee: 45 }], total: 225 });
  assert(placed.includes("ORD1, N Agencies: ₹225"));
  assert(placed.includes("*Total ₹225*"));
  assertEquals(itemsSummary([{ name: "Tata Salt", unit: "1 kg", quantity: 12 }]), "• Tata Salt (1 kg) × 12");
});

Deno.test("history: 24-hour window, starts with the shop's turn, capped", () => {
  const now = Date.parse("2026-11-30T12:00:00Z");
  const old = new Date(now - 25 * 3600_000).toISOString();
  const recent = new Date(now - 3600_000).toISOString();
  const h = trimHistory([
    { r: "u", t: "old", at: old },
    { r: "a", t: "reply", at: recent },
    { r: "u", t: "hi", at: recent },
    { r: "a", t: "hello", at: recent },
  ], now);
  assertEquals(h.map((t) => t.t), ["hi", "hello"]);
  assert(withinWindow({ lastInboundAt: recent }, now));
  assert(!withinWindow({ lastInboundAt: old }, now));
  assert(!withinWindow({}, now));
});

Deno.test("search words: English words only, no PostgREST syntax", () => {
  assertEquals(searchWords("Show me Parle-G biscuits 10 kg"), ["parle", "biscuits"]);
  assertEquals(searchWords("salt),name.eq.x"), ["salt", "name", "eq"]);
  assert(searchWords("a,b.c(d)").every((w) => /^[\p{L}\p{N}]+$/u.test(w)));
});

Deno.test("today in India", () => {
  assertEquals(startOfTodayIST(new Date("2026-11-30T20:00:00Z")), "2026-11-30T18:30:00.000Z");
  assertEquals(startOfTodayIST(new Date("2026-11-30T10:00:00Z")), "2026-11-29T18:30:00.000Z");
});

Deno.test("formatting: Markdown becomes WhatsApp style", () => {
  assertEquals(toWhatsAppText("You are **N Agencies**"), "You are *N Agencies*");
  assertEquals(toWhatsAppText("## Your cart\n\n\n\n• Salt"), "*Your cart*\n\n• Salt");
  assertEquals(toWhatsAppText("*already* fine"), "*already* fine");
});

Deno.test("unconfirmed prices: summary, placed message and seller items", () => {
  const p: Preview = {
    ...preview,
    lines: [
      { ...preview.lines![0], line_total: 180 },
      { ...preview.lines![1], price: 1, line_total: 0, price_pending: true },
    ],
    subtotal: 180, delivery_fee: 45, total: 225, pending_count: 1,
  };
  const m = summaryMessage("en", p);
  assert(m.text.includes("Aashirvaad Atta (10 kg) × 2 = price on delivery"), m.text);
  assert(!m.text.includes("₹0") && !m.text.includes("₹1 "), m.text);
  assert(m.text.includes("Pay the price on delivery, in cash."));
  const ml = summaryMessage("ml", p);
  assert(ml.text.includes("വില ഡെലിവറി സമയത്ത്"));
  const placed = placedMessage("en", { orders: [{ order_number: "ORD2", seller_name: "Ranni Traders", total_amount: 0, delivery_fee: 45, price_pending: true }], total: 45, pending_count: 1 });
  assert(placed.includes("ORD2, Ranni Traders: ₹45 + price on delivery"), placed);
  assert(placed.includes("price is not confirmed yet"));
  assertEquals(itemsSummary([{ name: "Coconut Oil Keram 1l", quantity: 10, price_pending: true }]), "• Coconut Oil Keram 1l × 10 (price on delivery)");
});

Deno.test("button taps: our id in an unknown field is found", () => {
  const e = parseInbound({ direction: "0", customerNumber: "919876543210", text: "Place order", reply: { payload: JSON.stringify({ id: `co:place:${HASH}` }) } });
  assert("message" in e);
  assertEquals(e.message.kind, "button");
  assertEquals(e.message.buttonId, `co:place:${HASH}`);
  assertEquals(findOurButtonId({ a: [{ b: `so:acc:${ORDER_ID}` }] }), `so:acc:${ORDER_ID}`);
  assertEquals(findOurButtonId({ text: "co:place:abc" }), null);
});

Deno.test("button taps: a tap that arrives as its title text", () => {
  const state = { history: [], lastProducts: [] } as Parameters<typeof rememberButtons>[0];
  rememberButtons(state, [{ id: `co:place:${"a".repeat(32)}`, title: "Place order" }, { id: "co:change", title: "Change" }]);
  rememberButtons(state, [{ id: `co:place:${HASH}`, title: "Place order" }]);
  assertEquals(matchButtonTitle(state, "Place order"), `co:place:${HASH}`);
  assertEquals(matchButtonTitle(state, "  place ORDER! "), `co:place:${HASH}`);
  assertEquals(matchButtonTitle(state, "place my order please"), null);
  // Two orders with an Accept button: ambiguous, never guessed.
  rememberButtons(state, [{ id: `so:acc:${ORDER_ID}`, title: "Accept" }]);
  assertEquals(matchButtonTitle(state, "Accept"), `so:acc:${ORDER_ID}`);
  rememberButtons(state, [{ id: `so:acc:${ORDER_ID.replace("0b6f", "1b6f")}`, title: "Accept" }]);
  assertEquals(matchButtonTitle(state, "Accept"), null);
  // Old buttons expire with the 24-hour window.
  assertEquals(matchButtonTitle(state, "Place order", Date.now() + 25 * 3600_000), null);
});

Deno.test("payload shape: names and types only", () => {
  const shape = payloadShape({ text: "Place order", customerNumber: "919876543210", content: JSON.stringify({ id: "x", n: 1 }) });
  assertEquals(shape, "{content:{id:str,n:number},customerNumber:str,text:str}");
  assert(!shape.includes("9876543210") && !shape.includes("Place"));
});

Deno.test("inbound: MSG91 Webhook (New) with WhatsApp's message list in `messages`", () => {
  const base = { direction: "0", customerNumber: "919876543210", uuid: "u9", contentType: "interactive", button: "", interactive: "", url: "" };
  const tap = parseInbound({
    ...base, text: "Place order",
    messages: JSON.stringify([{ from: "919876543210", type: "interactive", interactive: { type: "button_reply", button_reply: { id: `co:place:${HASH}`, title: "Place order" } } }]),
  });
  assert("message" in tap);
  assertEquals(tap.message.kind, "button");
  assertEquals(tap.message.buttonId, `co:place:${HASH}`);
  assertEquals(tap.message.text, "Place order");

  const photo = parseInbound({
    ...base, contentType: "image", text: "", url: "https://media.msg91.example/x.jpg",
    messages: JSON.stringify([{ type: "image", image: { id: "m1", mime_type: "image/jpeg", caption: "list", url: "https://lookaside.fbsbx.com/x" } }]),
  });
  assert("message" in photo);
  assertEquals(photo.message.kind, "image");
  // MSG91's copy first, WhatsApp's own link (needs Meta's token) after it.
  assertEquals(photo.message.media?.urls, ["https://media.msg91.example/x.jpg", "https://lookaside.fbsbx.com/x"]);
  assertEquals(photo.message.media?.url, "https://media.msg91.example/x.jpg");
  assertEquals(photo.message.text, "list");

  assertEquals(payloadShape({ messages: JSON.stringify([{ type: "text" }]) }), "{messages:[{type:str}]}");
});

Deno.test("voice notes: Malayalam is always a candidate, at most 5 languages", () => {
  assertEquals(voiceLanguageOptions("en"), ["en-IN", "ml-IN", "hi-IN", "ta-IN"]);
  assertEquals(voiceLanguageOptions("ml"), ["ml-IN", "en-IN", "hi-IN", "ta-IN"]);
  assertEquals(voiceLanguageOptions("kn"), ["kn-IN", "ml-IN", "en-IN", "hi-IN", "ta-IN"]);
});

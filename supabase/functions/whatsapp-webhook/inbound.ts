/**
 * Turn a provider webhook body into one inbound message.
 *
 * MSG91 "Webhook (New)" sends one JSON event per message: `direction` "0" for a
 * customer's message, "1" for a delivery report about a message we sent,
 * `customerNumber` 91XXXXXXXXXX, `uuid`, and the message either as `text` or as
 * a JSON string in `content` (WhatsApp's own message object: text, interactive
 * button/list replies, image, audio...). Only the text shape has been seen live
 * so far, so every other shape is read defensively and the field NAMES (never
 * values) are logged to confirm the format on the first real event.
 * Legacy AuthKey bodies (mobile / message / msgid) still parse.
 */

import { toMobile10 } from "../_shared/whatsappProvider.ts";

export type InboundKind = "text" | "button" | "image" | "audio" | "unsupported";

export interface InboundMessage {
  kind: InboundKind;
  /** Bare 10-digit mobile, or null when the sender can't be read. */
  phone: string | null;
  /** Provider message id, for de-duplication. */
  messageId: string | null;
  /** Typed text, a button's title, or a media caption. */
  text: string;
  /** Reply-button or list-row id we set when sending it. */
  buttonId: string | null;
  /**
   * url: the first link to try; urls: every https link found, best first.
   * MSG91's own copy (top-level `url`) comes before WhatsApp's link inside
   * `messages`, which needs Meta's access token.
   */
  media: { url: string | null; urls?: string[]; mimeType: string | null; id: string | null } | null;
}

export type ParsedEvent = { ignore: string } | { message: InboundMessage };

function parseJsonString(value: unknown): Record<string, unknown> | null {
  const parsed = parseJson(value);
  return parsed && !Array.isArray(parsed) ? parsed : null;
}

/** A JSON object or list held in a string (MSG91 sends both), or null. */
function parseJson(value: unknown): Record<string, unknown> | unknown[] | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (!v.startsWith("{") && !v.startsWith("[")) return null;
  try {
    const parsed = JSON.parse(v);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** Every https URL found under common media keys, in source order, without duplicates. */
function mediaUrls(...sources: (Record<string, unknown> | null)[]): string[] {
  const out: string[] = [];
  for (const s of sources) {
    if (!s) continue;
    for (const key of ["url", "link", "mediaUrl", "media_url", "fileUrl", "file_url", "downloadUrl"]) {
      const v = s[key];
      if (typeof v === "string" && /^https:\/\//i.test(v) && !out.includes(v)) out.push(v);
    }
  }
  return out;
}

/** Our reply-button ids ("co:place:<hash>", "so:acc:<uuid>"...), wherever the provider put them. */
const OUR_BUTTON_ID = /^(co|so):[a-z]+(:[0-9a-f-]{32,36})?$/i;

export function findOurButtonId(value: unknown, depth = 0): string | null {
  if (depth > 5 || value == null) return null;
  if (typeof value === "string") {
    const v = value.trim();
    if (OUR_BUTTON_ID.test(v)) return v;
    const parsed = parseJson(v);
    return parsed ? findOurButtonId(parsed, depth + 1) : null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findOurButtonId(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof value === "object") {
    for (const item of Object.values(value as Record<string, unknown>)) {
      const found = findOurButtonId(item, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

export function parseInbound(payload: Record<string, unknown>): ParsedEvent {
  if (String(payload.direction ?? "") === "1") return { ignore: "outbound report" };

  const phone = toMobile10(payload.customerNumber ?? payload.mobile ?? payload.from ?? payload.phone);
  const messageId = str(payload.uuid) || str(payload.msgid) || str(payload.message_id) || str(payload.messageId) || null;


  // WhatsApp message object, wherever the provider put it. MSG91 Webhook (New)
  // also sends WhatsApp's own message list as a JSON string in `messages`.
  const content = parseJsonString(payload.content) ?? obj(payload.content);
  const rawMessages = parseJson(payload.messages) ?? (Array.isArray(payload.messages) ? payload.messages : null);
  const firstMessage = obj(Array.isArray(rawMessages) ? rawMessages[0] : rawMessages);
  const message = obj(payload.message) ?? content ?? firstMessage;
  const typeHint = (
    str(payload.contentType) || str(payload.content_type) || str(payload.messageType) || str(payload.type) ||
    str(message?.type)
  ).toLowerCase();

  // Button and list taps.
  const interactive = obj(message?.interactive) ?? obj(payload.interactive) ?? parseJsonString(payload.interactive);
  const buttonReply = obj(interactive?.button_reply) ?? obj(interactive?.list_reply) ??
    obj(message?.button_reply) ?? obj(message?.list_reply) ?? obj(payload.button_reply) ?? obj(payload.list_reply);
  if (buttonReply && (str(buttonReply.id) || str(buttonReply.title))) {
    return { message: { kind: "button", phone, messageId, text: str(buttonReply.title), buttonId: str(buttonReply.id) || null, media: null } };
  }
  // Template quick-reply buttons arrive as {button: {text, payload}}.
  const templateButton = obj(message?.button) ?? parseJsonString(payload.button) ?? obj(payload.button);
  if (templateButton && (str(templateButton.payload) || str(templateButton.text))) {
    return {
      message: {
        kind: "button", phone, messageId, text: str(templateButton.text),
        buttonId: str(templateButton.payload) || null, media: null,
      },
    };
  }

  // Otherwise, a tap on one of our reply buttons in any other field
  // (MSG91's field for it is not documented).
  const ourId = findOurButtonId(payload);
  if (ourId) {
    const title = str(payload.text) || str(obj(payload.button_reply)?.title) || "";
    return { message: { kind: "button", phone, messageId, text: title, buttonId: ourId, media: null } };
  }

  // Media.
  for (const kind of ["image", "audio", "voice"] as const) {
    const m = obj(message?.[kind]) ?? obj(payload[kind]) ?? parseJsonString(payload[kind]);
    if (m || typeHint === kind) {
      const mm = m ?? {};
      const urls = mediaUrls(payload, content, mm);
      return {
        message: {
          kind: kind === "image" ? "image" : "audio",
          phone,
          messageId,
          text: str(mm.caption) || str(payload.caption) || "",
          buttonId: null,
          media: {
            url: urls[0] ?? null,
            urls,
            mimeType: str(mm.mime_type) || str(mm.mimeType) || str(payload.mimeType) || str(payload.mime_type) || null,
            id: str(mm.id) || null,
          },
        },
      };
    }
  }

  const text =
    str(payload.text) ||
    str(obj(message?.text)?.body) ||
    str(message?.text) ||
    str(message?.body) ||
    (typeof payload.content === "string" && !payload.content.trim().startsWith("{") ? payload.content : "") ||
    str(payload.message);
  if (text.trim()) {
    return { message: { kind: "text", phone, messageId, text: text.trim().slice(0, 4000), buttonId: null, media: null } };
  }

  return { message: { kind: "unsupported", phone, messageId, text: "", buttonId: null, media: null } };
}

/**
 * Field names with value types only (no values), for confirming a provider's
 * format without logging content. Nested objects and JSON strings are expanded.
 */
export function payloadShape(payload: unknown, depth = 0): string {
  if (depth > 3) return "…";
  const v = typeof payload === "string" ? (parseJson(payload) ?? payload) : payload;
  if (Array.isArray(v)) return `[${v.length ? payloadShape(v[0], depth + 1) : ""}]`;
  if (v && typeof v === "object") {
    return "{" + Object.keys(v as object).sort().map((k) => `${k}:${payloadShape((v as Record<string, unknown>)[k], depth + 1)}`).join(",") + "}";
  }
  return v === null ? "null" : typeof v === "string" ? (v.length ? "str" : "empty") : typeof v;
}

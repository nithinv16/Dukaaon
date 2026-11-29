/**
 * WhatsApp provider adapter used by notify-order-whatsapp, whatsapp-webhook
 * and sms-hook. The app never talks to the provider; only these functions do.
 * Switching provider = set WHATSAPP_PROVIDER and the provider's secrets; the
 * app and the database rows that pick a template stay the same.
 *
 * WHATSAPP_PROVIDER = "msg91" (default) | "authkey"
 *
 * MSG91 secrets:
 *   MSG91_AUTH_KEY            account auth key (already set for OTP)
 *   MSG91_WHATSAPP_NUMBER     integrated WhatsApp number, with country code, no "+", e.g. 9198XXXXXXXX
 *   MSG91_WHATSAPP_NAMESPACE  optional template namespace (shown with the template in MSG91)
 * AuthKey secrets (fallback): AUTHKEY_API_KEY (or AUTHKEY)
 *
 * Templates: each whatsapp_template_config row says which template to use per
 * provider. MSG91 needs the template NAME and LANGUAGE as approved in MSG91
 * (columns msg91_template_name / msg91_template_language); AuthKey needs its
 * numeric id (authkey_template_id). Variables are positional ({{1}}, {{2}}...).
 */

export type ProviderName = "msg91" | "authkey";

export interface TemplateRef {
  /** The whatsapp_template_config row (any columns). */
  row: Record<string, unknown> | null | undefined;
}

export interface SendResult {
  ok: boolean;
  /** Provider request / message id when the provider returns one. */
  providerMessageId?: string;
  /** Short, log-safe reason on failure (never contains message content). */
  error?: string;
  /** Raw response body, truncated, for the audit table. */
  raw?: string;
}

export interface WhatsAppProvider {
  name: ProviderName;
  /** Is this provider configured, and does this row name a template for it? */
  templateFor(row: TemplateRef["row"]): { ok: true; label: string } | { ok: false; reason: string };
  /** Send an approved template. `values` are {{1}}, {{2}}, ... in order. */
  sendTemplate(mobile10: string, row: TemplateRef["row"], values: string[]): Promise<SendResult>;
  /** Free text, only allowed inside WhatsApp's 24-hour reply window. */
  sendText(mobile10: string, text: string): Promise<SendResult>;
  /**
   * Text with up to 3 reply buttons, also only inside the 24-hour window. A tap
   * comes back to the webhook carrying the button `id`. Providers without
   * buttons send the text with the button titles listed instead.
   */
  sendButtons(mobile10: string, body: string, buttons: ReplyButton[], footer?: string): Promise<SendResult>;
  /** Login code through the provider's approved authentication template. */
  sendOtp(mobile10: string, code: string): Promise<SendResult>;
}

export interface ReplyButton {
  /** Returned in the tap event. At most 256 characters. */
  id: string;
  /** Shown on the button. WhatsApp allows at most 20 characters. */
  title: string;
}

/** WhatsApp limits: body 1024 characters, 3 buttons, title 20, footer 60. */
export function clampInteractive(body: string, buttons: ReplyButton[], footer?: string) {
  const cut = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1) + "…");
  return {
    body: cut(String(body ?? "").trim() || "-", 1024),
    buttons: buttons.slice(0, 3).map((b) => ({ id: String(b.id).slice(0, 256), title: cut(String(b.title).trim(), 20) })),
    footer: footer ? cut(footer.trim(), 60) : undefined,
  };
}

const TIMEOUT_MS = 15_000;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim());

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<{ status: number; text: string }> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return { status: res.status, text: await res.text() };
}

/** Turn positional values into MSG91 body components: body_1, body_2, ... */
export function msg91Components(values: string[]): Record<string, { type: "text"; value: string }> {
  const out: Record<string, { type: "text"; value: string }> = {};
  values.forEach((value, i) => {
    // WhatsApp rejects empty variables and newlines/tabs/4+ spaces inside one.
    const clean = String(value ?? "").replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim() || "-";
    out[`body_${i + 1}`] = { type: "text", value: clean };
  });
  return out;
}

/** MSG91 answers HTTP 200 with {status:"success"|"fail", hasError, errors, request_id|data}. */
export function parseMsg91Response(status: number, text: string): SendResult {
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON */
  }
  const ok =
    status >= 200 && status < 300 && json && String(json.status ?? "").toLowerCase() === "success" && !json.hasError;
  if (ok) {
    const id = json.request_id ?? json.requestId ?? (typeof json.data === "string" ? json.data : undefined);
    return { ok: true, providerMessageId: id ? String(id) : undefined, raw: text.slice(0, 500) };
  }
  const reason = json?.errors ?? json?.message ?? json?.data ?? `http ${status}`;
  return { ok: false, error: String(typeof reason === "string" ? reason : JSON.stringify(reason)).slice(0, 200), raw: text.slice(0, 500) };
}

class Msg91WhatsApp implements WhatsAppProvider {
  name: ProviderName = "msg91";
  constructor(private authKey: string, private number: string, private namespace: string | null) {}

  templateFor(row: TemplateRef["row"]) {
    if (!this.authKey || !this.number) return { ok: false as const, reason: "MSG91_AUTH_KEY / MSG91_WHATSAPP_NUMBER not set" };
    const name = str(row?.["msg91_template_name"]);
    if (!name) return { ok: false as const, reason: "msg91_template_name not set for this template" };
    return { ok: true as const, label: name };
  }

  async sendTemplate(mobile10: string, row: TemplateRef["row"], values: string[]): Promise<SendResult> {
    const check = this.templateFor(row);
    if (!check.ok) return { ok: false, error: check.reason };
    const language = str(row?.["msg91_template_language"]) || "en";
    const body = {
      integrated_number: this.number,
      content_type: "template",
      payload: {
        messaging_product: "whatsapp",
        type: "template",
        template: {
          name: check.label,
          language: { code: language, policy: "deterministic" },
          namespace: this.namespace,
          to_and_components: [{ to: [`91${mobile10}`], components: msg91Components(values) }],
        },
      },
    };
    const { status, text } = await post(
      "https://api.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/",
      { authkey: this.authKey },
      body
    );
    return parseMsg91Response(status, text);
  }

  async sendText(mobile10: string, text: string): Promise<SendResult> {
    if (!this.authKey || !this.number) return { ok: false, error: "MSG91 WhatsApp not configured" };
    // Session (free text) message. Only works within 24 h of the user's last message.
    const { status, text: body } = await post(
      "https://api.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/",
      { authkey: this.authKey },
      { integrated_number: this.number, recipient_number: `91${mobile10}`, content_type: "text", text }
    );
    return parseMsg91Response(status, body);
  }

  async sendButtons(mobile10: string, body: string, buttons: ReplyButton[], footer?: string): Promise<SendResult> {
    if (!this.authKey || !this.number) return { ok: false, error: "MSG91 WhatsApp not configured" };
    const m = clampInteractive(body, buttons, footer);
    // "Interactive Wa With Buttons" (docs.msg91.com/whatsapp/interactive-whatsapp-buttons).
    const { status, text } = await post(
      "https://api.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/",
      { authkey: this.authKey },
      {
        integrated_number: this.number,
        recipient_number: `91${mobile10}`,
        content_type: "interactive",
        interactive: {
          type: "button",
          body: { text: m.body },
          ...(m.footer ? { footer: { text: m.footer } } : {}),
          action: { buttons: m.buttons.map((b) => ({ type: "reply", reply: { id: b.id, title: b.title } })) },
        },
      }
    );
    return parseMsg91Response(status, text);
  }

  async sendOtp(mobile10: string, code: string): Promise<SendResult> {
    // Meta only lets verified, higher-tier businesses send authentication
    // templates; until MSG91_WHATSAPP_OTP_TEMPLATE is set this fails clearly.
    const name = (Deno.env.get("MSG91_WHATSAPP_OTP_TEMPLATE") ?? "").trim();
    if (!name) return { ok: false, error: "MSG91_WHATSAPP_OTP_TEMPLATE not set" };
    if (!this.authKey || !this.number) return { ok: false, error: "MSG91 WhatsApp not configured" };
    const body = {
      integrated_number: this.number,
      content_type: "template",
      payload: {
        messaging_product: "whatsapp",
        type: "template",
        template: {
          name,
          language: { code: (Deno.env.get("MSG91_WHATSAPP_OTP_LANGUAGE") ?? "en").trim() || "en", policy: "deterministic" },
          namespace: this.namespace,
          to_and_components: [{
            to: [`91${mobile10}`],
            components: {
              body_1: { type: "text", value: code },
              // Authentication templates carry a copy-code button with the same value.
              button_1: { subtype: "url", type: "text", value: code },
            },
          }],
        },
      },
    };
    const { status, text } = await post(
      "https://api.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/",
      { authkey: this.authKey },
      body
    );
    // The response can echo the request (and so the code): never return raw.
    const r = parseMsg91Response(status, text);
    return { ok: r.ok, providerMessageId: r.providerMessageId, error: r.ok ? undefined : `http ${status}` };
  }
}

class AuthkeyWhatsApp implements WhatsAppProvider {
  name: ProviderName = "authkey";
  private url = "https://console.authkey.io/restapi/requestjson.php";
  constructor(private apiKey: string) {}

  templateFor(row: TemplateRef["row"]) {
    if (!this.apiKey) return { ok: false as const, reason: "AUTHKEY_API_KEY not set" };
    // Ids are maintained by hand and have arrived with a trailing CRLF.
    const id = str(row?.["authkey_template_id"]);
    if (!id) return { ok: false as const, reason: "authkey_template_id not set for this template" };
    return { ok: true as const, label: id };
  }

  private result(status: number, text: string): SendResult {
    // AuthKey signals some failures with HTTP 200 and an error payload.
    const rejected = status < 200 || status >= 300 || /"?(error|invalid|fail)/i.test(text);
    return rejected
      ? { ok: false, error: text.slice(0, 200), raw: text.slice(0, 500) }
      : { ok: true, raw: text.slice(0, 500) };
  }

  async sendTemplate(mobile10: string, row: TemplateRef["row"], values: string[]): Promise<SendResult> {
    const check = this.templateFor(row);
    if (!check.ok) return { ok: false, error: check.reason };
    const bodyValues: Record<string, string> = {};
    values.forEach((v, i) => (bodyValues[String(i + 1)] = v));
    const { status, text } = await post(this.url, { Authorization: `Basic ${this.apiKey}` }, {
      country_code: "91",
      mobile: mobile10,
      wid: check.label,
      type: "text",
      bodyValues,
    });
    return this.result(status, text);
  }

  async sendText(mobile10: string, text: string): Promise<SendResult> {
    if (!this.apiKey) return { ok: false, error: "AUTHKEY_API_KEY not set" };
    const res = await post(this.url, { Authorization: `Basic ${this.apiKey}` }, {
      country_code: "91",
      mobile: mobile10,
      message: text,
      type: "text",
    });
    return this.result(res.status, res.text);
  }

  async sendButtons(mobile10: string, body: string, buttons: ReplyButton[], footer?: string): Promise<SendResult> {
    // No buttons on this provider: list the choices so the reply is still usable.
    const m = clampInteractive(body, buttons, footer);
    const choices = m.buttons.map((b) => `• ${b.title}`).join("\n");
    return this.sendText(mobile10, [m.body, choices, m.footer].filter(Boolean).join("\n\n"));
  }

  async sendOtp(mobile10: string, code: string): Promise<SendResult> {
    if (!this.apiKey) return { ok: false, error: "AUTHKEY not set" };
    const wid = (Deno.env.get("WHATSAPP_OTP_TEMPLATE_ID") ?? "40559").trim();
    const res = await post(this.url, { Authorization: `Basic ${this.apiKey}` }, {
      country_code: "91",
      mobile: mobile10,
      wid,
      type: "text",
      bodyValues: { "1": code },
    });
    let parsed: any = null;
    try { parsed = JSON.parse(res.text); } catch { /* not JSON */ }
    const failed = res.status < 200 || res.status >= 300 || (parsed?.statusCode && parsed.statusCode !== "200");
    // Never return the body: it can echo the code.
    return failed ? { ok: false, error: `http ${res.status}, provider code ${parsed?.statusCode ?? "unknown"}` } : { ok: true };
  }
}

export function getWhatsAppProvider(env: { get(name: string): string | undefined } = Deno.env): WhatsAppProvider {
  const choice = (env.get("WHATSAPP_PROVIDER") ?? "msg91").trim().toLowerCase();
  if (choice === "authkey") {
    return new AuthkeyWhatsApp(env.get("AUTHKEY_API_KEY") ?? env.get("AUTHKEY") ?? "");
  }
  return new Msg91WhatsApp(
    env.get("MSG91_AUTH_KEY") ?? "",
    (env.get("MSG91_WHATSAPP_NUMBER") ?? "").replace(/\D/g, ""),
    (env.get("MSG91_WHATSAPP_NAMESPACE") ?? "").trim() || null
  );
}

/**
 * Reduce any phone format to the 10-digit Indian mobile, or null.
 * "+91 98765 43210", "919876543210", "09876543210" -> "9876543210".
 * A leading 91 is only stripped when the length shows a country code is present.
 */
export function toMobile10(input: unknown): string | null {
  let digits = String(input ?? "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

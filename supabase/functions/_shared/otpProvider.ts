/**
 * OTP provider adapter used by `otp-send` and `otp-verify`.
 *
 * The app never talks to the OTP provider. It calls our two edge functions,
 * which call this module. Switching providers later means adding another
 * implementation here and pointing `getOtpProvider()` at it; the app and the
 * session logic in `otp-verify` stay unchanged.
 *
 * Current provider: MSG91 OTP Widget (default template, no DLT needed).
 *
 * Required function secrets:
 *   MSG91_AUTH_KEY    MSG91 account auth key (never shipped in the app)
 *   MSG91_WIDGET_ID   OTP widget id from the MSG91 dashboard
 */

export type OtpErrorCode =
  | "invalid_otp"
  | "expired"
  | "already_used"
  | "too_many_attempts"
  | "rate_limited"
  | "provider_error"
  | "not_configured";

export class OtpProviderError extends Error {
  constructor(public code: OtpErrorCode, message: string) {
    super(message);
  }
}

export interface OtpProvider {
  /** Send a code to a 10-digit Indian mobile. Returns an opaque request id. */
  send(mobile10: string): Promise<{ requestId: string }>;
  /**
   * Check the code for a request id. Returns the mobile number the provider
   * actually verified (10 digits), which the caller must compare to the
   * number the user claimed.
   */
  verify(requestId: string, code: string): Promise<{ verifiedMobile10: string }>;
  /**
   * Resend the code for an existing request on another channel (widget
   * "Retry OTP"). The channel must be enabled as a retry method in the MSG91
   * widget settings. Returns the request id to verify against.
   */
  retry(requestId: string, channel: OtpChannel): Promise<{ requestId: string }>;
}

export type OtpChannel = "sms" | "whatsapp";

/**
 * MSG91 widget channel ids for retryOtp. Not listed in MSG91's public API docs,
 * so they are configurable: MSG91_WIDGET_CHANNEL_SMS / MSG91_WIDGET_CHANNEL_WHATSAPP
 * (defaults 11 = SMS, 12 = WhatsApp). An unknown id comes back as error 701.
 */
function channelId(channel: OtpChannel): string {
  return channel === "whatsapp"
    ? (Deno.env.get("MSG91_WIDGET_CHANNEL_WHATSAPP") ?? "12").trim()
    : (Deno.env.get("MSG91_WIDGET_CHANNEL_SMS") ?? "11").trim();
}

// Hosts as tested on 2026-11-18: send/verify on api.msg91.com, token check on control.msg91.com.
const MSG91_BASE = "https://api.msg91.com/api/v5/widget";
const MSG91_CONTROL_BASE = "https://control.msg91.com/api/v5/widget";
const REQUEST_TIMEOUT_MS = 15_000;

async function postJson(url: string, body: unknown, headers: Record<string, string> = {}): Promise<any> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new OtpProviderError("provider_error", `MSG91 returned non-JSON (http ${res.status})`);
  }
}

/** Map MSG91 widget error responses to our codes. Codes observed in testing: 703, 705. */
function mapMsg91Error(result: any): OtpProviderError {
  const code = Number(result?.code);
  const message = String(result?.message ?? "unknown error");
  const lower = message.toLowerCase();
  if (code === 705 || lower.includes("invalid otp")) return new OtpProviderError("invalid_otp", message);
  if (code === 703 || code === 702 || lower.includes("already verif")) {
    return new OtpProviderError("already_used", message);
  }
  if (code === 704 || lower.includes("limit")) return new OtpProviderError("too_many_attempts", message);
  if (lower.includes("expire")) return new OtpProviderError("expired", message);
  return new OtpProviderError("provider_error", `MSG91 error ${code || ""}: ${message}`.trim());
}

class Msg91WidgetProvider implements OtpProvider {
  constructor(private authKey: string, private widgetId: string) {}

  async send(mobile10: string) {
    const result = await postJson(
      `${MSG91_BASE}/sendOtp`,
      { widgetId: this.widgetId, identifier: `91${mobile10}` },
      { authkey: this.authKey },
    );
    if (result?.type !== "success" || typeof result?.message !== "string") throw mapMsg91Error(result);
    return { requestId: result.message };
  }

  async verify(requestId: string, code: string) {
    // Step 1: check the code. On success MSG91 returns a single-use access token.
    const verified = await postJson(
      `${MSG91_BASE}/verifyOtp`,
      { widgetId: this.widgetId, reqId: requestId, otp: code },
      { authkey: this.authKey },
    );
    if (verified?.type !== "success" || typeof verified?.message !== "string") throw mapMsg91Error(verified);

    // Step 2: exchange the token for the number MSG91 verified. The token only
    // holds the request id, so this is the only trustworthy source of the phone.
    const identity = await postJson(`${MSG91_CONTROL_BASE}/verifyAccessToken`, {
      authkey: this.authKey,
      "access-token": verified.message,
    });
    if (identity?.type !== "success" || typeof identity?.message !== "string") throw mapMsg91Error(identity);

    const digits = identity.message.replace(/\D/g, "");
    const verifiedMobile10 = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
    return { verifiedMobile10 };
  }
  async retry(requestId: string, channel: OtpChannel) {
    const result = await postJson(
      `${MSG91_BASE}/retryOtp`,
      { widgetId: this.widgetId, reqId: requestId, retryChannel: channelId(channel) },
      { authkey: this.authKey },
    );
    if (result?.type !== "success") throw mapMsg91Error(result);
    // MSG91 may return a new request id; otherwise the original stays valid.
    return { requestId: typeof result?.message === "string" && /^[A-Za-z0-9]{8,64}$/.test(result.message) ? result.message : requestId };
  }
}

export function getOtpProvider(): OtpProvider {
  const authKey = Deno.env.get("MSG91_AUTH_KEY") ?? "";
  const widgetId = Deno.env.get("MSG91_WIDGET_ID") ?? "";
  if (!authKey || !widgetId) {
    throw new OtpProviderError("not_configured", "MSG91_AUTH_KEY / MSG91_WIDGET_ID not set");
  }
  return new Msg91WidgetProvider(authKey, widgetId);
}

/**
 * Reduce input to a 10-digit Indian mobile, or null. The app sends bare 10
 * digits; a leading 91 is stripped only when the length shows it is present.
 */
export function toIndianMobile(input: unknown): string | null {
  if (typeof input !== "string") return null;
  let digits = input.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

/** `98XXXXXX10` for logs. */
export function maskPhone(phone: string): string {
  if (phone.length < 4) return "*".repeat(phone.length);
  return `${phone.slice(0, 2)}${"X".repeat(phone.length - 4)}${phone.slice(-2)}`;
}

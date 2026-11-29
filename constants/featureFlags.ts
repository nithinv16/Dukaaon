/**
 * Show "Get the code on WhatsApp" on the OTP screen. Off: SMS is the login path
 * (owner decision, Nov 2026). Turning it on also needs OTP_WHATSAPP_ENABLED=true on
 * the otp-send function and WhatsApp added as a retry channel in the MSG91 widget.
 */
export const WHATSAPP_OTP_ENABLED = false;

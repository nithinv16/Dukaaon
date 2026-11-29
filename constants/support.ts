import { Linking } from 'react-native';

/**
 * Single source for customer-support contacts. Retailers prefer a phone call or
 * WhatsApp over in-app flows, so every help surface should use these.
 */
export const SUPPORT_PHONE = '+918089668552';
export const SUPPORT_WHATSAPP = '918089668552'; // wa.me format: country code, no '+'
export const SUPPORT_EMAIL = 'support@dukaaon.in';

export function callSupport(): void {
  Linking.openURL(`tel:${SUPPORT_PHONE}`).catch(() => {});
}

/** Opens WhatsApp chat with support; falls back to a phone call if WhatsApp is missing. */
export function whatsappSupport(message?: string): void {
  const text = message ? `?text=${encodeURIComponent(message)}` : '';
  Linking.openURL(`https://wa.me/${SUPPORT_WHATSAPP}${text}`).catch(() => callSupport());
}

/** Dials a phone number (e.g. a seller's). Strips spaces and dashes. */
export function callNumber(phone: string | null | undefined): void {
  const cleaned = (phone ?? '').replace(/[^\d+]/g, '');
  if (!cleaned) return;
  Linking.openURL(`tel:${cleaned}`).catch(() => {});
}

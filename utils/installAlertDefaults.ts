import { Alert, type AlertButton } from 'react-native';
import { translateNow } from './userFacingError';

/**
 * Alerts without buttons get Android's own "OK", always in English, and a few
 * screens pass a literal 'OK'. ~100 alerts in the app do one or the other, so
 * instead of editing each, Alert.alert is wrapped once: a missing button list
 * becomes a translated OK, and an English "OK" button is translated.
 * Imported once from app/_layout.tsx, next to installFontScaling.
 */
let installed = false;

export function okButtonText(): string {
  return translateNow('OK');
}

export function withTranslatedOk(buttons?: AlertButton[]): AlertButton[] {
  if (!buttons || buttons.length === 0) return [{ text: okButtonText() }];
  return buttons.map((b) => (b && /^ok$/i.test(String(b.text ?? '').trim()) ? { ...b, text: okButtonText() } : b));
}

if (!installed) {
  installed = true;
  const original = Alert.alert.bind(Alert);
  (Alert as any).alert = (title: string, message?: string, buttons?: AlertButton[], options?: any) =>
    original(title, message, withTranslatedOk(buttons), options);
}

/**
 * Shared helpers for the voice ordering UIs (AIChatInterface, VoiceConversationInterface,
 * VoiceOrderingInterface).
 *
 * - The voice services (services/voice/*) never ask for the microphone themselves.
 *   @react-native-voice/voice asks on Android with no explanation, and a denial comes
 *   back as a cryptic "Insufficient permissions" error. ensureMicPermission() explains
 *   first, then asks.
 * - classifyVoiceError() turns raw recognizer errors into a few kinds the UI can show
 *   plain, translated text for. Never show the raw error to users.
 */
import { Alert, Linking, PermissionsAndroid, Platform } from 'react-native';
import { translateNow } from '../../utils/userFacingError';

export type MicPermissionResult = 'granted' | 'denied' | 'blocked';

export const MIC_TEXTS = {
  micTitle: 'Allow microphone',
  micExplain: 'Dukaaon needs the microphone so you can order by speaking. Your voice is only used to understand your order.',
  notNow: 'Not now',
  continue: 'Continue',
};

function askToContinue(): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      translateNow(MIC_TEXTS.micTitle),
      translateNow(MIC_TEXTS.micExplain),
      [
        { text: translateNow(MIC_TEXTS.notNow), style: 'cancel', onPress: () => resolve(false) },
        { text: translateNow(MIC_TEXTS.continue), onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) }
    );
  });
}

/**
 * Make sure we may record audio before starting speech recognition.
 * Android: explains why, then shows the system prompt. iOS: the recognizer asks itself.
 */
export async function ensureMicPermission(): Promise<MicPermissionResult> {
  if (Platform.OS !== 'android') return 'granted';
  try {
    const permission = PermissionsAndroid.PERMISSIONS.RECORD_AUDIO;
    if (await PermissionsAndroid.check(permission)) return 'granted';
    const proceed = await askToContinue();
    if (!proceed) return 'denied';
    const result = await PermissionsAndroid.request(permission);
    if (result === PermissionsAndroid.RESULTS.GRANTED) return 'granted';
    if (result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) return 'blocked';
    return 'denied';
  } catch (error) {
    console.error('[voiceHelpers] Microphone permission check failed:', error);
    // Let the recognizer try; it reports its own permission error if needed.
    return 'granted';
  }
}

export type VoiceProblem = 'permission' | 'unavailable' | 'no_match' | 'other';

/** Map a raw recognizer error string to a kind the UI can explain in plain words. */
export function classifyVoiceError(error: unknown): VoiceProblem {
  const message = String((error as { message?: string })?.message ?? error ?? '').toLowerCase();
  if (message.includes('permission') || message.startsWith('9/') || message.includes('not allowed')) {
    return 'permission';
  }
  if (message.includes('native build') || message.includes('not available')) {
    return 'unavailable';
  }
  if (
    message.includes('no match') ||
    message.startsWith('7/') ||
    message.startsWith('5/') || // client error, usually a cancelled recognition
    message.includes("didn't understand") ||
    message.includes('timeout') ||
    message.includes('cancelled')
  ) {
    return 'no_match';
  }
  return 'other';
}

export function openAppSettings(): void {
  Linking.openSettings().catch((error) => console.error('[voiceHelpers] openSettings failed:', error));
}

// Short spoken confirmations ("yes", "place the order", "haan") in the app's languages.
const CONFIRM_PATTERNS: RegExp[] = [
  /\b(yes|yeah|yep|ok|okay|confirm|done|sure)\b/i,
  /\b(place|book)\b.*\border\b/i,
  /\border (it|now)\b/i,
  /\b(haan|haa|han|ha|theek hai|thik hai|kar do|kardo)\b/i,
  /(हाँ|हां|ठीक है|ऑर्डर कर|आर्डर कर|कन्फर्म)/,
  /(^|\s)(हा|हो)($|\s|[।.!])/,
  /(അതെ|ശരി|ഓർഡർ ചെയ്യ)/,
  /(ஆம்|சரி|ஆர்டர் செய்)/,
  /(అవును|సరే|ఆర్డర్ చేయ)/,
  /(ಹೌದು|ಸರಿ|ಆರ್ಡರ್ ಮಾಡಿ)/,
  /(হ্যাঁ|ঠিক আছে|অর্ডার কর)/,
];

/**
 * True for a short utterance that only confirms ("yes", "place order").
 * Used so a spoken "yes" never places an order: the app shows the review card instead.
 */
export function isConfirmIntent(text: string): boolean {
  const trimmed = (text || '').trim();
  if (!trimmed) return false;
  const words = trimmed.split(/\s+/).length;
  if (words > 5) return false;
  return CONFIRM_PATTERNS.some((pattern) => pattern.test(trimmed));
}

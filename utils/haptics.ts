/**
 * The app's three haptic signals (DESIGN.md "Motion"). Never throws: haptics
 * are a confirmation, not a requirement, and some budget phones lack a motor.
 */
import * as Haptics from 'expo-haptics';

/** Light tick: Add, stepper +/-, toggles. */
export function tapHaptic(): void {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}

/** Order placed, payment confirmed. */
export function successHaptic(): void {
  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
}

/** Something failed and needs attention. */
export function warningHaptic(): void {
  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
}

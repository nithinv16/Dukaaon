/**
 * Non-blocking prompt shown when an over-the-air update has been downloaded.
 *
 * Deliberately a dismissible banner rather than a modal. A modal would interrupt
 * whatever the user is doing to ask about something they did not initiate, and the
 * only honest answer to "restart now?" mid-task is "no". A banner lets the user
 * pick the moment, which also means a restart can never land in the middle of a
 * checkout.
 *
 * Renders nothing at all when no update is pending, so it is safe to mount at the
 * root and forget about.
 */

import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useOtaUpdates } from '../../hooks/useOtaUpdates';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { RADIUS, SF, SHADOW, TYPE } from '../../constants/shopfront';
import { DisplayText } from '../shopfront/DisplayText';
const TEXTS = {
  title: 'App update ready',
  body: 'Restart the app to get the latest fixes.',
  later: 'Later',
  restart: 'Restart',
  working: 'Working…',
  dismissLabel: 'Dismiss update notice',
  restartLabel: 'Restart now to apply the update',
};

export function UpdateReadyBanner() {
  const { shouldPrompt, isBusy, applyUpdate } = useOtaUpdates();
  const [dismissed, setDismissed] = useState(false);
  const insets = useSafeAreaInsets();
  const { t } = useInstantTranslation(TEXTS);

  // shouldPrompt already encodes the full policy from hooks/otaPolicy.ts, including
  // suppression during checkout and payment. In the default
  // 'auto-on-foreground' policy most users never see this banner at all — the update
  // is applied silently when they return to the app. This is the fallback for
  // someone who stays in the foreground long enough for an update to arrive
  // mid-session.
  if (!shouldPrompt || dismissed) {
    return null;
  }

  return (
    <View
      style={[styles.container, { bottom: insets.bottom + 170 /* clears the floating nav and cart bar */ }]}
      // Announced to screen readers as a live region, since it appears without the
      // user having asked for it.
      accessibilityLiveRegion="polite"
      accessible
      accessibilityRole="alert"
    >
      <View style={styles.textBlock}>
        <Text style={styles.title}>{t.title}</Text>
        <Text style={styles.body}>{t.body}</Text>
      </View>

      <View style={styles.actions}>
        <Pressable
          onPress={() => setDismissed(true)}
          style={styles.laterButton}
          android_ripple={{ color: 'rgba(255,240,217,0.15)' }}
          accessibilityRole="button"
          accessibilityLabel={t.dismissLabel}
          hitSlop={8}
        >
          <Text style={styles.laterText}>{t.later}</Text>
        </Pressable>

        <Pressable
          onPress={applyUpdate}
          disabled={isBusy}
          style={[styles.restartButton, isBusy && styles.restartButtonDisabled]}
          android_ripple={{ color: SF.cream2 }}
          accessibilityRole="button"
          accessibilityLabel={t.restartLabel}
          accessibilityState={{ disabled: isBusy }}
          hitSlop={8}
        >
          <DisplayText style={styles.restartText}>{isBusy ? t.working : t.restart}</DisplayText>
        </Pressable>
      </View>
    </View>
  );
}

// Same ground as the cart bar: cocoa with cream text, and a saffron action chip
// (cocoa text on saffron, never white).
const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingLeft: 16,
    paddingRight: 10,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.cocoa,
    // Above content, below any modal.
    zIndex: 900,
    ...(Platform.OS === 'ios'
      ? {
          shadowColor: SHADOW.floating.shadowColor,
          shadowOffset: SHADOW.floating.shadowOffset,
          shadowOpacity: SHADOW.floating.shadowOpacity,
          shadowRadius: SHADOW.floating.shadowRadius,
        }
      : { elevation: 8 }),
  },
  textBlock: {
    flex: 1,
    marginRight: 12,
  },
  title: {
    ...TYPE.bodyStrong,
    color: SF.onCocoa,
  },
  body: {
    ...TYPE.meta,
    color: SF.onCocoa2,
    marginTop: 2,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  laterButton: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    // 48dp minimum touch target.
    minHeight: 48,
    justifyContent: 'center',
    borderRadius: RADIUS.md,
    overflow: 'hidden',
  },
  laterText: {
    ...TYPE.label,
    fontSize: 16,
    color: SF.onCocoa,
  },
  restartButton: {
    paddingVertical: 8,
    paddingHorizontal: 16,
    minHeight: 48,
    justifyContent: 'center',
    borderRadius: RADIUS.md,
    backgroundColor: SF.saffron,
    overflow: 'hidden',
  },
  restartButtonDisabled: {
    opacity: 0.6,
  },
  restartText: {
    ...TYPE.button,
    color: SF.cocoa,
  },
});

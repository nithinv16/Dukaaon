/**
 * Over-the-air update state, delivery and application.
 *
 * Goal: get a published fix onto users' devices as close to "live" as production
 * React Native allows, without ever restarting the app at a moment that costs the
 * user something.
 *
 * The hard constraint worth stating plainly: a production RN app runs Hermes
 * bytecode loaded at JS-runtime startup. There is no way to swap the bundle in a
 * live app — the runtime must restart. No OTA product avoids this. So the strategy
 * is not to avoid the restart but to make it invisible, by restarting while the user
 * is not looking.
 *
 * Three mechanisms, fastest first:
 *
 *   1. Supabase Realtime broadcast. The publish script announces a new update on a
 *      channel the app is already subscribed to over an open websocket, so a
 *      foreground user starts downloading within a second of publish. No FCM
 *      credentials needed and no extra infrastructure.
 *   2. Foreground check. Covers users who were backgrounded when the broadcast went
 *      out, since a websocket does not survive backgrounding.
 *   3. The automatic on-launch check from `checkAutomatically: ON_LOAD`.
 *
 * Application timing is decided by ./otaPolicy.ts, which is pure and tested.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import * as Updates from 'expo-updates';

import { supabase } from '../services/supabase/supabase';
import {
  decideUpdateAction,
  type OtaApplyPolicy,
} from './otaPolicy';

/**
 * How aggressively to apply updates.
 *
 * 'auto-on-foreground' is the default because it is the only setting that is both
 * fast and non-destructive: mobile users leave and re-enter apps constantly, so a
 * fix typically lands within a minute or two and the user never sees a prompt or a
 * visible restart.
 *
 * Switch to 'immediate' only for an emergency where a broken app is worse than
 * interrupting whatever someone is typing. It restarts mid-session, which reads as
 * a crash to the user.
 */
export const OTA_APPLY_POLICY: OtaApplyPolicy = 'auto-on-foreground';

/**
 * Minimum time backgrounded before a silent restart is considered invisible.
 *
 * Below this, a restart looks like a glitch because the user is still mid-task —
 * they switched away to copy an OTP or read a notification and expect to come back
 * to exactly what they left.
 */
const MIN_BACKGROUND_MS_FOR_SILENT_APPLY = 10_000;

/**
 * Minimum gap between foreground checks.
 *
 * Without this, every app switch would hit the manifest endpoint, spending users'
 * data and our Lambda invocations for nothing. The Realtime broadcast is what makes
 * this interval acceptable: a genuinely new update is announced immediately rather
 * than waiting for the next poll.
 */
const FOREGROUND_CHECK_INTERVAL_MS = 5 * 60 * 1000;

/** Realtime channel the publish script broadcasts on. */
const OTA_CHANNEL = 'ota-updates';
const OTA_EVENT = 'published';

/**
 * Screens that must never be interrupted by a runtime restart.
 *
 * Reference-counted, not boolean: checkout renders PaymentProcessor, so the flows
 * nest, and a boolean would be cleared by whichever unmounted first.
 */
let criticalFlowDepth = 0;

/**
 * Mark a critical flow active until the returned function is called.
 *
 *   useEffect(() => beginCriticalFlow(), []);
 */
export function beginCriticalFlow(): () => void {
  criticalFlowDepth += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    criticalFlowDepth = Math.max(0, criticalFlowDepth - 1);
  };
}

export function isCriticalFlowActive(): boolean {
  return criticalFlowDepth > 0;
}

export type OtaUpdateState = {
  /** A downloaded update is waiting and the user should be offered a restart. */
  shouldPrompt: boolean;
  /** True while checking, downloading or restarting. */
  isBusy: boolean;
  /** Apply the pending update by restarting the JS runtime. */
  applyUpdate: () => Promise<void>;
  /** Force a check outside the automatic ones. */
  checkNow: () => Promise<void>;
  /** Populated on check/download failure. For logging, not for users. */
  error?: Error;
};

export function useOtaUpdates(): OtaUpdateState {
  const { isUpdatePending, isChecking, isDownloading, checkError, downloadError } =
    Updates.useUpdates();

  const [isApplying, setIsApplying] = useState(false);
  const [shouldPrompt, setShouldPrompt] = useState(false);

  const mounted = useRef(true);
  const lastCheckedAt = useRef(0);
  const backgroundedAt = useRef<number | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Which code is running (built-in or an over-the-air update). warn, not log:
  // release builds strip console.log, and this is what support checks in logcat.
  useEffect(() => {
    if (!Updates.isEnabled) return;
    console.warn(
      `[ota] running ${Updates.isEmbeddedLaunch ? 'built-in code' : 'update'} ${Updates.updateId ?? ''} (runtime ${Updates.runtimeVersion ?? '?'})`
    );
  }, []);

  const applyUpdate = useCallback(async () => {
    // isEnabled is false in Expo Go, in dev builds, and in any release built
    // without EXPO_UPDATE_URL. reloadAsync throws in those cases.
    if (!Updates.isEnabled) {
      console.warn('[ota] updates not enabled in this build; ignoring apply');
      return;
    }
    if (isCriticalFlowActive()) {
      console.warn('[ota] refusing to restart: critical flow in progress');
      return;
    }

    setIsApplying(true);
    try {
      // Does not return on success — the runtime restarts.
      await Updates.reloadAsync();
    } catch (error) {
      console.error('[ota] failed to apply update', error);
      if (mounted.current) setIsApplying(false);
    }
  }, []);

  const checkNow = useCallback(async () => {
    if (!Updates.isEnabled) return;

    lastCheckedAt.current = Date.now();
    try {
      const result = await Updates.checkForUpdateAsync();
      if (result.isAvailable) {
        await Updates.fetchUpdateAsync();
      }
    } catch (error) {
      // Not user-facing. expo-updates treats a failed check as "keep running what
      // you have", so the app stays on the working bundle.
      console.warn('[ota] update check failed', error);
    }
  }, []);

  /** Run the policy and either restart, surface the banner, or do nothing. */
  const evaluate = useCallback(
    (isForegroundTransition: boolean, backgroundedForMs: number) => {
      const decision = decideUpdateAction({
        policy: OTA_APPLY_POLICY,
        isUpdatePending,
        isCriticalFlowActive: isCriticalFlowActive(),
        isForegroundTransition,
        backgroundedForMs,
        minBackgroundMsForSilentApply: MIN_BACKGROUND_MS_FOR_SILENT_APPLY,
      });

      if (decision.action === 'apply') {
        console.log(`[ota] applying update silently: ${decision.reason}`);
        void applyUpdate();
        return;
      }

      setShouldPrompt(decision.action === 'prompt');
    },
    [isUpdatePending, applyUpdate]
  );

  // React to an update finishing download while the app is open.
  useEffect(() => {
    evaluate(false, 0);
  }, [evaluate]);

  // 1. Instant trigger. The websocket is already open for a foreground user, so a
  //    publish reaches them in about a second rather than at the next poll.
  useEffect(() => {
    if (!Updates.isEnabled) return;

    const channel = supabase
      .channel(OTA_CHANNEL)
      .on('broadcast', { event: OTA_EVENT }, (payload) => {
        console.log('[ota] update announced over realtime', payload?.payload ?? {});
        void checkNow();
      })
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [checkNow]);

  // 2. Foreground handling: check for anything missed while backgrounded, and let
  //    the policy decide whether returning is a good moment to restart.
  useEffect(() => {
    if (!Updates.isEnabled) return;

    const onChange = (state: AppStateStatus) => {
      if (state === 'background' || state === 'inactive') {
        // Only record the first transition, so inactive -> background does not
        // reset the clock.
        if (backgroundedAt.current === null) backgroundedAt.current = Date.now();
        return;
      }

      if (state !== 'active') return;

      const awayFor = backgroundedAt.current ? Date.now() - backgroundedAt.current : 0;
      backgroundedAt.current = null;

      // An update already downloaded before they left: returning is exactly the
      // invisible moment we want.
      evaluate(true, awayFor);

      if (isCriticalFlowActive()) return;
      if (Date.now() - lastCheckedAt.current < FOREGROUND_CHECK_INTERVAL_MS) return;
      void checkNow();
    };

    const subscription = AppState.addEventListener('change', onChange);
    return () => subscription.remove();
  }, [checkNow, evaluate]);

  return {
    shouldPrompt: shouldPrompt && Updates.isEnabled && isUpdatePending && !isApplying,
    isBusy: isChecking || isDownloading || isApplying,
    applyUpdate,
    checkNow,
    error: checkError ?? downloadError,
  };
}

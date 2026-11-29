/**
 * When to apply a downloaded over-the-air update.
 *
 * Pure so it can be tested without a React Native runtime. This is where the
 * tradeoff between "users get fixes fast" and "users do not lose work" is decided,
 * so it is worth being explicit rather than scattering conditions through effects.
 *
 * The unavoidable constraint: applying an update means restarting the JS runtime.
 * There is no way to swap a Hermes bundle in a live app. So the goal is not to
 * avoid the restart, it is to make the user never notice it — which means
 * restarting at a moment when they are not looking at the app.
 */

export type OtaApplyPolicy =
  /** Never restart on its own. Always ask. Safest, slowest. */
  | 'prompt'
  /**
   * Restart silently when the user returns after being away, otherwise ask.
   * The default: mobile users background apps constantly, so in practice a fix
   * lands within a minute or two without the user ever seeing a prompt, while
   * someone mid-task is never interrupted.
   */
  | 'auto-on-foreground'
  /**
   * Restart as soon as an update is downloaded, even mid-session.
   * Closest to a web page reloading under you — and just as jarring. Only sensible
   * for an emergency fix where a broken app is worse than a lost keystroke.
   */
  | 'immediate';

export type OtaDecisionInput = {
  policy: OtaApplyPolicy;
  /** A downloaded update is waiting for a restart. */
  isUpdatePending: boolean;
  /** Checkout, payment, or anything else that must not be interrupted. */
  isCriticalFlowActive: boolean;
  /** Whether this decision is being made as the app returns to the foreground. */
  isForegroundTransition: boolean;
  /** How long the app spent in the background, in ms. Zero if not applicable. */
  backgroundedForMs: number;
  /**
   * Minimum time away before a silent restart is considered invisible.
   *
   * A quick app switch (checking a notification, copying an OTP) should not trigger
   * a restart, because the user is still mentally mid-task and would see the splash
   * screen as a glitch. A longer absence means they have moved on and a fresh start
   * reads as normal app behaviour.
   */
  minBackgroundMsForSilentApply: number;
};

export type OtaDecision =
  /** Restart now, without asking. */
  | { action: 'apply'; reason: string }
  /** Show the banner and let the user choose. */
  | { action: 'prompt'; reason: string }
  /** Do nothing at all — not even show the banner. */
  | { action: 'wait'; reason: string };

export function decideUpdateAction(input: OtaDecisionInput): OtaDecision {
  if (!input.isUpdatePending) {
    return { action: 'wait', reason: 'no update downloaded' };
  }

  // Highest precedence, and deliberately checked before policy. Even the
  // 'immediate' policy must not restart during a payment: losing a keystroke is an
  // annoyance, restarting between charging a card and recording the order is a
  // money problem.
  if (input.isCriticalFlowActive) {
    return { action: 'wait', reason: 'critical flow in progress' };
  }

  if (input.policy === 'immediate') {
    return { action: 'apply', reason: 'policy is immediate' };
  }

  if (input.policy === 'prompt') {
    return { action: 'prompt', reason: 'policy is prompt' };
  }

  // auto-on-foreground
  if (input.isForegroundTransition) {
    if (input.backgroundedForMs >= input.minBackgroundMsForSilentApply) {
      return {
        action: 'apply',
        reason: `returned after ${Math.round(input.backgroundedForMs / 1000)}s away`,
      };
    }
    // Brief switch away. Restarting here would look like a crash, so fall through
    // to asking instead.
    return { action: 'prompt', reason: 'away too briefly for a silent restart' };
  }

  // Update arrived while the user is actively using the app. Their call.
  return { action: 'prompt', reason: 'update arrived mid-session' };
}

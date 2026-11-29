// Tests for the OTA apply policy.
//
// Run with: node --test hooks/otaPolicy.test.mjs
//
// This logic decides whether the app restarts under a user without asking, so the
// cases that matter most are the ones where it must NOT: during a payment, and
// during a brief app switch.
//
// Imports the compiled-equivalent source directly. otaPolicy.ts is pure TypeScript
// with only type-level syntax, so it is stripped to valid JS by Node's type
// stripping. Kept as a separate node:test file rather than Jest because the OTA
// suites run before Jest in `npm run verify` and must not depend on the RN preset.

import test from 'node:test';
import assert from 'node:assert/strict';

import { decideUpdateAction } from './otaPolicy.ts';

const base = {
  policy: 'auto-on-foreground',
  isUpdatePending: true,
  isCriticalFlowActive: false,
  isForegroundTransition: false,
  backgroundedForMs: 0,
  minBackgroundMsForSilentApply: 10_000,
};

test('does nothing when no update is downloaded', () => {
  const d = decideUpdateAction({ ...base, isUpdatePending: false });
  assert.equal(d.action, 'wait');
});

test('never applies during a critical flow, whatever the policy', () => {
  // The money case. A restart between charging and recording the order is far worse
  // than any delay in shipping a fix.
  for (const policy of ['prompt', 'auto-on-foreground', 'immediate']) {
    const d = decideUpdateAction({
      ...base,
      policy,
      isCriticalFlowActive: true,
      isForegroundTransition: true,
      backgroundedForMs: 600_000,
    });
    assert.equal(d.action, 'wait', `policy ${policy} must not apply during checkout`);
    assert.match(d.reason, /critical flow/);
  }
});

test('critical flow suppresses even the prompt', () => {
  // Not just "do not restart" — do not offer, either. A Restart button visible
  // during payment is an invitation to break something.
  const d = decideUpdateAction({ ...base, isCriticalFlowActive: true });
  assert.notEqual(d.action, 'prompt');
});

test('immediate policy applies mid-session', () => {
  const d = decideUpdateAction({ ...base, policy: 'immediate' });
  assert.equal(d.action, 'apply');
});

test('prompt policy never applies on its own', () => {
  const d = decideUpdateAction({
    ...base,
    policy: 'prompt',
    isForegroundTransition: true,
    backgroundedForMs: 999_999,
  });
  assert.equal(d.action, 'prompt');
});

test('auto-on-foreground applies silently after a long absence', () => {
  const d = decideUpdateAction({
    ...base,
    isForegroundTransition: true,
    backgroundedForMs: 60_000,
  });
  assert.equal(d.action, 'apply');
  assert.match(d.reason, /returned after 60s away/);
});

test('auto-on-foreground applies exactly at the threshold', () => {
  const d = decideUpdateAction({
    ...base,
    isForegroundTransition: true,
    backgroundedForMs: 10_000,
  });
  assert.equal(d.action, 'apply');
});

test('auto-on-foreground prompts after only a brief switch away', () => {
  // Copying an OTP or glancing at a notification. Restarting here would read as a
  // crash, not an update.
  const d = decideUpdateAction({
    ...base,
    isForegroundTransition: true,
    backgroundedForMs: 1_500,
  });
  assert.equal(d.action, 'prompt');
  assert.match(d.reason, /too briefly/);
});

test('auto-on-foreground prompts when an update arrives mid-session', () => {
  const d = decideUpdateAction({ ...base, isForegroundTransition: false });
  assert.equal(d.action, 'prompt');
  assert.match(d.reason, /mid-session/);
});

test('critical flow takes precedence over a long absence', () => {
  // Ordering check: a user could background the app during checkout (to open a
  // banking app for UPI) and return minutes later. That is precisely when a silent
  // restart would be most damaging.
  const d = decideUpdateAction({
    ...base,
    isCriticalFlowActive: true,
    isForegroundTransition: true,
    backgroundedForMs: 300_000,
  });
  assert.equal(d.action, 'wait');
});

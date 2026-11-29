import test from 'node:test';
import assert from 'node:assert/strict';

import {
  manifestDigest,
  approvalMac,
  verifyApproval,
  buildApproval,
} from './approval.mjs';

const SECRET = 'approval-secret-under-test';
const PLATFORM = 'android';
const RUNTIME = '1.0.0';

const manifest = {
  id: '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0',
  createdAt: '2026-09-01T00:00:00.000Z',
  runtimeVersion: RUNTIME,
  launchAsset: { key: 'bundle', contentType: 'application/javascript' },
  assets: [],
};

const bodyFor = (m) => JSON.stringify(m);

test('a freshly built approval verifies against the bytes it was built from', () => {
  const body = bodyFor(manifest);
  const approval = buildApproval({
    secret: SECRET,
    updateId: manifest.id,
    body,
    platform: PLATFORM,
    runtimeVersion: RUNTIME,
    approvedBy: 'release-manager',
  });

  assert.deepEqual(
    verifyApproval({
      approval,
      body,
      updateId: manifest.id,
      platform: PLATFORM,
      runtimeVersion: RUNTIME,
      secret: SECRET,
    }),
    { ok: true }
  );
});

test('changing one byte of the manifest after approval invalidates it', () => {
  // This is the publisher-compromise case: approve a good build, then swap the
  // content that actually gets served.
  const body = bodyFor(manifest);
  const approval = buildApproval({
    secret: SECRET,
    updateId: manifest.id,
    body,
    platform: PLATFORM,
    runtimeVersion: RUNTIME,
  });

  const tampered = bodyFor({ ...manifest, extra: { expoClient: 'evil' } });

  const result = verifyApproval({
    approval,
    body: tampered,
    updateId: manifest.id,
    platform: PLATFORM,
    runtimeVersion: RUNTIME,
    secret: SECRET,
  });

  assert.equal(result.ok, false);
  assert.match(result.reason, /does not match what was approved/);
});

test('an approval cannot be forged without the secret', () => {
  const body = bodyFor(manifest);
  const forged = buildApproval({
    secret: 'not-the-real-secret',
    updateId: manifest.id,
    body,
    platform: PLATFORM,
    runtimeVersion: RUNTIME,
  });

  const result = verifyApproval({
    approval: forged,
    body,
    updateId: manifest.id,
    platform: PLATFORM,
    runtimeVersion: RUNTIME,
    secret: SECRET,
  });

  assert.equal(result.ok, false);
  assert.match(result.reason, /mac does not verify/);
});

test('an approval for a different update does not validate this one', () => {
  const body = bodyFor(manifest);
  const approval = buildApproval({
    secret: SECRET,
    updateId: manifest.id,
    body,
    platform: PLATFORM,
    runtimeVersion: RUNTIME,
  });

  const result = verifyApproval({
    approval,
    body,
    updateId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    platform: PLATFORM,
    runtimeVersion: RUNTIME,
    secret: SECRET,
  });

  assert.equal(result.ok, false);
  assert.match(result.reason, /is for update/);
});

test('an approval cannot be replayed onto another platform or runtime version', () => {
  const body = bodyFor(manifest);
  const approval = buildApproval({
    secret: SECRET,
    updateId: manifest.id,
    body,
    platform: PLATFORM,
    runtimeVersion: RUNTIME,
  });

  for (const target of [
    { platform: 'ios', runtimeVersion: RUNTIME },
    { platform: PLATFORM, runtimeVersion: '2.0.0' },
  ]) {
    const result = verifyApproval({
      approval,
      body,
      updateId: manifest.id,
      secret: SECRET,
      ...target,
    });
    assert.equal(result.ok, false, `expected rejection for ${JSON.stringify(target)}`);
    assert.match(result.reason, /mac does not verify/);
  }
});

test('a missing approval is a refusal, not a pass', () => {
  const body = bodyFor(manifest);
  for (const approval of [null, undefined, {}, { updateId: manifest.id }]) {
    const result = verifyApproval({
      approval,
      body,
      updateId: manifest.id,
      platform: PLATFORM,
      runtimeVersion: RUNTIME,
      secret: SECRET,
    });
    assert.equal(result.ok, false);
  }
});

test('an unconfigured server secret refuses rather than skipping the check', () => {
  const body = bodyFor(manifest);
  const approval = buildApproval({
    secret: SECRET,
    updateId: manifest.id,
    body,
    platform: PLATFORM,
    runtimeVersion: RUNTIME,
  });

  const result = verifyApproval({
    approval,
    body,
    updateId: manifest.id,
    platform: PLATFORM,
    runtimeVersion: RUNTIME,
    secret: '',
  });

  assert.equal(result.ok, false);
  assert.match(result.reason, /no approval secret/);
});

test('manifestDigest and approvalMac are deterministic', () => {
  const body = bodyFor(manifest);
  assert.equal(manifestDigest(body), manifestDigest(body));
  const args = {
    secret: SECRET,
    updateId: manifest.id,
    digest: manifestDigest(body),
    platform: PLATFORM,
    runtimeVersion: RUNTIME,
  };
  assert.equal(approvalMac(args), approvalMac(args));
});

test('approvalMac refuses to operate without a secret', () => {
  assert.throws(
    () =>
      approvalMac({
        secret: '',
        updateId: manifest.id,
        digest: 'abc',
        platform: PLATFORM,
        runtimeVersion: RUNTIME,
      }),
    /requires a secret/
  );
});

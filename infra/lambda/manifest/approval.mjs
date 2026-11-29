// Release approval: separates "who may publish" from "who may sign".
//
// THE PROBLEM THIS SOLVES
// -----------------------
// Code signing is supposed to prove that an update came from us. But the manifest
// Lambda signs whatever bytes it finds in `latest.json`, and `latest.json` is
// written by the publisher. So the signature only ever attested to "the publisher
// put this here" — which is not a property worth a private key. Anyone who
// obtained the publisher's credentials could write a malicious manifest and then
// ask our own signing service to sign it, producing an update that every
// installed client would accept as authentic.
//
// The fix is an approval that the publisher cannot forge. A published manifest is
// accompanied by an approval object carrying a MAC over the manifest's digest,
// computed with a secret that the publish role has no access to. The Lambda
// verifies that MAC before it will sign anything. Publishing and approving are now
// two different capabilities, and compromising one is not enough.
//
// Why a MAC and not a second asymmetric signature: the verifier here is our own
// Lambda, not an untrusted client, so a shared secret held by exactly two
// principals (approver writes, Lambda reads) is sufficient and much simpler to
// operate. The client-facing signature remains the RSA one.
//
// No AWS imports, so this is unit-testable outside Lambda. See approval.test.mjs.

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/** Digest of the exact bytes that will be signed and transmitted. */
export function manifestDigest(body) {
  return createHash('sha256').update(body, 'utf8').digest('hex');
}

/**
 * The MAC an approver produces and the Lambda checks.
 *
 * Binds the update id as well as the digest: without it, an approval for one
 * runtime version could be moved to another where the same bytes are valid.
 */
export function approvalMac({ secret, updateId, digest, platform, runtimeVersion }) {
  if (!secret) throw new Error('approvalMac requires a secret');
  return createHmac('sha256', secret)
    .update([platform, runtimeVersion, updateId, digest].join('\n'), 'utf8')
    .digest('hex');
}

function macMatches(a, b) {
  const encoder = new TextEncoder();
  const left = encoder.encode(String(a));
  const right = encoder.encode(String(b));
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * Verify an approval object against the bytes about to be signed.
 *
 * Returns `{ ok: true }` or `{ ok: false, reason }`. Never throws on bad input:
 * the caller turns a failure into "no update available", and an exception here
 * would instead surface as a 500 on the app's launch path.
 */
export function verifyApproval({
  approval,
  body,
  updateId,
  platform,
  runtimeVersion,
  secret,
}) {
  if (!secret) {
    return { ok: false, reason: 'no approval secret is configured on the server' };
  }
  if (!approval || typeof approval !== 'object') {
    return { ok: false, reason: 'no approval object was found for this update' };
  }
  if (typeof approval.mac !== 'string' || approval.mac.length === 0) {
    return { ok: false, reason: 'approval is missing its mac' };
  }

  // The approval must name the update it approves. An approval for a previous
  // update must not validate the current one.
  if (approval.updateId !== updateId) {
    return {
      ok: false,
      reason: `approval is for update ${approval.updateId}, not ${updateId}`,
    };
  }

  const digest = manifestDigest(body);
  if (approval.manifestSha256 !== digest) {
    // The published bytes changed after approval.
    return { ok: false, reason: 'published content does not match what was approved' };
  }

  const expected = approvalMac({ secret, updateId, digest, platform, runtimeVersion });
  if (!macMatches(approval.mac, expected)) {
    return { ok: false, reason: 'approval mac does not verify' };
  }

  return { ok: true };
}

/** Shape written to S3 by scripts/approve-update.mjs. */
export function buildApproval({
  secret,
  updateId,
  body,
  platform,
  runtimeVersion,
  approvedBy,
}) {
  const digest = manifestDigest(body);
  return {
    updateId,
    platform,
    runtimeVersion,
    manifestSha256: digest,
    approvedAt: new Date().toISOString(),
    ...(approvedBy ? { approvedBy } : {}),
    mac: approvalMac({ secret, updateId, digest, platform, runtimeVersion }),
  };
}

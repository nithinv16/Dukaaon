#!/usr/bin/env node
/**
 * Approve a published OTA update so the manifest endpoint is willing to sign it.
 *
 * WHY THIS EXISTS
 * ---------------
 * Publishing and approving are deliberately two different capabilities. The
 * publish role writes bundles and `latest.json`; it cannot approve. This script
 * needs the release-approval secret, which the publish role does not have. That
 * way, stealing publish credentials is not enough to get malicious JavaScript
 * signed by our key and accepted by every installed client.
 *
 * Run it after `npm run ota:publish`, from a machine that can read the approval
 * secret. Until it runs, clients simply see "no update available" and keep the
 * bundle they already have.
 *
 * Usage:
 *   node scripts/approve-update.mjs --platform android
 *   node scripts/approve-update.mjs --platform android --rollback
 *   node scripts/approve-update.mjs --platform android --dry-run
 *
 * Required environment:
 *   OTA_BUCKET                  S3 bucket (terraform output updates_bucket)
 *   OTA_APPROVAL_SECRET_ID      Secrets Manager id (terraform output
 *                               release_approval_secret_name), OR
 *   OTA_APPROVAL_SECRET         the secret value directly, for a local check
 *
 * Optional:
 *   OTA_RUNTIME_VERSION         defaults to the fingerprint of the current tree,
 *                               matching what publish-update.mjs computed
 *   OTA_APPROVED_BY             recorded in the approval for the audit trail
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildApproval, manifestDigest } from '../infra/lambda/manifest/approval.mjs';

function parseArgs(argv) {
  const args = {
    platform: 'android',
    rollback: false,
    dryRun: false,
    runtimeVersion: process.env.OTA_RUNTIME_VERSION || null,
  };

  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--platform') args.platform = argv[++i];
    else if (arg === '--runtime-version') args.runtimeVersion = argv[++i];
    else if (arg === '--rollback') args.rollback = true;
    else if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
    else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(1);
    }
  }

  if (!['android', 'ios'].includes(args.platform)) {
    console.error(`--platform must be android or ios, got: ${args.platform}`);
    process.exit(1);
  }

  return args;
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    console.error(`\n${name} is not set. See the header of this script.\n`);
    process.exit(1);
  }
  return value;
}

function aws(args, { capture = true } = {}) {
  return execFileSync('aws', args, {
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    maxBuffer: 32 * 1024 * 1024,
  });
}

/**
 * The approval secret. Read from Secrets Manager by default so the value never
 * has to sit in a shell history or a CI variable.
 */
function loadApprovalSecret() {
  if (process.env.OTA_APPROVAL_SECRET) return process.env.OTA_APPROVAL_SECRET.trim();

  const secretId = requireEnv('OTA_APPROVAL_SECRET_ID');
  const raw = aws([
    'secretsmanager',
    'get-secret-value',
    '--secret-id',
    secretId,
    '--query',
    'SecretString',
    '--output',
    'text',
  ]);

  const value = raw.trim();
  if (!value) {
    console.error(`\nSecret ${secretId} is empty. Store the approval secret in it first.\n`);
    process.exit(1);
  }
  return value;
}

function resolveRuntimeVersion(explicit) {
  if (explicit) return explicit;
  // Same source publish-update.mjs uses, so the two agree without being told.
  const output = execFileSync('npx', ['expo-updates', 'fingerprint:generate'], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  const parsed = JSON.parse(output);
  if (!parsed?.hash) {
    throw new Error('Could not determine the runtime version fingerprint.');
  }
  return parsed.hash;
}

function getObjectText(bucket, key) {
  const dir = mkdtempSync(join(tmpdir(), 'ota-approve-'));
  const localPath = join(dir, 'object.json');
  try {
    aws(['s3api', 'get-object', '--bucket', bucket, '--key', key, localPath]);
    return readFileSync(localPath, 'utf8');
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function putJson(bucket, key, body, dryRun) {
  const dir = mkdtempSync(join(tmpdir(), 'ota-approve-'));
  const localPath = join(dir, 'approval.json');
  try {
    writeFileSync(localPath, body);
    if (!dryRun) {
      aws([
        's3api',
        'put-object',
        '--bucket',
        bucket,
        '--key',
        key,
        '--body',
        localPath,
        '--content-type',
        'application/json',
        '--cache-control',
        'no-cache',
      ]);
    }
    console.log(`   ${dryRun ? 'would write' : 'wrote'}       s3://${bucket}/${key}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function main() {
  const args = parseArgs(process.argv);

  if (args.help) {
    console.log(readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0]);
    return;
  }

  const bucket = requireEnv('OTA_BUCKET');
  const secret = loadApprovalSecret();
  const runtimeVersion = resolveRuntimeVersion(args.runtimeVersion);
  const prefix = `runtime/${args.platform}/${runtimeVersion}`;

  console.log(`\nApproving ${args.rollback ? 'rollback' : 'update'} for ${args.platform} @ ${runtimeVersion}\n`);

  if (args.rollback) {
    const rollbackText = getObjectText(bucket, `${prefix}/rollback.json`);
    if (rollbackText === null) {
      console.error(
        `No rollback marker at s3://${bucket}/${prefix}/rollback.json.\n` +
          'Publish one first with: npm run ota:rollback\n'
      );
      process.exit(1);
    }

    const approval = buildApproval({
      secret,
      updateId: 'rollBackToEmbedded',
      body: rollbackText,
      platform: args.platform,
      runtimeVersion,
      approvedBy: process.env.OTA_APPROVED_BY,
    });

    putJson(bucket, `${prefix}/rollback.approval.json`, JSON.stringify(approval), args.dryRun);
    console.log('\nRollback approved. Clients will now be told to run their embedded bundle.\n');
    return;
  }

  const manifestText = getObjectText(bucket, `${prefix}/latest.json`);
  if (manifestText === null) {
    console.error(
      `No manifest at s3://${bucket}/${prefix}/latest.json.\n` +
        'Publish one first with: npm run ota:publish\n'
    );
    process.exit(1);
  }

  let manifest;
  try {
    manifest = JSON.parse(manifestText);
  } catch (error) {
    console.error(`latest.json is not valid JSON: ${error.message}`);
    process.exit(1);
  }

  if (!manifest?.id) {
    console.error('latest.json has no id, so there is nothing to bind an approval to.');
    process.exit(1);
  }

  // The digest is taken over the bytes as stored. The Lambda re-serializes the
  // parsed object before signing, so verify the two agree here rather than
  // discovering a mismatch as a silent "no update available" in production.
  const reserialized = JSON.stringify(manifest);
  if (manifestDigest(reserialized) !== manifestDigest(manifestText)) {
    console.error(
      '\nlatest.json is not in the canonical form the manifest endpoint will serve.\n' +
        'Re-publish with the current scripts/publish-update.mjs and approve again.\n'
    );
    process.exit(1);
  }

  const approval = buildApproval({
    secret,
    updateId: manifest.id,
    body: reserialized,
    platform: args.platform,
    runtimeVersion,
    approvedBy: process.env.OTA_APPROVED_BY,
  });

  console.log(`   update id        ${manifest.id}`);
  console.log(`   manifest sha256  ${approval.manifestSha256}`);

  putJson(bucket, `${prefix}/latest.approval.json`, JSON.stringify(approval), args.dryRun);

  console.log(
    `\n${args.dryRun ? 'Dry run complete.' : 'Approved.'} The manifest endpoint will now sign this update.\n`
  );
}

try {
  main();
} catch (error) {
  console.error(`\nApproval failed: ${error.message}\n`);
  process.exit(1);
}

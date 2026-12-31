'use strict';

const { createPublicKey, sign, verify } = require('node:crypto');
const fs = require('node:fs');

const REQUIRED_PUBLIC_LAUNCH_GATES = ['F01', 'F02', 'F03', 'F04', 'F05', 'F06', 'F07', 'F08', 'F09', 'F10', 'F11', 'F12', 'F13'];
// Intentionally unset until an independently controlled production release key is approved and pinned in source.
const TRUSTED_PUBLIC_KEY_FINGERPRINT = '';
const releasePattern = /^[A-Za-z0-9][A-Za-z0-9._/-]{2,127}$/;
const placeholderReference = /^(?:none|pending|tbd|n\/a)$/i;
const MAX_APPROVAL_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000;

function canonicalPayload(approval) {
  return JSON.stringify({
    version: approval.version,
    release: approval.release,
    approvedBy: approval.approvedBy,
    approvedAt: approval.approvedAt,
    expiresAt: approval.expiresAt,
    evidence: Object.fromEntries(REQUIRED_PUBLIC_LAUNCH_GATES.map(id => {
      const gate = approval.evidence[id];
      return [id, { status: gate.status, reference: gate.reference, approvedBy: gate.approvedBy, approvedAt: gate.approvedAt }];
    })),
  });
}

function validateContents(approval, release, now = Date.now()) {
  if (!approval || typeof approval !== 'object' || Array.isArray(approval)
      || approval.version !== 1 || approval.release !== release || !releasePattern.test(release)
      || typeof approval.approvedBy !== 'string' || !approval.approvedBy.trim() || approval.approvedBy.length > 200
      || typeof approval.approvedAt !== 'string' || typeof approval.expiresAt !== 'string'
      || !approval.evidence || typeof approval.evidence !== 'object' || Array.isArray(approval.evidence)) return false;
  const approvedAt = new Date(approval.approvedAt);
  const expiresAt = new Date(approval.expiresAt);
  if (!Number.isFinite(approvedAt.getTime()) || approvedAt.toISOString() !== approval.approvedAt || approvedAt.getTime() > now
      || !Number.isFinite(expiresAt.getTime()) || expiresAt.toISOString() !== approval.expiresAt
      || expiresAt <= approvedAt || expiresAt.getTime() - approvedAt.getTime() > MAX_APPROVAL_LIFETIME_MS || expiresAt.getTime() <= now) return false;
  if (Object.keys(approval.evidence).sort().join(',') !== [...REQUIRED_PUBLIC_LAUNCH_GATES].sort().join(',')) return false;
  for (const id of REQUIRED_PUBLIC_LAUNCH_GATES) {
    const gate = approval.evidence[id];
    if (!gate || gate.status !== 'approved' || typeof gate.reference !== 'string' || !gate.reference.trim()
        || gate.reference.length > 500 || placeholderReference.test(gate.reference.trim())
        || typeof gate.approvedBy !== 'string' || !gate.approvedBy.trim() || gate.approvedBy.length > 200
        || typeof gate.approvedAt !== 'string') return false;
    const gateDate = new Date(gate.approvedAt);
    if (!Number.isFinite(gateDate.getTime()) || gateDate.toISOString() !== gate.approvedAt || gateDate > approvedAt) return false;
  }
  return true;
}

function readLaunchApproval(env = process.env, now = Date.now()) {
  const release = env.ECOCOIN_PUBLIC_LAUNCH_APPROVAL?.trim();
  const publicKeyPem = process.env.NODE_ENV === 'test' ? env.ECOCOIN_TEST_LAUNCH_APPROVAL_PUBLIC_KEY : env.ECOCOIN_LAUNCH_APPROVAL_PUBLIC_KEY;
  const manifestText = env.ECOCOIN_PUBLIC_LAUNCH_EVIDENCE;
  if (!release || !publicKeyPem || !manifestText || manifestText.length > 32 * 1024) return null;
  try {
    const approval = JSON.parse(env.ECOCOIN_PUBLIC_LAUNCH_EVIDENCE);
    if (!validateContents(approval, release, now) || typeof approval.signature !== 'string') return null;
    const signature = Buffer.from(approval.signature, 'base64url');
    if (signature.length !== 64 || signature.toString('base64url') !== approval.signature) return null;
    const publicKey = createPublicKey(publicKeyPem);
    if (publicKey.asymmetricKeyType !== 'ed25519') return null;
    if (process.env.NODE_ENV !== 'test') {
      if (!/^[a-f0-9]{64}$/.test(TRUSTED_PUBLIC_KEY_FINGERPRINT)) return null;
      const fingerprint = require('node:crypto').createHash('sha256').update(publicKey.export({ format: 'der', type: 'spki' })).digest('hex');
      if (fingerprint !== TRUSTED_PUBLIC_KEY_FINGERPRINT) return null;
    }
    return verify(null, Buffer.from(canonicalPayload(approval)), publicKey, signature) ? approval : null;
  } catch {
    return null;
  }
}

function signLaunchApproval(approval, privateKeyPem, now = Date.now()) {
  if (!validateContents(approval, approval?.release, now)) throw new Error('Launch approval is incomplete, expired, or malformed');
  const privateKey = require('node:crypto').createPrivateKey(privateKeyPem);
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('Launch approval signing key must use Ed25519');
  return { ...approval, signature: sign(null, Buffer.from(canonicalPayload(approval)), privateKey).toString('base64url') };
}

function publicLaunchApprovalConfigured(env = process.env) {
  return readLaunchApproval(env) !== null;
}

function signLaunchApprovalFile(inputPath, outputPath, privateKeyPath) {
  const approval = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
  const privateKeyPem = fs.readFileSync(privateKeyPath, 'utf8');
  const signed = signLaunchApproval(approval, privateKeyPem);
  const descriptor = fs.openSync(outputPath, 'wx', 0o600);
  try { fs.writeFileSync(descriptor, `${JSON.stringify(signed, null, 2)}\n`); }
  finally { fs.closeSync(descriptor); }
}

if (require.main === module) {
  const [inputPath, outputPath] = process.argv.slice(2);
  const privateKeyPath = process.env.ECOCOIN_LAUNCH_APPROVAL_SIGNING_KEY_FILE;
  if (!inputPath || !outputPath || process.argv.length !== 4 || !privateKeyPath) {
    console.error('Set ECOCOIN_LAUNCH_APPROVAL_SIGNING_KEY_FILE and run: npm run ops:sign-launch-approval -- <unsigned-evidence.json> <signed-manifest.json>');
    process.exitCode = 2;
  } else {
    try {
      signLaunchApprovalFile(inputPath, outputPath, privateKeyPath);
      console.log('Signed launch approval manifest created. Keep the private key and evidence inputs outside the application deployment.');
    } catch (error) {
      console.error(error instanceof Error ? error.message : 'Could not sign launch approval');
      process.exitCode = 1;
    }
  }
}

module.exports = { REQUIRED_PUBLIC_LAUNCH_GATES, readLaunchApproval, publicLaunchApprovalConfigured, signLaunchApproval, signLaunchApprovalFile };

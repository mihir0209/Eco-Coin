import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { it, expect } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { REQUIRED_PUBLIC_LAUNCH_GATES, signLaunchApproval, type LaunchApprovalGate } from '@/scripts/launch-approval.js';

const execute = promisify(execFile);

it('blocks public mode unless privacy, delivery, issuance and funding settings are explicitly configured', async () => {
  await expect(execute(process.execPath, ['scripts/launch-gate.js'], {
    env: { ...process.env, ECOCOIN_ACCESS_MODE: 'public_pilot', MONGODB_URI: 'mongodb://localhost/test', ATTESTATION_SECRET: 'x'.repeat(32), ECOCOIN_ORIGIN: 'https://example.test' },
  })).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('ECOCOIN_PUBLIC_VALUE_ISSUANCE') });
});

it('passes only configuration checks and says external launch evidence remains separate', async () => {
  const keys = generateKeyPairSync('ed25519');
  const privateKey = keys.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  const publicKey = keys.publicKey.export({ format: 'pem', type: 'spki' }).toString();
  const approvedAt = new Date(Date.now() - 1000).toISOString();
  const evidence = Object.fromEntries(REQUIRED_PUBLIC_LAUNCH_GATES.map(gate => [gate, { status: 'approved' as const, reference: `test/${gate}/fixture`, approvedBy: 'test only', approvedAt }])) as Record<string, LaunchApprovalGate>;
  const approval = signLaunchApproval({ version: 1, release: 'launch-gate-fixture-2026-12-31', approvedBy: 'test only', approvedAt, expiresAt: new Date(Date.now() + 60_000).toISOString(), evidence }, privateKey);
  const result = await execute(process.execPath, ['scripts/launch-gate.js'], {
    env: {
      ...process.env,
      ECOCOIN_ACCESS_MODE: 'public_pilot',
      ECOCOIN_PUBLIC_LAUNCH_APPROVAL: approval.release,
      ECOCOIN_PUBLIC_LAUNCH_EVIDENCE: JSON.stringify(approval),
      ECOCOIN_TEST_LAUNCH_APPROVAL_PUBLIC_KEY: publicKey,
      ECOCOIN_LAUNCH_APPROVAL_PUBLIC_KEY: publicKey,
      ECOCOIN_PILOT_FULFILLER_ID: 'aaaaaaaaaaaaaaaaaaaaaaaa',
      ECOCOIN_PILOT_RECYCLER_ID: 'aaaaaaaaaaaaaaaaaaaaaaaa',
      MONGODB_URI: 'mongodb://localhost/ecocoin?replicaSet=test',
      ATTESTATION_SECRET: 'x'.repeat(32),
      ECOCOIN_ORIGIN: 'https://example.test',
      ECOCOIN_PUBLIC_VALUE_ISSUANCE: 'enabled',
      ECOCOIN_FUNDED_FULFILLMENT: 'enabled',
      ECOCOIN_INVITATION_REGISTRATION: 'enabled',
      ECOCOIN_EMAIL_DELIVERY_URL: 'https://email.example.test/send',
      ECOCOIN_EMAIL_DELIVERY_TOKEN: 'private-test-token',
      ECOCOIN_REGISTRATION_PRIVACY_ACCEPTANCE: 'required',
      ECOCOIN_ABUSE_CONTACT: 'abuse@example.test',
    },
  });
  expect(result.stdout).toContain('External evidence');
  expect(result.stdout).not.toContain('private-test-token');
});

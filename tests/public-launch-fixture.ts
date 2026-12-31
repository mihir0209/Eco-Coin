import { generateKeyPairSync } from 'node:crypto';
import { REQUIRED_PUBLIC_LAUNCH_GATES, signLaunchApproval } from '@/scripts/launch-approval.js';

const keys = generateKeyPairSync('ed25519');
const privateKey = keys.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
const publicKey = keys.publicKey.export({ format: 'pem', type: 'spki' }).toString();

export function publicLaunchEnvironment(partnerId: string) {
  const approvedAt = new Date(Date.now() - 1000).toISOString();
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const evidence = Object.fromEntries(REQUIRED_PUBLIC_LAUNCH_GATES.map(gate => [gate, {
    status: 'approved' as const,
    reference: `fixture-only/${gate}/evidence`,
    approvedBy: 'test fixture',
    approvedAt,
  }]));
  const approval = signLaunchApproval({
    version: 1,
    release: 'test-public-launch-2026-12-31',
    approvedBy: 'test fixture',
    approvedAt,
    expiresAt,
    evidence,
  }, privateKey);
  return {
    ECOCOIN_PUBLIC_LAUNCH_APPROVAL: approval.release,
    ECOCOIN_PUBLIC_LAUNCH_EVIDENCE: JSON.stringify(approval),
    ECOCOIN_TEST_LAUNCH_APPROVAL_PUBLIC_KEY: publicKey,
    ECOCOIN_PILOT_RECYCLER_ID: partnerId,
    ECOCOIN_PILOT_FULFILLER_ID: partnerId,
  };
}

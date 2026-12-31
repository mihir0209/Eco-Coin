export type LaunchApprovalGate = { status: 'approved'; reference: string; approvedBy: string; approvedAt: string };
export type LaunchApproval = {
  version: 1;
  release: string;
  approvedBy: string;
  approvedAt: string;
  expiresAt: string;
  evidence: Record<string, LaunchApprovalGate>;
  signature: string;
};
export const REQUIRED_PUBLIC_LAUNCH_GATES: readonly string[];
export function readLaunchApproval(env?: NodeJS.ProcessEnv, now?: number): LaunchApproval | null;
export function publicLaunchApprovalConfigured(env?: NodeJS.ProcessEnv): boolean;
export function signLaunchApproval(approval: Omit<LaunchApproval, 'signature'>, privateKeyPem: string, now?: number): LaunchApproval;
export function signLaunchApprovalFile(inputPath: string, outputPath: string, privateKeyPath: string): void;

export type LifecyclePhysicalRecord = {
  id: string;
  status: 'missing' | 'blocked' | 'not_started' | 'submitted' | 'reviewed' | 'accepted';
  artifacts: Array<{ path: string; sha256: string; revision: string }>;
  recordedAt: string | null;
  owner: string | null;
  reviewerIds: string[];
};

export type LifecyclePhysicalGate = {
  id: string;
  requiredRecords: string[];
  prerequisiteGates: string[];
  status: 'blocked' | 'not_started' | 'passed';
  phase: 'pre-run' | 'test-run' | 'post-run';
};

export type LifecyclePhysicalManifest = {
  schemaVersion: number;
  classification: string;
  physicalClaimsAllowed: boolean;
  createdOn: string;
  records: LifecyclePhysicalRecord[];
  gates: LifecyclePhysicalGate[];
};

export type LifecyclePhysicalValidationOptions = {
  evidenceRoot?: string | null;
  trustedReviewerRegistryPath?: string | null;
};

export type LifecyclePhysicalValidationSummary = {
  physicalClaimsAllowed: false;
  requiredRecords: number;
  missingRecords: number;
  physicalGatesBlocked: number;
  physicalGatesNotStarted: number;
  physicalGatesPassed: number;
};

export function validateBlockedIntake(
  manifest: LifecyclePhysicalManifest,
  options?: LifecyclePhysicalValidationOptions,
): LifecyclePhysicalValidationSummary;

export function validatePhysicalEvidence(options?: LifecyclePhysicalValidationOptions & { filePath?: string }): LifecyclePhysicalValidationSummary;

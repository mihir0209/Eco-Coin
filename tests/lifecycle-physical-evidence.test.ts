import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { validateBlockedIntake, type LifecyclePhysicalManifest } from '../scripts/validate-lifecycle-physical-evidence.js';

const manifestPath = path.resolve(__dirname, '../docs/lifecycle-physical-evidence-manifest.json');
const sourceManifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as LifecyclePhysicalManifest;

function createEvidenceDirectory(): string {
  return mkdtempSync(path.join(tmpdir(), 'ecocoin-physical-evidence-'));
}

type TestTrustStore = {
  path: string;
  directory: string;
  repositoryRoot: string;
  privateKeys: Map<string, KeyObject>;
  validator: typeof import('../scripts/validate-lifecycle-physical-evidence.js');
};

function createTestTrustStore(): TestTrustStore {
  const reviewerIds = ['acceptance-reviewer', 'reviewer-1', 'reviewer-2'];
  const principalRecords = sourceManifest.records.map((record) => ({
    principalId: `owner-${record.id}`,
    aliases: [],
    organizationId: `owner-organization-${record.id}`,
  }));
  const principals = [
    ...principalRecords,
    { principalId: 'record-owner-reviewer-1', aliases: [], organizationId: 'phase-record-owner-1-org' },
    { principalId: 'record-owner-reviewer-2', aliases: [], organizationId: 'phase-record-owner-2-org' },
    { principalId: 'acceptance-reviewer-principal', aliases: ['acceptance-owner-alias'], organizationId: 'independent-acceptance-org' },
    { principalId: 'reviewer-1-principal', aliases: [], organizationId: 'independent-reviewer-1-org' },
    { principalId: 'reviewer-2-principal', aliases: [], organizationId: 'independent-reviewer-2-org' },
  ];
  const privateKeys = new Map<string, KeyObject>();
  const reviewers = reviewerIds.map((reviewerId) => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    privateKeys.set(reviewerId, privateKey);
    const principal = principals.find((candidate) => candidate.principalId === `${reviewerId}-principal`)!;
    return {
      reviewerId,
      principalId: principal.principalId,
      organizationId: principal.organizationId,
      independentFromImplementation: true,
      competencyReference: `test-qualification-${reviewerId}`,
      authorizedRecordIds: sourceManifest.records.map((record) => record.id),
      authorizedPhases: ['no-cell-pre-run', 'no-cell-post-run', 'cell-test-pre-run', 'cell-test-post-run'],
      publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }),
    };
  });
  const registryBytes = Buffer.from(JSON.stringify({
    schema: 'ecocoin.lifecycle-reviewer-trust-store.v1',
    principals,
    reviewers,
  }, null, 2));
  const trustDirectory = mkdtempSync(path.join(tmpdir(), 'ecocoin-reviewer-trust-'));
  const repositoryRoot = mkdtempSync(path.join(tmpdir(), 'ecocoin-trust-policy-'));
  mkdirSync(path.join(repositoryRoot, 'docs'));
  mkdirSync(path.join(repositoryRoot, 'scripts'));
  const registryPath = path.join(trustDirectory, 'trusted-reviewers.json');
  writeFileSync(registryPath, registryBytes);
  writeFileSync(path.join(repositoryRoot, 'docs', 'lifecycle-physical-trust-policy.json'), JSON.stringify({
    schema: 'ecocoin.lifecycle-physical-trust-policy.v1',
    registrySha256: createHash('sha256').update(registryBytes).digest('hex'),
    status: 'provisioned',
  }, null, 2));
  const validatorPath = path.join(repositoryRoot, 'scripts', 'validate-lifecycle-physical-evidence.js');
  copyFileSync(path.resolve(__dirname, '../scripts/validate-lifecycle-physical-evidence.js'), validatorPath);
  const validator = createRequire(import.meta.url)(validatorPath) as TestTrustStore['validator'];
  return {
    path: registryPath,
    directory: trustDirectory,
    repositoryRoot,
    privateKeys,
    validator,
  };
}

function removeTestEvidence(evidenceRoot: string, trustStore?: TestTrustStore): void {
  rmSync(evidenceRoot, { recursive: true, force: true });
  if (trustStore) {
    rmSync(trustStore.directory, { recursive: true, force: true });
    rmSync(trustStore.repositoryRoot, { recursive: true, force: true });
  }
}

function updateTestTrustStore(
  trustStore: TestTrustStore,
  update: (registry: {
    principals: Array<{ principalId: string; organizationId: string }>;
    reviewers: Array<{
      reviewerId: string;
      principalId: string;
      authorizedPhases: string[];
      authorizedRecordIds: string[];
      organizationId: string;
    }>;
  }) => void,
): void {
  const registry = JSON.parse(readFileSync(trustStore.path, 'utf8')) as Parameters<typeof update>[0];
  update(registry);
  const registryBytes = Buffer.from(JSON.stringify(registry, null, 2));
  writeFileSync(trustStore.path, registryBytes);
  writeFileSync(path.join(trustStore.repositoryRoot, 'docs', 'lifecycle-physical-trust-policy.json'), JSON.stringify({
    schema: 'ecocoin.lifecycle-physical-trust-policy.v1',
    registrySha256: createHash('sha256').update(registryBytes).digest('hex'),
    status: 'provisioned',
  }, null, 2));
}

function validateWithTrust(
  manifest: LifecyclePhysicalManifest,
  evidenceRoot: string,
  trustStore: TestTrustStore,
) {
  return trustStore.validator.validateBlockedIntake(manifest, {
    evidenceRoot,
    trustedReviewerRegistryPath: trustStore.path,
  });
}

function acceptEvidenceRecord(
  manifest: LifecyclePhysicalManifest,
  evidenceRoot: string,
  recordId: string,
  trustStore: TestTrustStore,
  owner = `owner-${recordId}`,
): void {
  addAcceptedRecord(manifest, evidenceRoot, recordId, Buffer.from(`accepted ${recordId}`), trustStore, owner);
}

function addAcceptedRecord(
  manifest: LifecyclePhysicalManifest,
  evidenceRoot: string,
  recordId: string,
  bytes: Buffer,
  trustStore: TestTrustStore,
  owner = `owner-${recordId}`,
): void {
  const relativePath = `${recordId}.txt`;
  writeFileSync(path.join(evidenceRoot, relativePath), bytes);
  const record = manifest.records.find((candidate) => candidate.id === recordId)!;
  record.artifacts = [{ path: relativePath, sha256: createHash('sha256').update(bytes).digest('hex'), revision: 'Rev A' }];
  record.recordedAt = '2026-12-27T12:00:00Z';
  record.owner = owner;
  record.reviewerIds = ['acceptance-reviewer'];

  const subjectAttachments = record.artifacts.map((artifact) => ({
    path: artifact.path,
    sha256: artifact.sha256,
    revision: artifact.revision,
  }));
  const decision = {
    schema: 'ecocoin.lifecycle-record-acceptance.v1',
    recordId,
    decision: 'accept',
    owner,
    reviewerId: 'acceptance-reviewer',
    signedAtUtc: record.recordedAt,
    subjectAttachmentsSha256: createHash('sha256').update(JSON.stringify(subjectAttachments)).digest('hex'),
  };
  const decisionBytes = Buffer.from(JSON.stringify(decision, null, 2));
  const signatureBytes = sign(null, decisionBytes, trustStore.privateKeys.get('acceptance-reviewer')!);
  const recordDirectory = path.join(evidenceRoot, recordId);
  mkdirSync(recordDirectory, { recursive: true });
  const decisionPath = `${recordId}/record-acceptance.json`;
  const signaturePath = `${recordId}/record-acceptance.sig`;
  writeFileSync(path.join(recordDirectory, 'record-acceptance.json'), decisionBytes);
  writeFileSync(path.join(recordDirectory, 'record-acceptance.sig'), signatureBytes);
  record.artifacts.push(
    { path: decisionPath, sha256: createHash('sha256').update(decisionBytes).digest('hex'), revision: 'Acceptance 1' },
    { path: signaturePath, sha256: createHash('sha256').update(signatureBytes).digest('hex'), revision: 'Signature 1' },
  );
  record.status = 'accepted';
}

function addNoCellPreRunApprovalRecords(
  manifest: LifecyclePhysicalManifest,
  evidenceRoot: string,
  trustStore: TestTrustStore,
  reviewerIndexFormatting: Array<'compact' | 'pretty'> = ['compact', 'compact'],
): void {
  const packageRecordIds = [
    'carrier-schematic-and-layout',
    'fixture-force-current-schematic',
    'shunt-selection-and-rating',
    'isolation-boundary-analysis',
    'host-usb-isolation-configuration',
    'no-cell-boundary-qualification-record',
    'calibration-certificates',
    'approved-no-cell-commissioning-sop',
    'no-cell-approved-supply-configuration',
  ];
  for (const recordId of packageRecordIds) {
    addAcceptedRecord(manifest, evidenceRoot, recordId, Buffer.from(`accepted ${recordId}`), trustStore);
  }

  const attachments = packageRecordIds.flatMap((recordId) => {
    const record = manifest.records.find((candidate) => candidate.id === recordId)!;
    return record.artifacts.map((artifact) => ({
      manifestId: recordId,
      path: artifact.path,
      sha256: artifact.sha256,
      revision: artifact.revision,
    }));
  }).sort((first, second) => first.manifestId < second.manifestId ? -1
    : first.manifestId > second.manifestId ? 1
      : first.path < second.path ? -1 : first.path > second.path ? 1 : 0);
  const index = { schemaVersion: 1, phase: 'no-cell-pre-run', attachments };
  const indexBytes = [JSON.stringify(index), JSON.stringify(index, null, 2)];
  const sharedIndexPath = 'no-cell-pre-run/approval-package-index.json';
  mkdirSync(path.dirname(path.join(evidenceRoot, sharedIndexPath)));
  writeFileSync(path.join(evidenceRoot, sharedIndexPath), indexBytes[0]);

  for (const reviewerNumber of [1, 2]) {
    const reviewerId = `reviewer-${reviewerNumber}`;
    const reviewerRecordId = `independent-reviewer-${reviewerNumber}-no-cell-pre-run-authorization`;
    const reviewerDirectory = path.join(evidenceRoot, reviewerId);
    mkdirSync(reviewerDirectory);
    const decisionName = 'approval-decision.json';
    const signatureName = 'reviewer-signature.sig';
    const citedIndexBytes = indexBytes[reviewerIndexFormatting[reviewerNumber - 1] === 'pretty' ? 1 : 0];
    const indexPath = sharedIndexPath;
    const decision = {
      schema: 'ecocoin.lifecycle-review-decision.v1',
      phase: 'no-cell-pre-run',
      decision: 'approve',
      conditions: [],
      reviewerId,
      owner: `record-owner-${reviewerId}`,
      signedAtUtc: '2026-12-27T12:05:00Z',
      approvalPackageIndexPath: indexPath,
      approvalPackageIndexSha256: createHash('sha256').update(citedIndexBytes).digest('hex'),
      signatureArtifactPath: `${reviewerId}/${signatureName}`,
      signatureReference: `external-signature-${reviewerId}`,
    };
    const decisionBytes = Buffer.from(JSON.stringify(decision, null, 2));
    const signatureBytes = sign(null, decisionBytes, trustStore.privateKeys.get(reviewerId)!);
    writeFileSync(path.join(reviewerDirectory, decisionName), decisionBytes);
    writeFileSync(path.join(reviewerDirectory, signatureName), signatureBytes);
    const reviewerRecord = manifest.records.find((candidate) => candidate.id === reviewerRecordId)!;
    reviewerRecord.status = 'accepted';
    reviewerRecord.artifacts = [
      { path: `${reviewerId}/${decisionName}`, sha256: createHash('sha256').update(decisionBytes).digest('hex'), revision: 'Decision 1' },
      { path: `${reviewerId}/${signatureName}`, sha256: createHash('sha256').update(signatureBytes).digest('hex'), revision: 'Signature 1' },
    ];
    reviewerRecord.recordedAt = decision.signedAtUtc;
    reviewerRecord.owner = `record-owner-${reviewerId}`;
    reviewerRecord.reviewerIds = [reviewerId];
    reviewerRecord.status = 'accepted';
  }
  const sharedIndexBytes = Buffer.from(JSON.stringify(index));
  const sharedIndexHash = createHash('sha256').update(sharedIndexBytes).digest('hex');
  for (const reviewerNumber of [1, 2]) {
    const reviewerId = `reviewer-${reviewerNumber}`;
    const reviewerRecord = manifest.records.find((candidate) => candidate.id === `independent-reviewer-${reviewerNumber}-no-cell-pre-run-authorization`)!;
    const indexArtifact = {
      path: sharedIndexPath,
      sha256: sharedIndexHash,
      revision: 'Index 1',
    };
    reviewerRecord.artifacts.push(indexArtifact);
    const decisionArtifact = reviewerRecord.artifacts.find((artifact) => artifact.path === `${reviewerId}/approval-decision.json`)!;
    const decision = JSON.parse(readFileSync(path.join(evidenceRoot, ...decisionArtifact.path.split('/')), 'utf8'));
    decision.approvalPackageIndexSha256 = indexArtifact.sha256;
    const decisionBytes = Buffer.from(JSON.stringify(decision, null, 2));
    const signatureBytes = sign(null, decisionBytes, trustStore.privateKeys.get(reviewerId)!);
    const signatureArtifact = reviewerRecord.artifacts.find((artifact) => artifact.path === decision.signatureArtifactPath)!;
    writeFileSync(path.join(evidenceRoot, ...decisionArtifact.path.split('/')), decisionBytes);
    writeFileSync(path.join(evidenceRoot, ...signatureArtifact.path.split('/')), signatureBytes);
    decisionArtifact.sha256 = createHash('sha256').update(decisionBytes).digest('hex');
    signatureArtifact.sha256 = createHash('sha256').update(signatureBytes).digest('hex');
  }
  const finalAttachments = packageRecordIds.flatMap((recordId) => {
    const record = manifest.records.find((candidate) => candidate.id === recordId)!;
    return record.artifacts.map((artifact) => ({
      manifestId: recordId,
      path: artifact.path,
      sha256: artifact.sha256,
      revision: artifact.revision,
    }));
  }).sort((first, second) => first.manifestId < second.manifestId ? -1
    : first.manifestId > second.manifestId ? 1
      : first.path < second.path ? -1 : first.path > second.path ? 1 : 0);
  index.attachments = finalAttachments;
  const finalIndexBytes = Buffer.from(JSON.stringify(index));
  expect(createHash('sha256').update(finalIndexBytes).digest('hex')).toBe(sharedIndexHash);
  manifest.gates[0].status = 'passed';
  manifest.gates[1].status = 'passed';
  manifest.gates[2].status = 'passed';
}

function getGateClosureRecordIds(
  manifest: LifecyclePhysicalManifest,
  gateId: string,
  seenGates = new Set<string>(),
): string[] {
  if (seenGates.has(gateId)) return [];
  seenGates.add(gateId);
  const gate = manifest.gates.find((candidate) => candidate.id === gateId)!;
  return [
    ...gate.prerequisiteGates.flatMap((prerequisiteId) => getGateClosureRecordIds(manifest, prerequisiteId, seenGates)),
    ...gate.requiredRecords,
  ];
}

function addPhaseReviewerRecords(
  manifest: LifecyclePhysicalManifest,
  evidenceRoot: string,
  trustStore: TestTrustStore,
  phaseId: 'no-cell-post-run' | 'cell-test-pre-run' | 'cell-test-post-run',
  decisionValue: 'accept' | 'authorize',
): void {
  if (phaseId === 'cell-test-pre-run') {
    addPhaseReviewerRecords(manifest, evidenceRoot, trustStore, 'no-cell-post-run', 'accept');
  }
  if (phaseId === 'cell-test-post-run') {
    addPhaseReviewerRecords(manifest, evidenceRoot, trustStore, 'cell-test-pre-run', 'authorize');
  }
  const phaseConfig = {
    'no-cell-post-run': {
      recordSuffix: 'no-cell-post-run-review',
      gateId: 'independent-two-reviewer-no-cell-post-run-review',
      passedGateIds: [
        'purchased-carrier-schematic-review', 'isolation-and-ground-boundary-review',
        'independent-two-reviewer-no-cell-pre-run-authorization', 'no-cell-pico-and-sensor-bringup',
      ],
    },
    'cell-test-pre-run': {
      recordSuffix: 'cell-test-pre-run-authorization',
      gateId: 'independent-two-reviewer-cell-test-pre-run-authorization',
      passedGateIds: [
        'purchased-carrier-schematic-review', 'isolation-and-ground-boundary-review',
        'independent-two-reviewer-no-cell-pre-run-authorization', 'no-cell-pico-and-sensor-bringup',
        'independent-two-reviewer-no-cell-post-run-review', 'traceable-current-voltage-temperature-comparison',
      ],
    },
    'cell-test-post-run': {
      recordSuffix: 'post-run-review',
      gateId: 'independent-two-reviewer-cell-test-post-run-review',
      passedGateIds: [
        'purchased-carrier-schematic-review', 'isolation-and-ground-boundary-review',
        'independent-two-reviewer-no-cell-pre-run-authorization', 'no-cell-pico-and-sensor-bringup',
        'independent-two-reviewer-no-cell-post-run-review', 'traceable-current-voltage-temperature-comparison',
        'independent-two-reviewer-cell-test-pre-run-authorization', 'approved-fixture-and-external-cycler-test',
      ],
    },
  }[phaseId];

  const recordsWithEvidence = new Set(getGateClosureRecordIds(manifest, phaseConfig.gateId));
  for (const reviewerNumber of [1, 2]) {
    const reviewerRecord = manifest.records.find((record) => record.id === `independent-reviewer-${reviewerNumber}-${phaseConfig.recordSuffix}`)!;
    reviewerRecord.status = 'submitted';
    reviewerRecord.artifacts = [];
    reviewerRecord.recordedAt = '2026-12-28T12:00:00Z';
    reviewerRecord.owner = `record-owner-reviewer-${reviewerNumber}`;
    reviewerRecord.reviewerIds = [`reviewer-${reviewerNumber}`];
    recordsWithEvidence.add(reviewerRecord.id);
  }
  for (const recordId of recordsWithEvidence) {
    const record = manifest.records.find((candidate) => candidate.id === recordId)!;
    if (record.id.startsWith('independent-reviewer-')) continue;
    if (record.status !== 'accepted') acceptEvidenceRecord(manifest, evidenceRoot, recordId, trustStore);
  }

  for (const gate of manifest.gates) {
    if (phaseConfig.passedGateIds.includes(gate.id)) gate.status = 'passed';
  }
  for (const recordId of getGateClosureRecordIds(manifest, phaseConfig.gateId)) {
    const record = manifest.records.find((candidate) => candidate.id === recordId)!;
    if (record.status === 'missing' || record.status === 'blocked' || record.status === 'not_started') {
      acceptEvidenceRecord(manifest, evidenceRoot, recordId, trustStore);
    }
  }

  const packageAttachments = [...recordsWithEvidence].flatMap((recordId) => {
    const record = manifest.records.find((candidate) => candidate.id === recordId)!;
    if ([
      `independent-reviewer-1-${phaseConfig.recordSuffix}`,
      `independent-reviewer-2-${phaseConfig.recordSuffix}`,
    ].includes(record.id)) return [];
    return record.artifacts.map((artifact) => ({ manifestId: record.id, path: artifact.path, sha256: artifact.sha256, revision: artifact.revision }));
  }).sort((first, second) => first.manifestId < second.manifestId ? -1
    : first.manifestId > second.manifestId ? 1
      : first.path < second.path ? -1 : first.path > second.path ? 1 : 0);
  const index = { schemaVersion: 1, phase: phaseId, attachments: packageAttachments };
  const indexBytes = Buffer.from(JSON.stringify(index));
  const indexPath = `${phaseId}/approval-package-index.json`;
  mkdirSync(path.dirname(path.join(evidenceRoot, indexPath)), { recursive: true });
  writeFileSync(path.join(evidenceRoot, indexPath), indexBytes);

  for (const reviewerNumber of [1, 2]) {
    const reviewerId = `reviewer-${reviewerNumber}`;
    const reviewerRecordId = `independent-reviewer-${reviewerNumber}-${phaseConfig.recordSuffix}`;
    const reviewerRecord = manifest.records.find((candidate) => candidate.id === reviewerRecordId)!;
    const reviewerDirectory = path.join(evidenceRoot, phaseId, reviewerId);
    mkdirSync(reviewerDirectory, { recursive: true });
    const decisionName = 'approval-decision.json';
    const signatureName = 'reviewer-signature.sig';
    const decision = {
      schema: 'ecocoin.lifecycle-review-decision.v1',
      phase: phaseId,
      decision: decisionValue,
      conditions: [],
      reviewerId,
      owner: `record-owner-reviewer-${reviewerNumber}`,
      signedAtUtc: '2026-12-28T12:00:00Z',
      approvalPackageIndexPath: indexPath,
      approvalPackageIndexSha256: createHash('sha256').update(indexBytes).digest('hex'),
      signatureArtifactPath: `${phaseId}/${reviewerId}/${signatureName}`,
      signatureReference: `external-signature-${reviewerId}-${phaseId}`,
    };
    const decisionBytes = Buffer.from(JSON.stringify(decision, null, 2));
    const signatureBytes = sign(null, decisionBytes, trustStore.privateKeys.get(reviewerId)!);
    writeFileSync(path.join(reviewerDirectory, decisionName), decisionBytes);
    writeFileSync(path.join(reviewerDirectory, signatureName), signatureBytes);
    reviewerRecord.status = 'accepted';
    reviewerRecord.recordedAt = decision.signedAtUtc;
    reviewerRecord.owner = decision.owner;
    reviewerRecord.reviewerIds = [reviewerId];
    reviewerRecord.artifacts = [
      { path: indexPath, sha256: createHash('sha256').update(indexBytes).digest('hex'), revision: 'Index 1' },
      { path: `${phaseId}/${reviewerId}/${decisionName}`, sha256: createHash('sha256').update(decisionBytes).digest('hex'), revision: 'Decision 1' },
      { path: decision.signatureArtifactPath, sha256: createHash('sha256').update(signatureBytes).digest('hex'), revision: 'Signature 1' },
    ];
  }
  const phaseGate = manifest.gates.find((candidate) => candidate.id === phaseConfig.gateId)!;
  phaseGate.status = 'passed';
}

describe('lifecycle physical evidence intake', () => {
  it('keeps every physical claim and gate blocked while hardware records are absent', () => {
    expect(validateBlockedIntake(sourceManifest)).toEqual({
      physicalClaimsAllowed: false,
      requiredRecords: 25,
      missingRecords: 25,
      physicalGatesBlocked: 8,
      physicalGatesNotStarted: 1,
      physicalGatesPassed: 0,
    });
  });

  it('keeps pre-run boundary qualification separate from run observations', () => {
    const preRunGate = sourceManifest.gates.find((gate) => gate.id === 'independent-two-reviewer-no-cell-pre-run-authorization');
    const runGate = sourceManifest.gates.find((gate) => gate.id === 'no-cell-pico-and-sensor-bringup');
    const postRunGate = sourceManifest.gates.find((gate) => gate.id === 'independent-two-reviewer-no-cell-post-run-review');

    expect(preRunGate?.requiredRecords).toContain('no-cell-approved-supply-configuration');
    expect(preRunGate?.prerequisiteGates).toContain('isolation-and-ground-boundary-review');
    expect(preRunGate?.requiredRecords).not.toContain('continuity-and-isolation-record');
    const boundaryGate = sourceManifest.gates.find((gate) => gate.id === 'isolation-and-ground-boundary-review');
    expect(boundaryGate?.requiredRecords).toContain('no-cell-boundary-qualification-record');
    expect(boundaryGate?.requiredRecords).toContain('calibration-certificates');
    expect(preRunGate?.prerequisiteGates).toContain(boundaryGate?.id);
    expect(runGate?.requiredRecords).toContain('continuity-and-isolation-record');
    expect(runGate?.requiredRecords).not.toContain('no-cell-boundary-qualification-record');
    expect(postRunGate?.requiredRecords).toContain('continuity-and-isolation-record');
  });

  it('checks each file hash in a multi-attachment submission', () => {
    const temporaryRoot = createEvidenceDirectory();
    const manifest = structuredClone(sourceManifest);
    const record = manifest.records[0];
    const schematic = Buffer.from('carrier schematic');
    const layout = Buffer.from('carrier layout');
    writeFileSync(path.join(temporaryRoot, 'carrier-schematic.pdf'), schematic);
    writeFileSync(path.join(temporaryRoot, 'carrier-layout.pdf'), layout);
    record.status = 'submitted';
    record.artifacts = [
      { path: 'carrier-schematic.pdf', sha256: createHash('sha256').update(schematic).digest('hex'), revision: 'Rev A' },
      { path: 'carrier-layout.pdf', sha256: createHash('sha256').update(layout).digest('hex'), revision: 'Rev A' },
    ];
    record.recordedAt = '2026-12-27T12:00:00Z';
    record.owner = 'hardware-owner';

    try {
      expect(validateBlockedIntake(manifest, { evidenceRoot: temporaryRoot }).missingRecords).toBe(24);
      record.artifacts[1].sha256 = 'd'.repeat(64);
      expect(() => validateBlockedIntake(manifest, { evidenceRoot: temporaryRoot })).toThrow(/evidence file SHA-256 differs/);
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  it('rejects a fabricated artifact hash for a missing physical record', () => {
    const manifest = structuredClone(sourceManifest);
    manifest.records[0].artifacts = [{ path: 'carrier.pdf', sha256: 'a'.repeat(64), revision: 'Rev A' }];
    expect(() => validateBlockedIntake(manifest)).toThrow(/unavailable record cannot claim artifacts/);
  });

  it('rejects a submitted record without a real hash, timestamp, and owner', () => {
    const manifest = structuredClone(sourceManifest);
    manifest.records[0] = {
      ...manifest.records[0],
      status: 'submitted',
      artifacts: [{ path: 'carrier.pdf', sha256: 'z'.repeat(64), revision: '' }],
      recordedAt: '2026-12-27T12:00:00Z',
      owner: 'hardware-owner',
    };
    expect(() => validateBlockedIntake(manifest)).toThrow(/artifact SHA-256 must be lowercase hexadecimal/);

    manifest.records[0].artifacts[0].sha256 = 'a'.repeat(64);
    manifest.records[0].artifacts[0].revision = 'Rev A';
    manifest.records[0].recordedAt = null;
    expect(() => validateBlockedIntake(manifest)).toThrow(/must have a UTC timestamp/);

    manifest.records[0].recordedAt = '2026-12-27T12:00:00Z';
    manifest.records[0].owner = null;
    expect(() => validateBlockedIntake(manifest)).toThrow(/must identify an owner/);
  });

  it('never allows the intake validator to promote physical claims', () => {
    const manifest = structuredClone(sourceManifest);
    manifest.physicalClaimsAllowed = true;
    expect(() => validateBlockedIntake(manifest)).toThrow(/physicalClaimsAllowed must remain false/);
  });

  it('rejects a physical gate marked passed while its required records are missing', () => {
    const manifest = structuredClone(sourceManifest);
    manifest.gates[0].status = 'passed';
    expect(() => validateBlockedIntake(manifest)).toThrow(/cannot pass until carrier-schematic-and-layout is accepted/);
  });

  it('allows a gate to pass only after its required records and prerequisites pass', () => {
    const temporaryRoot = createEvidenceDirectory();
    const manifest = structuredClone(sourceManifest);
    const trustStore = createTestTrustStore();
    const acceptedRecords = ['carrier-schematic-and-layout', 'fixture-force-current-schematic', 'shunt-selection-and-rating'];
    for (const recordId of acceptedRecords) acceptEvidenceRecord(manifest, temporaryRoot, recordId, trustStore);
    manifest.gates[0].status = 'passed';

    try {
      expect(validateWithTrust(manifest, temporaryRoot, trustStore).physicalGatesPassed).toBe(1);
      for (const recordId of ['isolation-boundary-analysis', 'host-usb-isolation-configuration', 'no-cell-boundary-qualification-record', 'calibration-certificates']) {
        acceptEvidenceRecord(manifest, temporaryRoot, recordId, trustStore);
      }
      manifest.gates[1].status = 'passed';
      manifest.gates[0].status = 'blocked';
      expect(() => validateWithTrust(manifest, temporaryRoot, trustStore)).toThrow(/cannot pass before prerequisite purchased-carrier-schematic-review/);
    } finally {
      removeTestEvidence(temporaryRoot, trustStore);
    }
  });

  it('checks the digest of an external local evidence file', () => {
    const temporaryRoot = createEvidenceDirectory();
    const evidencePath = 'carrier.pdf';
    const manifest = structuredClone(sourceManifest);
    const record = manifest.records[0];
    const bytes = Buffer.from('fixture-owned-evidence');
    writeFileSync(path.join(temporaryRoot, evidencePath), bytes);
    record.status = 'submitted';
    record.artifacts = [{ path: evidencePath, sha256: createHash('sha256').update(bytes).digest('hex'), revision: 'Rev A' }];
    record.recordedAt = '2026-12-27T12:00:00Z';
    record.owner = 'hardware-owner';

    try {
      expect(validateBlockedIntake(manifest, { evidenceRoot: temporaryRoot }).missingRecords).toBe(24);
      record.artifacts[0].sha256 = 'd'.repeat(64);
      expect(() => validateBlockedIntake(manifest, { evidenceRoot: temporaryRoot })).toThrow(/evidence file SHA-256 differs/);
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  it('rejects the repository as the physical evidence root', () => {
    const manifest = structuredClone(sourceManifest);
    const record = manifest.records[0];
    record.status = 'submitted';
    record.artifacts = [{ path: 'carrier.pdf', sha256: 'e'.repeat(64), revision: 'Rev A' }];
    record.recordedAt = '2026-12-27T12:00:00Z';
    record.owner = 'hardware-owner';
    expect(() => validateBlockedIntake(manifest, { evidenceRoot: path.resolve(__dirname, '..') }))
      .toThrow(/physical evidence root must be outside the repository/);
  });

  it('rejects an evidence root that contains the repository', () => {
    const actualRepositoryRoot = path.resolve(__dirname, '..');
    const evidenceRoot = path.dirname(actualRepositoryRoot);
    const manifest = structuredClone(sourceManifest);
    const record = manifest.records[0];
    record.status = 'submitted';
    record.artifacts = [{ path: 'carrier.pdf', sha256: 'e'.repeat(64), revision: 'Rev A' }];
    record.recordedAt = '2026-12-27T12:00:00Z';
    record.owner = 'hardware-owner';
    expect(() => validateBlockedIntake(manifest, { evidenceRoot }))
      .toThrow(/physical evidence root cannot contain the repository/);
  });

  it('rejects an accepted record whose owner also signs the acceptance', () => {
    const temporaryRoot = createEvidenceDirectory();
    const manifest = structuredClone(sourceManifest);
    const trustStore = createTestTrustStore();
    acceptEvidenceRecord(manifest, temporaryRoot, 'carrier-schematic-and-layout', trustStore, 'acceptance-owner-alias');
    expect(() => validateWithTrust(manifest, temporaryRoot, trustStore)).toThrow(/owner cannot accept their own evidence/);
    removeTestEvidence(temporaryRoot, trustStore);
  });

  it('accepts a signed record when the reviewer key ID differs from the principal ID', () => {
    const temporaryRoot = createEvidenceDirectory();
    const manifest = structuredClone(sourceManifest);
    const trustStore = createTestTrustStore();
    acceptEvidenceRecord(manifest, temporaryRoot, 'carrier-schematic-and-layout', trustStore);
    const registry = JSON.parse(readFileSync(trustStore.path, 'utf8'));
    const reviewer = registry.reviewers.find((candidate: { reviewerId: string }) => candidate.reviewerId === 'acceptance-reviewer');

    try {
      expect(reviewer.reviewerId).not.toBe(reviewer.principalId);
      expect(validateWithTrust(manifest, temporaryRoot, trustStore).missingRecords).toBe(24);
    } finally {
      removeTestEvidence(temporaryRoot, trustStore);
    }
  });

  it('rejects an accepted physical record without the external trusted reviewer registry', () => {
    const temporaryRoot = createEvidenceDirectory();
    const manifest = structuredClone(sourceManifest);
    const trustStore = createTestTrustStore();
    acceptEvidenceRecord(manifest, temporaryRoot, 'carrier-schematic-and-layout', trustStore);

    try {
      expect(() => validateBlockedIntake(manifest, { evidenceRoot: temporaryRoot }))
        .toThrow(/accepted physical records require an external trusted reviewer registry path/);
    } finally {
      removeTestEvidence(temporaryRoot, trustStore);
    }
  });

  it('rejects a reviewer registry that differs from the independently pinned trust policy', () => {
    const temporaryRoot = createEvidenceDirectory();
    const manifest = structuredClone(sourceManifest);
    const trustStore = createTestTrustStore();
    acceptEvidenceRecord(manifest, temporaryRoot, 'carrier-schematic-and-layout', trustStore);

    try {
      writeFileSync(path.join(trustStore.repositoryRoot, 'docs', 'lifecycle-physical-trust-policy.json'), JSON.stringify({
        schema: 'ecocoin.lifecycle-physical-trust-policy.v1',
        registrySha256: 'f'.repeat(64),
        status: 'provisioned',
      }));
      expect(() => validateWithTrust(manifest, temporaryRoot, trustStore))
        .toThrow(/differs from the checked-in trusted policy/);
    } finally {
      removeTestEvidence(temporaryRoot, trustStore);
    }
  });

  it('rejects a record-acceptance signature that does not verify over the decision bytes', () => {
    const temporaryRoot = createEvidenceDirectory();
    const manifest = structuredClone(sourceManifest);
    const trustStore = createTestTrustStore();
    acceptEvidenceRecord(manifest, temporaryRoot, 'carrier-schematic-and-layout', trustStore);
    const signatureArtifact = manifest.records[0].artifacts.find((artifact) => artifact.path.endsWith('record-acceptance.sig'))!;
    const tamperedSignature = Buffer.from('not a signature');
    writeFileSync(path.join(temporaryRoot, ...signatureArtifact.path.split('/')), tamperedSignature);
    signatureArtifact.sha256 = createHash('sha256').update(tamperedSignature).digest('hex');

    try {
      expect(() => validateWithTrust(manifest, temporaryRoot, trustStore)).toThrow(/Ed25519 signature is invalid/);
    } finally {
      removeTestEvidence(temporaryRoot, trustStore);
    }
  });

  it('rejects a trusted reviewer key whose authorization excludes the accepted record', () => {
    const temporaryRoot = createEvidenceDirectory();
    const manifest = structuredClone(sourceManifest);
    const trustStore = createTestTrustStore();
    acceptEvidenceRecord(manifest, temporaryRoot, 'carrier-schematic-and-layout', trustStore);
    updateTestTrustStore(trustStore, (registry) => {
      const reviewer = registry.reviewers.find((candidate) => candidate.reviewerId === 'acceptance-reviewer')!;
      reviewer.authorizedRecordIds = [];
    });

    try {
      expect(() => validateWithTrust(manifest, temporaryRoot, trustStore))
        .toThrow(/reviewer is not authorized to accept this record type/);
    } finally {
      removeTestEvidence(temporaryRoot, trustStore);
    }
  });

  it('rejects two phase reviewers from the same trusted organization', () => {
    const temporaryRoot = createEvidenceDirectory();
    const manifest = structuredClone(sourceManifest);
    const trustStore = createTestTrustStore();
    addNoCellPreRunApprovalRecords(manifest, temporaryRoot, trustStore);
    updateTestTrustStore(trustStore, (registry) => {
      const principal = registry.principals.find((candidate) => candidate.principalId === 'reviewer-2-principal')!;
      principal.organizationId = 'independent-reviewer-1-org';
      const reviewer = registry.reviewers.find((candidate) => candidate.reviewerId === 'reviewer-2')!;
      reviewer.organizationId = 'independent-reviewer-1-org';
    });

    try {
      expect(() => validateWithTrust(manifest, temporaryRoot, trustStore))
        .toThrow(/reviewers must be from different trusted organizations/);
    } finally {
      removeTestEvidence(temporaryRoot, trustStore);
    }
  });

  it('rejects whitespace-only owners and reviewer identities', () => {
    const temporaryRoot = createEvidenceDirectory();
    const manifest = structuredClone(sourceManifest);
    const trustStore = createTestTrustStore();
    manifest.records[0] = {
      ...manifest.records[0],
      status: 'accepted',
      artifacts: [{ path: 'carrier.pdf', sha256: 'a'.repeat(64), revision: 'Rev A' }],
      recordedAt: '2026-12-27T12:00:00Z',
      owner: 'hardware-owner',
      reviewerIds: ['   '],
    };
    expect(() => validateWithTrust(manifest, temporaryRoot, trustStore)).toThrow(/reviewer IDs must be nonempty, trimmed strings/);

    manifest.records[0].reviewerIds = [];
    manifest.records[0].owner = '   ';
    manifest.records[0].status = 'submitted';
    try {
      expect(() => validateWithTrust(manifest, temporaryRoot, trustStore)).toThrow(/owner cannot be empty/);
    } finally {
      removeTestEvidence(temporaryRoot, trustStore);
    }
  });

  it('accepts two signed reviewer decisions tied to the same approval index', () => {
    const temporaryRoot = createEvidenceDirectory();
    const manifest = structuredClone(sourceManifest);
    const trustStore = createTestTrustStore();
    addNoCellPreRunApprovalRecords(manifest, temporaryRoot, trustStore);

    try {
      expect(validateWithTrust(manifest, temporaryRoot, trustStore).physicalGatesPassed).toBe(3);
      for (const reviewerNumber of [1, 2]) {
        const reviewerRecord = manifest.records.find((record) => record.id === `independent-reviewer-${reviewerNumber}-no-cell-pre-run-authorization`)!;
        expect(reviewerRecord.artifacts.some((artifact) => artifact.path.endsWith('record-acceptance.json'))).toBe(false);
        expect(reviewerRecord.artifacts.some((artifact) => artifact.path.endsWith('approval-decision.json'))).toBe(true);
      }
    } finally {
      removeTestEvidence(temporaryRoot, trustStore);
    }
  });

  it('allows the paired shared approval index while reviewer records are submitted or reviewed', () => {
    const temporaryRoot = createEvidenceDirectory();
    const manifest = structuredClone(sourceManifest);
    const trustStore = createTestTrustStore();
    addNoCellPreRunApprovalRecords(manifest, temporaryRoot, trustStore);
    const firstReviewer = manifest.records.find((record) => record.id === 'independent-reviewer-1-no-cell-pre-run-authorization')!;
    const secondReviewer = manifest.records.find((record) => record.id === 'independent-reviewer-2-no-cell-pre-run-authorization')!;
    const firstIndex = firstReviewer.artifacts.find((artifact) => artifact.path.endsWith('approval-package-index.json'))!;
    const secondIndex = secondReviewer.artifacts.find((artifact) => artifact.path.endsWith('approval-package-index.json'))!;
    const authorizationGate = manifest.gates.find((gate) => gate.id === 'independent-two-reviewer-no-cell-pre-run-authorization')!;
    firstReviewer.status = 'submitted';
    secondReviewer.status = 'reviewed';
    authorizationGate.status = 'blocked';

    try {
      secondIndex.sha256 = 'f'.repeat(64);
      expect(() => validateWithTrust(manifest, temporaryRoot, trustStore))
        .toThrow(/reviewers must include the same phase package-index digest/);
      secondIndex.sha256 = firstIndex.sha256;

      expect(validateWithTrust(manifest, temporaryRoot, trustStore).physicalGatesPassed).toBe(2);
    } finally {
      removeTestEvidence(temporaryRoot, trustStore);
    }
  });

  it('rejects a subject attachment that reuses the shared reviewer index path', () => {
    const temporaryRoot = createEvidenceDirectory();
    const manifest = structuredClone(sourceManifest);
    const trustStore = createTestTrustStore();
    addNoCellPreRunApprovalRecords(manifest, temporaryRoot, trustStore);
    const subjectRecord = manifest.records.find((record) => record.id === 'carrier-schematic-and-layout')!;
    const reviewerRecord = manifest.records.find((record) => record.id === 'independent-reviewer-1-no-cell-pre-run-authorization')!;
    const indexArtifact = reviewerRecord.artifacts.find((artifact) => artifact.path.endsWith('approval-package-index.json'))!;
    subjectRecord.artifacts[0].path = indexArtifact.path;
    subjectRecord.artifacts[0].sha256 = indexArtifact.sha256;

    try {
      expect(() => validateWithTrust(manifest, temporaryRoot, trustStore))
        .toThrow(/artifact cannot use a shared approval-package index path owned by another record/);
    } finally {
      removeTestEvidence(temporaryRoot, trustStore);
    }
  });

  it('rejects a phase reviewer not authorized for that exact reviewer record', () => {
    const temporaryRoot = createEvidenceDirectory();
    const manifest = structuredClone(sourceManifest);
    const trustStore = createTestTrustStore();
    addNoCellPreRunApprovalRecords(manifest, temporaryRoot, trustStore);
    const reviewerRecord = manifest.records.find(
      (record) => record.id === 'independent-reviewer-2-no-cell-pre-run-authorization',
    )!;

    updateTestTrustStore(trustStore, (registry) => {
      const reviewer = registry.reviewers.find((candidate) => candidate.reviewerId === 'reviewer-2')!;
      reviewer.authorizedRecordIds = reviewer.authorizedRecordIds.filter((recordId) => recordId !== reviewerRecord.id);
    });

    try {
      expect(() => validateWithTrust(manifest, temporaryRoot, trustStore))
        .toThrow(/reviewer is not authorized for this reviewer record/);
    } finally {
      removeTestEvidence(temporaryRoot, trustStore);
    }
  });

  it('rejects reviewer decisions that hash different serializations of the same package index', () => {
    const temporaryRoot = createEvidenceDirectory();
    const manifest = structuredClone(sourceManifest);
    const trustStore = createTestTrustStore();
    addNoCellPreRunApprovalRecords(manifest, temporaryRoot, trustStore);
    const secondReviewer = manifest.records.find((record) => record.id === 'independent-reviewer-2-no-cell-pre-run-authorization')!;
    const decisionArtifact = secondReviewer.artifacts.find((artifact) => artifact.path.endsWith('approval-decision.json'))!;
    const signatureArtifact = secondReviewer.artifacts.find((artifact) => artifact.path.endsWith('reviewer-signature.sig'))!;
    const decision = JSON.parse(readFileSync(path.join(temporaryRoot, ...decisionArtifact.path.split('/')), 'utf8'));
    const index = JSON.parse(readFileSync(path.join(temporaryRoot, 'no-cell-pre-run', 'approval-package-index.json'), 'utf8'));
    decision.approvalPackageIndexSha256 = createHash('sha256').update(JSON.stringify(index, null, 2)).digest('hex');
    const decisionBytes = Buffer.from(JSON.stringify(decision, null, 2));
    const signatureBytes = sign(null, decisionBytes, trustStore.privateKeys.get('reviewer-2')!);
    writeFileSync(path.join(temporaryRoot, ...decisionArtifact.path.split('/')), decisionBytes);
    writeFileSync(path.join(temporaryRoot, ...signatureArtifact.path.split('/')), signatureBytes);
    decisionArtifact.sha256 = createHash('sha256').update(decisionBytes).digest('hex');
    signatureArtifact.sha256 = createHash('sha256').update(signatureBytes).digest('hex');

    try {
      expect(() => validateWithTrust(manifest, temporaryRoot, trustStore))
        .toThrow(/package-index digest differs from the signed decision/);
    } finally {
      removeTestEvidence(temporaryRoot, trustStore);
    }
  });

  it.each([
    ['no-cell-post-run', 'accept'],
    ['cell-test-pre-run', 'authorize'],
    ['cell-test-post-run', 'accept'],
  ] as const)('validates the complete transitive attachment closure for %s', (phaseId, decision) => {
    const temporaryRoot = createEvidenceDirectory();
    const manifest = structuredClone(sourceManifest);
    const trustStore = createTestTrustStore();
    addNoCellPreRunApprovalRecords(manifest, temporaryRoot, trustStore);
    addPhaseReviewerRecords(manifest, temporaryRoot, trustStore, phaseId, decision);

    try {
      expect(validateWithTrust(manifest, temporaryRoot, trustStore).physicalGatesPassed).toBeGreaterThanOrEqual(5);
      const phaseRecordSuffix = {
        'no-cell-post-run': 'no-cell-post-run-review',
        'cell-test-pre-run': 'cell-test-pre-run-authorization',
        'cell-test-post-run': 'post-run-review',
      }[phaseId];
      const secondReviewer = manifest.records.find((record) => record.id === `independent-reviewer-2-${phaseRecordSuffix}`)!;
      secondReviewer.reviewerIds = ['reviewer-1'];
      expect(() => validateWithTrust(manifest, temporaryRoot, trustStore)).toThrow(/reviewer IDs must differ|different trusted principals/);
      secondReviewer.reviewerIds = ['reviewer-2'];
      updateTestTrustStore(trustStore, (registry) => {
        const reviewer = registry.reviewers.find((candidate) => candidate.reviewerId === 'reviewer-2')!;
        reviewer.authorizedPhases = reviewer.authorizedPhases.filter((candidate) => candidate !== phaseId);
      });
      expect(() => validateWithTrust(manifest, temporaryRoot, trustStore)).toThrow(/reviewer is not authorized for this phase/);
    } finally {
      removeTestEvidence(temporaryRoot, trustStore);
    }
  });
});

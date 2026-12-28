'use strict';

const assert = require('node:assert/strict');
const { createHash, createPublicKey, verify } = require('node:crypto');
const { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, realpathSync, statSync } = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const manifestPath = path.join(root, 'docs', 'lifecycle-physical-evidence-manifest.json');
const trustPolicyPath = path.join(root, 'docs', 'lifecycle-physical-trust-policy.json');
const expectedRecordIds = [
  'carrier-schematic-and-layout',
  'fixture-force-current-schematic',
  'isolation-boundary-analysis',
  'host-usb-isolation-configuration',
  'no-cell-boundary-qualification-record',
  'shunt-selection-and-rating',
  'no-cell-approved-supply-configuration',
  'approved-no-cell-commissioning-sop',
  'no-cell-commissioning-report',
  'no-cell-operator-invocation-attestation',
  'continuity-and-isolation-record',
  'calibration-certificates',
  'current-comparison-record',
  'voltage-comparison-record',
  'temperature-comparison-record',
  'approved-energized-test-procedure',
  'approved-fixture-and-external-cycler-test-record',
  'independent-reviewer-1-no-cell-pre-run-authorization',
  'independent-reviewer-2-no-cell-pre-run-authorization',
  'independent-reviewer-1-no-cell-post-run-review',
  'independent-reviewer-2-no-cell-post-run-review',
  'independent-reviewer-1-cell-test-pre-run-authorization',
  'independent-reviewer-2-cell-test-pre-run-authorization',
  'independent-reviewer-1-post-run-review',
  'independent-reviewer-2-post-run-review',
];
const expectedGates = [
  {
    id: 'purchased-carrier-schematic-review',
    requiredRecords: ['carrier-schematic-and-layout', 'fixture-force-current-schematic', 'shunt-selection-and-rating'],
    prerequisiteGates: [],
    status: 'blocked',
    phase: 'pre-run',
  },
  {
    id: 'isolation-and-ground-boundary-review',
    requiredRecords: ['isolation-boundary-analysis', 'host-usb-isolation-configuration', 'no-cell-boundary-qualification-record', 'calibration-certificates'],
    prerequisiteGates: ['purchased-carrier-schematic-review'],
    status: 'blocked',
    phase: 'pre-run',
  },
  {
    id: 'independent-two-reviewer-no-cell-pre-run-authorization',
    requiredRecords: ['approved-no-cell-commissioning-sop', 'calibration-certificates', 'no-cell-approved-supply-configuration', 'independent-reviewer-1-no-cell-pre-run-authorization', 'independent-reviewer-2-no-cell-pre-run-authorization'],
    prerequisiteGates: ['isolation-and-ground-boundary-review'],
    status: 'blocked',
    phase: 'pre-run',
  },
  {
    id: 'no-cell-pico-and-sensor-bringup',
    requiredRecords: ['no-cell-commissioning-report', 'no-cell-operator-invocation-attestation', 'continuity-and-isolation-record'],
    prerequisiteGates: ['independent-two-reviewer-no-cell-pre-run-authorization'],
    status: 'not_started',
    phase: 'test-run',
  },
  {
    id: 'independent-two-reviewer-no-cell-post-run-review',
    requiredRecords: ['no-cell-commissioning-report', 'no-cell-operator-invocation-attestation', 'continuity-and-isolation-record', 'independent-reviewer-1-no-cell-post-run-review', 'independent-reviewer-2-no-cell-post-run-review'],
    prerequisiteGates: ['no-cell-pico-and-sensor-bringup'],
    status: 'blocked',
    phase: 'post-run',
  },
  {
    id: 'traceable-current-voltage-temperature-comparison',
    requiredRecords: ['calibration-certificates', 'current-comparison-record', 'voltage-comparison-record', 'temperature-comparison-record'],
    prerequisiteGates: ['independent-two-reviewer-no-cell-post-run-review'],
    status: 'blocked',
    phase: 'pre-run',
  },
  {
    id: 'independent-two-reviewer-cell-test-pre-run-authorization',
    requiredRecords: ['approved-energized-test-procedure', 'independent-reviewer-1-cell-test-pre-run-authorization', 'independent-reviewer-2-cell-test-pre-run-authorization'],
    prerequisiteGates: ['traceable-current-voltage-temperature-comparison'],
    status: 'blocked',
    phase: 'pre-run',
  },
  {
    id: 'approved-fixture-and-external-cycler-test',
    requiredRecords: ['approved-fixture-and-external-cycler-test-record'],
    prerequisiteGates: ['independent-two-reviewer-cell-test-pre-run-authorization'],
    status: 'blocked',
    phase: 'test-run',
  },
  {
    id: 'independent-two-reviewer-cell-test-post-run-review',
    requiredRecords: ['approved-fixture-and-external-cycler-test-record', 'independent-reviewer-1-post-run-review', 'independent-reviewer-2-post-run-review'],
    prerequisiteGates: ['approved-fixture-and-external-cycler-test'],
    status: 'blocked',
    phase: 'post-run',
  },
];
const unavailableStatuses = new Set(['missing', 'blocked', 'not_started']);
const reviewerDecisionStatuses = new Set(['submitted', 'reviewed', 'accepted']);
const reviewerPhases = [
  { id: 'no-cell-pre-run', recordSuffix: 'no-cell-pre-run-authorization', gateId: 'independent-two-reviewer-no-cell-pre-run-authorization', decision: 'approve' },
  { id: 'no-cell-post-run', recordSuffix: 'no-cell-post-run-review', gateId: 'independent-two-reviewer-no-cell-post-run-review', decision: 'accept' },
  { id: 'cell-test-pre-run', recordSuffix: 'cell-test-pre-run-authorization', gateId: 'independent-two-reviewer-cell-test-pre-run-authorization', decision: 'authorize' },
  { id: 'cell-test-post-run', recordSuffix: 'post-run-review', gateId: 'independent-two-reviewer-cell-test-post-run-review', decision: 'accept' },
];
const reviewerTrustStoreSchema = 'ecocoin.lifecycle-reviewer-trust-store.v1';
const recordAcceptanceSchema = 'ecocoin.lifecycle-record-acceptance.v1';

function assertKeys(value, keys, label) {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value), `${label} must be an object`);
  assert.deepEqual(Object.keys(value).sort(), [...keys].sort(), `${label} has unexpected fields`);
}

function getOneArtifactByName(record, fileName, label) {
  const matches = record.artifacts.filter((artifact) => path.posix.basename(artifact.path) === fileName);
  assert.equal(matches.length, 1, `${label} must include exactly one ${fileName}`);
  return matches[0];
}

function getSharedApprovalIndex(records, indexPath, label) {
  assert.equal(records.length, 2, `${label} must use two reviewer records`);
  assert.equal(path.posix.basename(indexPath), 'approval-package-index.json', `${label} package-index path has an invalid filename`);
  const artifacts = records.map((record) => getOneArtifactByName(record, 'approval-package-index.json', label));
  assert.ok(artifacts.every((artifact) => artifact.path === indexPath), `${label} reviewers must include the same package-index path`);
  assert.equal(artifacts[0].sha256, artifacts[1].sha256, `${label} reviewers must include the same package-index digest`);
  return artifacts[0];
}

function loadTrustedReviewers(trustStorePath, evidenceRoot) {
  assert.ok(typeof trustStorePath === 'string' && trustStorePath.length > 0,
    'accepted physical records require an external trusted reviewer registry path');
  assert.equal(path.isAbsolute(trustStorePath), true, 'trusted reviewer registry path must be absolute');

  const resolvedPolicyPath = trustPolicyPath;
  assert.ok(existsSync(resolvedPolicyPath), 'accepted physical records require a checked-in trusted reviewer policy');
  const policy = JSON.parse(readFileSync(resolvedPolicyPath, 'utf8'));
  assertKeys(policy, ['schema', 'registrySha256', 'status'], 'physical trusted reviewer policy');
  assert.equal(policy.schema, 'ecocoin.lifecycle-physical-trust-policy.v1', 'physical trusted reviewer policy schema is invalid');
  assert.match(policy.registrySha256 ?? '', /^[a-f0-9]{64}$/u,
    'physical trusted reviewer policy has no independently pinned reviewer registry digest');
  assert.equal(policy.status, 'provisioned', 'physical trusted reviewer policy is not provisioned');

  const resolvedPath = realpathSync(trustStorePath);
  const resolvedRepository = realpathSync(root);
  assert.equal(isWithinDirectory(resolvedRepository, resolvedPath), false,
    'trusted reviewer registry must be outside the repository');
  if (evidenceRoot) {
    const resolvedEvidenceRoot = realpathSync(evidenceRoot);
    assert.equal(isWithinDirectory(resolvedEvidenceRoot, resolvedPath), false,
      'trusted reviewer registry must be outside the physical evidence root');
    assert.equal(isWithinDirectory(resolvedPath, resolvedEvidenceRoot), false,
      'trusted reviewer registry cannot contain the physical evidence root');
  }

  const bytes = readFileSync(resolvedPath);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), policy.registrySha256,
    'trusted reviewer registry SHA-256 differs from the checked-in trusted policy');
  const registry = JSON.parse(bytes.toString('utf8'));
  assertKeys(registry, ['schema', 'principals', 'reviewers'], 'trusted reviewer registry');
  assert.equal(registry.schema, reviewerTrustStoreSchema, 'trusted reviewer registry schema is invalid');
  assert.ok(Array.isArray(registry.principals), 'trusted reviewer registry principals must be an array');
  assert.ok(Array.isArray(registry.reviewers), 'trusted reviewer registry reviewers must be an array');
  assert.ok(registry.principals.length > 0, 'trusted reviewer registry must include at least one principal');
  assert.ok(registry.reviewers.length > 0, 'trusted reviewer registry must include at least one reviewer');

  const principalsByIdentity = new Map();
  const organizationByPrincipal = new Map();
  for (const principal of registry.principals) {
    assertKeys(principal, ['principalId', 'aliases', 'organizationId'], 'trusted principal');
    assert.ok(typeof principal.principalId === 'string' && principal.principalId.trim() === principal.principalId && principal.principalId.length > 0,
      'trusted principal ID must be a nonempty trimmed string');
    assert.ok(typeof principal.organizationId === 'string' && principal.organizationId.trim() === principal.organizationId && principal.organizationId.length > 0,
      `${principal.principalId} must identify a trusted organization`);
    assert.ok(Array.isArray(principal.aliases) && principal.aliases.every((alias) => typeof alias === 'string' && alias.trim() === alias && alias.length > 0),
      `${principal.principalId} aliases must be nonempty trimmed strings`);
    for (const identity of [principal.principalId, ...principal.aliases]) {
      assert.ok(!principalsByIdentity.has(identity), `trusted reviewer registry identity ${identity} is duplicated`);
      principalsByIdentity.set(identity, principal.principalId);
    }
    organizationByPrincipal.set(principal.principalId, principal.organizationId);
  }

  const reviewers = new Map();
  const publicKeyFingerprints = new Set();
  const reviewerPrincipals = new Set();
  for (const reviewer of registry.reviewers) {
    assertKeys(reviewer, [
      'reviewerId', 'principalId', 'organizationId', 'independentFromImplementation',
      'competencyReference', 'authorizedRecordIds', 'authorizedPhases', 'publicKeyPem',
    ], 'trusted reviewer');
    assert.ok(typeof reviewer.reviewerId === 'string' && reviewer.reviewerId.trim() === reviewer.reviewerId && reviewer.reviewerId.length > 0,
      'trusted reviewer ID must be a nonempty trimmed string');
    assert.ok(typeof reviewer.principalId === 'string' && principalsByIdentity.has(reviewer.principalId),
      `${reviewer.reviewerId} must reference a trusted principal`);
    const principalId = principalsByIdentity.get(reviewer.principalId);
    assert.ok(!reviewerPrincipals.has(principalId), `${principalId} must not have multiple trusted reviewer key IDs`);
    reviewerPrincipals.add(principalId);
    assert.equal(reviewer.organizationId, organizationByPrincipal.get(principalId),
      `${reviewer.reviewerId} organization differs from its trusted principal`);
    assert.equal(reviewer.independentFromImplementation, true,
      `${reviewer.reviewerId} must be attested independent from implementation`);
    assert.ok(typeof reviewer.competencyReference === 'string' && reviewer.competencyReference.trim().length > 0,
      `${reviewer.reviewerId} must identify a qualification record`);
    assert.ok(Array.isArray(reviewer.authorizedRecordIds) && reviewer.authorizedRecordIds.every((recordId) => expectedRecordIds.includes(recordId)),
      `${reviewer.reviewerId} authorized record IDs are invalid`);
    assert.ok(Array.isArray(reviewer.authorizedPhases) && reviewer.authorizedPhases.every((phase) => reviewerPhases.some((candidate) => candidate.id === phase)),
      `${reviewer.reviewerId} authorized phases are invalid`);
    assert.ok(typeof reviewer.publicKeyPem === 'string' && reviewer.publicKeyPem.length > 0,
      `${reviewer.reviewerId} must include a public key`);
    assert.ok(!reviewers.has(reviewer.reviewerId), `trusted reviewer ID ${reviewer.reviewerId} is duplicated`);
    const publicKey = createPublicKey(reviewer.publicKeyPem);
    assert.equal(publicKey.asymmetricKeyType, 'ed25519', `${reviewer.reviewerId} must use an Ed25519 public key`);
    const keyFingerprint = createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex');
    assert.ok(!publicKeyFingerprints.has(keyFingerprint), `${reviewer.reviewerId} duplicates another trusted reviewer's public key`);
    publicKeyFingerprints.add(keyFingerprint);
    reviewers.set(reviewer.reviewerId, {
      principalId,
      organizationId: reviewer.organizationId,
      independentFromImplementation: reviewer.independentFromImplementation,
      competencyReference: reviewer.competencyReference,
      authorizedRecordIds: reviewer.authorizedRecordIds,
      authorizedPhases: reviewer.authorizedPhases,
      publicKey,
    });
  }
  return { reviewers, principalsByIdentity, organizationByPrincipal };
}

function verifyDetachedSignature(bytes, signature, reviewer, label) {
  assert.equal(verify(null, bytes, reviewer.publicKey, signature), true, `${label} Ed25519 signature is invalid`);
}

function readApprovedArtifactBytes(artifactPath, artifact, label) {
  const resolvedPath = realpathSync(artifactPath);
  const descriptor = openSync(resolvedPath, 'r');
  let bytes;
  try {
    const before = fstatSync(descriptor);
    assert.ok(before.isFile(), `${label} evidence artifact must be a file`);
    bytes = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < before.size) {
      const bytesRead = readSync(descriptor, bytes, offset, before.size - offset, offset);
      assert.ok(bytesRead > 0, `${label} changed or was truncated while being read`);
      offset += bytesRead;
    }
    const after = fstatSync(descriptor);
    assert.equal(after.size, before.size, `${label} changed size while being read`);
    assert.equal(after.mtimeMs, before.mtimeMs, `${label} changed while being read`);
  } finally {
    closeSync(descriptor);
  }
  assert.equal(createHash('sha256').update(bytes).digest('hex'), artifact.sha256,
    `${label} SHA-256 differs from the accepted manifest digest`);
  return bytes;
}

function getSubjectAttachmentDigest(record, excludedNames) {
  const subjectAttachments = record.artifacts
    .filter((artifact) => !excludedNames.has(path.posix.basename(artifact.path)))
    .map((artifact) => ({ path: artifact.path, sha256: artifact.sha256, revision: artifact.revision }))
    .sort((first, second) => first.path < second.path ? -1 : first.path > second.path ? 1 : 0);
  assert.ok(subjectAttachments.length > 0, `${record.id} must contain subject evidence attachments`);
  return createHash('sha256').update(JSON.stringify(subjectAttachments)).digest('hex');
}

function validateAcceptedRecord(record, trustedReviewers, verifiedArtifactBytes) {
  if (record.status !== 'accepted' || record.id.startsWith('independent-reviewer-')) return;

  assert.equal(record.reviewerIds.length, 1, `${record.id} requires exactly one authenticated record-acceptance reviewer`);
  const reviewer = trustedReviewers.reviewers.get(record.reviewerIds[0]);
  assert.ok(reviewer, `${record.id} reviewer is absent from the trusted reviewer registry`);
  assert.ok(reviewer.authorizedRecordIds.includes(record.id), `${record.id} reviewer is not authorized to accept this record type`);
  const ownerPrincipalId = trustedReviewers.principalsByIdentity.get(record.owner);
  assert.ok(ownerPrincipalId, `${record.id} owner is absent from the trusted principal registry`);
  assert.notEqual(reviewer.principalId, ownerPrincipalId, `${record.id} owner cannot accept their own evidence`);
  assert.notEqual(reviewer.organizationId, trustedReviewers.organizationByPrincipal.get(ownerPrincipalId),
    `${record.id} acceptance reviewer must be outside the owner organization`);

  const label = `${record.id} record acceptance`;
  const decisionArtifact = getOneArtifactByName(record, 'record-acceptance.json', label);
  const signatureArtifact = getOneArtifactByName(record, 'record-acceptance.sig', label);
  const decisionBytes = verifiedArtifactBytes.get(decisionArtifact.path);
  const signatureBytes = verifiedArtifactBytes.get(signatureArtifact.path);
  assert.ok(decisionBytes && signatureBytes, `${label} decision and signature were not included in the verified evidence snapshot`);
  const decision = parseArtifactJson(decisionBytes, label);
  assertKeys(decision, ['schema', 'recordId', 'decision', 'owner', 'reviewerId', 'signedAtUtc', 'subjectAttachmentsSha256'], label);
  assert.equal(decision.schema, recordAcceptanceSchema, `${label} schema is invalid`);
  assert.equal(decision.recordId, record.id, `${label} record ID differs`);
  assert.equal(decision.decision, 'accept', `${label} decision must be accept`);
  assert.equal(decision.owner, record.owner, `${label} signed owner differs from the manifest`);
  assert.equal(decision.reviewerId, record.reviewerIds[0], `${label} signed reviewer key ID differs from the manifest reviewer ID`);
  assert.equal(decision.signedAtUtc, record.recordedAt, `${label} signed time differs from the manifest`);
  assert.match(decision.signedAtUtc, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u, `${label} signed time must be UTC`);
  assert.equal(decision.subjectAttachmentsSha256, getSubjectAttachmentDigest(record, new Set(['record-acceptance.json', 'record-acceptance.sig'])),
    `${label} does not bind the accepted subject attachments`);
  assert.equal(decisionArtifact.path, record.artifacts.find((artifact) => path.posix.basename(artifact.path) === 'record-acceptance.json')?.path,
    `${label} acceptance JSON path is ambiguous`);
  verifyDetachedSignature(decisionBytes, signatureBytes, reviewer, label);
}

function parseArtifactJson(bytes, label) {
  let value;
  try {
    value = JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    assert.fail(`${label} must be readable JSON: ${error.message}`);
  }
  assert.ok(value && typeof value === 'object' && !Array.isArray(value), `${label} must be a JSON object`);
  return value;
}

function compareApprovalAttachments(index, records, excludedRecordIds = new Set(), excludedIndexPath) {
  assertKeys(index, ['schemaVersion', 'phase', 'attachments'], 'approval package index');
  assert.equal(index.schemaVersion, 1);
  assert.ok(Array.isArray(index.attachments), 'approval package index attachments must be an array');
  const packageRecords = records.filter((record) => !excludedRecordIds.has(record.id));
  for (const record of packageRecords) {
    assert.ok(record.artifacts.every((artifact) => artifact.path !== excludedIndexPath),
      `${record.id} subject attachment cannot reuse the shared approval-package index path`);
  }
  const expectedAttachments = packageRecords.flatMap((record) => record.artifacts.map((artifact) => ({
    manifestId: record.id,
    path: artifact.path,
    sha256: artifact.sha256,
    revision: artifact.revision,
  }))).sort((first, second) => {
    const recordOrder = first.manifestId < second.manifestId ? -1 : first.manifestId > second.manifestId ? 1 : 0;
    return recordOrder || (first.path < second.path ? -1 : first.path > second.path ? 1 : 0);
  });
  assert.deepEqual(index.attachments, expectedAttachments, 'approval package index must enumerate every subject attachment exactly');
}

function getApprovalPackageRecords(gateId, gateById, recordById, excludedRecordIds, seenGates = new Set(), seenRecords = new Set()) {
  if (seenGates.has(gateId)) return [...seenRecords].map((recordId) => recordById.get(recordId));
  seenGates.add(gateId);
  const gate = gateById.get(gateId);
  for (const prerequisiteId of gate.prerequisiteGates) {
    getApprovalPackageRecords(prerequisiteId, gateById, recordById, excludedRecordIds, seenGates, seenRecords);
  }
  for (const recordId of gate.requiredRecords) {
    if (!excludedRecordIds.has(recordId)) seenRecords.add(recordId);
  }
  return [...seenRecords].map((recordId) => recordById.get(recordId));
}

function validateAcceptedReviewerPhase(phase, recordById, gateById, verifiedArtifactBytes, trustedReviewers) {
  const firstApproval = recordById.get(`independent-reviewer-1-${phase.recordSuffix}`);
  const secondApproval = recordById.get(`independent-reviewer-2-${phase.recordSuffix}`);
  if (firstApproval.status !== 'accepted' && secondApproval.status !== 'accepted') return;

  assert.equal(firstApproval.status, 'accepted', `both ${phase.id} reviewer records must be accepted together`);
  assert.equal(secondApproval.status, 'accepted', `both ${phase.id} reviewer records must be accepted together`);
  assert.equal(gateById.get(phase.gateId).status, 'passed', `${phase.id} gate must be passed when both reviewer decisions are accepted`);
  assert.equal(firstApproval.reviewerIds.length, 1, `${phase.id} reviewer 1 record must identify one signer`);
  assert.equal(secondApproval.reviewerIds.length, 1, `${phase.id} reviewer 2 record must identify one signer`);
  assert.notEqual(firstApproval.owner, secondApproval.owner, `${phase.id} reviewer record owners must differ`);
  assert.notEqual(firstApproval.reviewerIds[0], secondApproval.reviewerIds[0], `${phase.id} reviewer IDs must differ`);

  const phaseGate = gateById.get(phase.gateId);
  assert.ok(phaseGate, `${phase.id} must map to a physical gate`);
  for (const prerequisiteId of phaseGate.prerequisiteGates) {
    assert.equal(gateById.get(prerequisiteId).status, 'passed', `${phase.id} reviewer approval requires passed prerequisite ${prerequisiteId}`);
  }
  const currentReviewerRecordIds = new Set([firstApproval.id, secondApproval.id]);
  for (const reviewerPhase of reviewerPhases) {
    if (reviewerPhase.id === phase.id) continue;
    if (phaseGate.requiredRecords.some((recordId) => recordId.endsWith(reviewerPhase.recordSuffix))) {
      currentReviewerRecordIds.add(`independent-reviewer-1-${reviewerPhase.recordSuffix}`);
      currentReviewerRecordIds.add(`independent-reviewer-2-${reviewerPhase.recordSuffix}`);
    }
  }
  const packageRecords = getApprovalPackageRecords(phase.gateId, gateById, recordById, currentReviewerRecordIds);
  for (const record of packageRecords) {
    assert.equal(record.status, 'accepted', `${phase.id} reviewer approval requires accepted prerequisite record ${record.id}`);
  }

  const decisions = [firstApproval, secondApproval].map((approval, reviewerIndex) => {
    const label = `${phase.id} reviewer ${reviewerIndex + 1} decision`;
    const decisionArtifact = getOneArtifactByName(approval, 'approval-decision.json', label);
    const decisionBytes = verifiedArtifactBytes.get(decisionArtifact.path);
    assert.ok(decisionBytes, `${label} decision was not included in the verified evidence snapshot`);
    const decision = parseArtifactJson(decisionBytes, label);
    assertKeys(decision, [
      'schema', 'phase', 'decision', 'conditions', 'reviewerId', 'owner', 'signedAtUtc', 'approvalPackageIndexPath',
      'approvalPackageIndexSha256', 'signatureArtifactPath', 'signatureReference',
    ], label);
    assert.equal(decision.schema, 'ecocoin.lifecycle-review-decision.v1', `${label} schema is invalid`);
    assert.equal(decision.phase, phase.id, `${label} phase is invalid`);
    assert.equal(decision.decision, phase.decision, `${label} must contain the final unqualified ${phase.decision} decision`);
    assert.ok(Array.isArray(decision.conditions), `${label} conditions must be an array`);
    assert.equal(decision.conditions.length, 0, `${label} must have no open approval conditions`);
    assert.equal(typeof decision.reviewerId, 'string', `${label} reviewer ID must be a string`);
    assert.equal(decision.reviewerId.trim(), decision.reviewerId, `${label} reviewer ID cannot have surrounding whitespace`);
    assert.equal(decision.reviewerId, approval.reviewerIds[0], `${label} signed reviewer key ID differs from the manifest reviewer ID`);
    assert.equal(decision.owner, approval.owner, `${label} signed owner differs from the reviewer record`);
    assert.equal(decision.signedAtUtc, approval.recordedAt, `${label} signed time differs from the manifest record time`);
    assert.match(decision.signedAtUtc, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u, `${label} signed time must be UTC`);
    assert.equal(typeof decision.approvalPackageIndexPath, 'string', `${label} must identify a shared package-index path`);
    const indexArtifact = getSharedApprovalIndex([firstApproval, secondApproval], decision.approvalPackageIndexPath, label);
    assert.equal(typeof decision.signatureReference, 'string', `${label} signature reference must be a string`);
    assert.ok(decision.signatureReference.trim().length > 0, `${label} requires an external signature reference`);
    assert.match(decision.approvalPackageIndexSha256, /^[a-f0-9]{64}$/u, `${label} package-index digest is invalid`);
    assert.ok(typeof decision.signatureArtifactPath === 'string' && decision.signatureArtifactPath.trim().length > 0, `${label} requires a signature artifact path`);
    assert.ok(typeof decision.signatureReference === 'string' && decision.signatureReference.trim().length > 0, `${label} requires an external signature reference`);
    assert.ok(approval.artifacts.some((artifact) => artifact.path === decision.signatureArtifactPath), `${label} signature artifact must be listed in its manifest record`);
    assert.notEqual(decision.signatureArtifactPath, decisionArtifact.path, `${label} signature artifact must be separate from its metadata JSON`);
    assert.notEqual(decision.signatureArtifactPath, indexArtifact.path, `${label} signature artifact must be separate from its package index`);
    const reviewer = trustedReviewers.reviewers.get(approval.reviewerIds[0]);
    assert.ok(reviewer, `${label} reviewer is absent from the trusted reviewer registry`);
    assert.ok(reviewer.authorizedPhases.includes(phase.id), `${label} reviewer is not authorized for this phase`);
    assert.ok(reviewer.authorizedRecordIds.includes(approval.id), `${label} reviewer is not authorized for this reviewer record`);
    const ownerPrincipalId = trustedReviewers.principalsByIdentity.get(approval.owner);
    assert.ok(ownerPrincipalId, `${label} record owner is absent from the trusted principal registry`);
    assert.notEqual(reviewer.principalId, ownerPrincipalId, `${label} reviewer must be independent from the record owner`);
    assert.notEqual(reviewer.organizationId, trustedReviewers.organizationByPrincipal.get(ownerPrincipalId),
      `${label} reviewer must be outside the record owner's organization`);

    const indexBytes = verifiedArtifactBytes.get(indexArtifact.path);
    assert.ok(indexBytes, `${label} package index was not included in the verified evidence snapshot`);
    const packageIndex = parseArtifactJson(indexBytes, `${label} package index`);
    assert.equal(packageIndex.phase, phase.id, `${label} package-index phase is invalid`);
    assert.equal(createHash('sha256').update(indexBytes).digest('hex'), decision.approvalPackageIndexSha256, `${label} package-index digest differs from the signed decision`);
    const signatureArtifact = approval.artifacts.find((artifact) => artifact.path === decision.signatureArtifactPath);
    assert.ok(signatureArtifact, `${label} signature artifact must be listed in its manifest record`);
    const signatureBytes = verifiedArtifactBytes.get(signatureArtifact.path);
    assert.ok(signatureBytes, `${label} signature was not included in the verified evidence snapshot`);
    verifyDetachedSignature(decisionBytes, signatureBytes, reviewer, label);
    compareApprovalAttachments(packageIndex, packageRecords, currentReviewerRecordIds, indexArtifact.path);
    return { decision, indexArtifact, decisionArtifact, reviewer };
  });

  assert.equal(decisions[0].decision.approvalPackageIndexPath, decisions[1].decision.approvalPackageIndexPath, `${phase.id} reviewers must cite the same package index`);
  assert.equal(decisions[0].decision.approvalPackageIndexSha256, decisions[1].decision.approvalPackageIndexSha256, `${phase.id} reviewers must cite the same package-index digest`);
  assert.notEqual(decisions[0].decisionArtifact.path, decisions[1].decisionArtifact.path, `${phase.id} reviewers must have separate decision artifacts`);
  assert.notEqual(decisions[0].decision.signatureArtifactPath, decisions[1].decision.signatureArtifactPath, `${phase.id} reviewers must have separate signature artifacts`);
  assert.notEqual(decisions[0].reviewer.principalId, decisions[1].reviewer.principalId, `${phase.id} reviewers must be different trusted principals`);
  assert.notEqual(decisions[0].reviewer.organizationId, decisions[1].reviewer.organizationId, `${phase.id} reviewers must be from different trusted organizations`);
}

function isWithinDirectory(directory, candidate) {
  const relativePath = path.relative(directory, candidate);
  return relativePath === '' || (
    relativePath !== '..' &&
    !relativePath.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relativePath)
  );
}

function validateBlockedIntake(manifest, {
  evidenceRoot = null,
  trustedReviewerRegistryPath = null,
} = {}) {
  assertKeys(manifest, ['schemaVersion', 'classification', 'physicalClaimsAllowed', 'createdOn', 'records', 'gates'], 'manifest');
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.classification, 'physical evidence intake; software-only and virtual evidence excluded');
  assert.equal(manifest.physicalClaimsAllowed, false, 'physicalClaimsAllowed must remain false');
  assert.match(manifest.createdOn, /^\d{4}-\d{2}-\d{2}$/u);
  const createdOn = new Date(`${manifest.createdOn}T00:00:00Z`);
  assert.equal(Number.isNaN(createdOn.getTime()), false, 'createdOn must be a valid UTC date');
  assert.equal(createdOn.toISOString().slice(0, 10), manifest.createdOn, 'createdOn must be a real calendar date');

  assert.deepEqual(manifest.records.map((record) => record.id), expectedRecordIds, 'physical records must be complete and ordered');
  const recordById = new Map();
  const verifiedArtifactBytes = new Map();
  const sharedControlPaths = new Map();
  for (const phase of reviewerPhases) {
    const first = manifest.records.find((record) => record.id === `independent-reviewer-1-${phase.recordSuffix}`);
    const second = manifest.records.find((record) => record.id === `independent-reviewer-2-${phase.recordSuffix}`);
    if (reviewerDecisionStatuses.has(first.status) && reviewerDecisionStatuses.has(second.status)) {
      const firstIndex = getOneArtifactByName(first, 'approval-package-index.json', phase.id);
      const secondIndex = getOneArtifactByName(second, 'approval-package-index.json', phase.id);
      assert.equal(firstIndex.path, secondIndex.path, `${phase.id} reviewers must include the same phase package index`);
      assert.equal(firstIndex.sha256, secondIndex.sha256, `${phase.id} reviewers must include the same phase package-index digest`);
      assert.ok(!sharedControlPaths.has(firstIndex.path), `${phase.id} approval index path is already assigned to another reviewer pair`);
      sharedControlPaths.set(firstIndex.path, new Set([first.id, second.id]));
    }
  }
  let trustedReviewers = null;
  for (const record of manifest.records) {
    assertKeys(record, ['id', 'status', 'artifacts', 'recordedAt', 'owner', 'reviewerIds'], `${record.id} record`);
    assert.ok(['missing', 'blocked', 'not_started', 'submitted', 'reviewed', 'accepted'].includes(record.status), `${record.id} has invalid status`);
    assert.ok(Array.isArray(record.reviewerIds), `${record.id} reviewerIds must be an array`);
    assert.ok(record.reviewerIds.every((id) => typeof id === 'string' && id.trim().length > 0 && id.trim() === id), `${record.id} reviewer IDs must be nonempty, trimmed strings`);
    assert.equal(new Set(record.reviewerIds).size, record.reviewerIds.length, `${record.id} reviewer IDs must be unique`);
    assert.ok(Array.isArray(record.artifacts), `${record.id} artifacts must be an array`);
    if (unavailableStatuses.has(record.status)) {
      assert.deepEqual(record.artifacts, [], `${record.id} unavailable record cannot claim artifacts`);
      assert.equal(record.recordedAt, null, `${record.id} unavailable record cannot claim a timestamp`);
      assert.equal(record.owner, null, `${record.id} unavailable record cannot claim an owner`);
      assert.deepEqual(record.reviewerIds, [], `${record.id} unavailable record cannot claim reviewers`);
    } else {
      assert.ok(record.artifacts.length > 0, `${record.id} must list at least one artifact`);
      assert.equal(typeof record.recordedAt, 'string', `${record.id} must have a UTC timestamp`);
      assert.match(record.recordedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u, `${record.id} must have a UTC timestamp`);
      const recordedAt = new Date(record.recordedAt);
      assert.equal(Number.isNaN(recordedAt.getTime()), false, `${record.id} timestamp must be valid`);
      assert.equal(recordedAt.toISOString().replace('.000Z', 'Z'), record.recordedAt, `${record.id} timestamp must be a real UTC instant`);
      assert.equal(typeof record.owner, 'string', `${record.id} must identify an owner`);
      assert.ok(record.owner.trim().length > 0, `${record.id} owner cannot be empty`);
      assert.equal(record.owner.trim(), record.owner, `${record.id} owner cannot have surrounding whitespace`);
      if (record.status === 'reviewed' || record.status === 'accepted') {
        assert.ok(record.reviewerIds.length > 0, `${record.id} reviewed record requires reviewer IDs`);
      }
      if (record.status === 'accepted') {
        assert.ok(record.reviewerIds.every((reviewerId) => reviewerId !== record.owner), `${record.id} acceptance reviewer must differ from the record owner`);
      }

      const artifactPaths = new Set();
      for (const artifact of record.artifacts) {
        assertKeys(artifact, ['path', 'sha256', 'revision'], `${record.id} artifact`);
        assert.equal(typeof artifact.path, 'string', `${record.id} artifact path must be a string`);
        assert.ok(artifact.path.length > 0, `${record.id} artifact path cannot be empty`);
        assert.equal(path.isAbsolute(artifact.path), false, `${record.id} artifact path must be relative`);
        assert.equal(artifact.path.includes('\\'), false, `${record.id} artifact path must use forward slashes`);
        assert.equal(path.posix.normalize(artifact.path), artifact.path, `${record.id} artifact path must be normalized`);
        assert.equal(artifact.path === '..' || artifact.path.startsWith('../'), false, `${record.id} artifact cannot escape the evidence root`);
        assert.ok(!artifactPaths.has(artifact.path), `${record.id} artifact paths must be unique`);
        artifactPaths.add(artifact.path);
        assert.equal(typeof artifact.sha256, 'string', `${record.id} artifact must have a SHA-256`);
        assert.match(artifact.sha256, /^[a-f0-9]{64}$/u, `${record.id} artifact SHA-256 must be lowercase hexadecimal`);
        assert.equal(typeof artifact.revision, 'string', `${record.id} artifact revision must be a string`);
        assert.ok(artifact.revision.length > 0, `${record.id} artifact revision cannot be empty`);

        assert.equal(typeof evidenceRoot, 'string', `${record.id} requires an external evidence root for hash verification`);
        assert.equal(path.isAbsolute(evidenceRoot), true, 'evidence root must be an absolute path');
        const resolvedEvidenceRoot = realpathSync(evidenceRoot);
        const resolvedRepository = realpathSync(root);
        assert.ok(statSync(resolvedEvidenceRoot).isDirectory(), 'evidence root must be a directory');
        assert.equal(isWithinDirectory(resolvedRepository, resolvedEvidenceRoot), false,
          'physical evidence root must be outside the repository');
        assert.equal(isWithinDirectory(resolvedEvidenceRoot, resolvedRepository), false,
          'physical evidence root cannot contain the repository');
        const artifactPath = path.resolve(resolvedEvidenceRoot, ...artifact.path.split('/'));
        assert.equal(isWithinDirectory(resolvedEvidenceRoot, artifactPath), true, `${record.id} evidence path escapes the evidence root`);
        assert.equal(isWithinDirectory(resolvedRepository, artifactPath), false, `${record.id} evidence path cannot point into the repository`);
        assert.ok(existsSync(artifactPath), `${record.id} evidence file does not exist`);
        const resolvedArtifact = realpathSync(artifactPath);
        assert.equal(isWithinDirectory(resolvedEvidenceRoot, resolvedArtifact), true, `${record.id} evidence symlink escapes the evidence root`);
        assert.equal(isWithinDirectory(resolvedRepository, resolvedArtifact), false, `${record.id} evidence symlink points into the repository`);
        assert.ok(statSync(resolvedArtifact).isFile(), `${record.id} evidence artifact must be a file`);
        const artifactBytes = readApprovedArtifactBytes(resolvedArtifact, artifact, `${record.id} evidence file`);
        const sharedReviewerRecordIds = sharedControlPaths.get(artifact.path);
        assert.ok(!sharedReviewerRecordIds || sharedReviewerRecordIds.has(record.id),
          `${record.id} artifact cannot use a shared approval-package index path owned by another record`);
        assert.ok(!verifiedArtifactBytes.has(artifact.path) || sharedReviewerRecordIds?.has(record.id),
          `${record.id} artifact path is duplicated across manifest records`);
        if (verifiedArtifactBytes.has(artifact.path)) {
          assert.deepEqual(artifactBytes, verifiedArtifactBytes.get(artifact.path), `${record.id} shared artifact changed between manifest records`);
        }
        verifiedArtifactBytes.set(artifact.path, artifactBytes);
      }
    }
    if (record.status === 'accepted') {
      trustedReviewers ??= loadTrustedReviewers(trustedReviewerRegistryPath, evidenceRoot);
      validateAcceptedRecord(record, trustedReviewers, verifiedArtifactBytes);
    }
    recordById.set(record.id, record);
  }

  assert.deepEqual(
    manifest.gates.map(({ id, requiredRecords, prerequisiteGates, phase }) => ({ id, requiredRecords, prerequisiteGates, phase })),
    expectedGates.map(({ id, requiredRecords, prerequisiteGates, phase }) => ({ id, requiredRecords, prerequisiteGates, phase })),
    'physical gate IDs, record requirements, prerequisites, and phases must match the reviewed schema',
  );
  const gateById = new Map(manifest.gates.map((gate) => [gate.id, gate]));
  for (const gate of manifest.gates) {
    assertKeys(gate, ['id', 'requiredRecords', 'prerequisiteGates', 'status', 'phase'], `${gate.id} gate`);
    assert.ok(['blocked', 'not_started', 'passed'].includes(gate.status), `${gate.id} has invalid status`);
    assert.ok(Array.isArray(gate.requiredRecords) && gate.requiredRecords.length > 0, `${gate.id} must list required records`);
    assert.ok(Array.isArray(gate.prerequisiteGates), `${gate.id} prerequisite gates must be an array`);
    assert.ok(['pre-run', 'test-run', 'post-run'].includes(gate.phase), `${gate.id} has an invalid phase`);
    for (const recordId of gate.requiredRecords) assert.ok(recordById.has(recordId), `${gate.id} references unknown record ${recordId}`);
    for (const prerequisiteId of gate.prerequisiteGates) {
      assert.ok(expectedGates.some((expected) => expected.id === prerequisiteId), `${gate.id} references unknown prerequisite gate ${prerequisiteId}`);
      assert.ok(gateById.get(prerequisiteId).status === 'passed' || gate.status !== 'passed', `${gate.id} cannot pass before prerequisite ${prerequisiteId}`);
    }
    if (gate.status === 'passed') {
      for (const recordId of gate.requiredRecords) {
        assert.equal(recordById.get(recordId).status, 'accepted', `${gate.id} cannot pass until ${recordId} is accepted`);
      }
    }
    if (gate.status === 'not_started') {
      assert.equal(gate.phase, 'test-run', `${gate.id} may be not_started only for a test-run gate`);
      assert.ok(gate.requiredRecords.some((recordId) => unavailableStatuses.has(recordById.get(recordId).status)), `${gate.id} cannot be not_started when every required record is available`);
    }
  }
  for (const phase of reviewerPhases) {
    validateAcceptedReviewerPhase(phase, recordById, gateById, verifiedArtifactBytes, trustedReviewers);
  }
  assert.equal(new Set(manifest.gates.map((gate) => gate.id)).size, expectedGates.length, 'physical gates must be unique');

  return {
    physicalClaimsAllowed: false,
    requiredRecords: manifest.records.length,
    missingRecords: manifest.records.filter((record) => unavailableStatuses.has(record.status)).length,
    physicalGatesBlocked: manifest.gates.filter((gate) => gate.status === 'blocked').length,
    physicalGatesNotStarted: manifest.gates.filter((gate) => gate.status === 'not_started').length,
    physicalGatesPassed: manifest.gates.filter((gate) => gate.status === 'passed').length,
  };
}

function validatePhysicalEvidence({
  filePath = manifestPath,
  evidenceRoot = null,
  trustedReviewerRegistryPath = process.env.ECOCOIN_TRUSTED_REVIEWER_REGISTRY_PATH ?? null,
} = {}) {
  return validateBlockedIntake(JSON.parse(readFileSync(filePath, 'utf8')), {
    evidenceRoot,
    trustedReviewerRegistryPath,
  });
}

function getTrustStoreArguments(args) {
  const registryPathIndex = args.indexOf('--trusted-reviewer-registry');
  if (registryPathIndex >= 0 && !args[registryPathIndex + 1]) {
    throw new Error('--trusted-reviewer-registry requires an absolute file path');
  }
  const trustedReviewerRegistryPath = registryPathIndex >= 0
    ? args[registryPathIndex + 1]
    : process.env.ECOCOIN_TRUSTED_REVIEWER_REGISTRY_PATH ?? null;
  if (registryPathIndex >= 0) assert.equal(path.isAbsolute(trustedReviewerRegistryPath), true,
    '--trusted-reviewer-registry requires an absolute file path');
  return { trustedReviewerRegistryPath };
}

if (require.main === module) {
  try {
    const rootIndex = process.argv.indexOf('--evidence-root');
    const manifestIndex = process.argv.indexOf('--manifest');
    if (rootIndex >= 0 && (!process.argv[rootIndex + 1] || !path.isAbsolute(process.argv[rootIndex + 1]))) {
      throw new Error('--evidence-root requires an absolute path');
    }
    if (manifestIndex >= 0 && !process.argv[manifestIndex + 1]) throw new Error('--manifest requires a manifest file path');
    const trustStore = getTrustStoreArguments(process.argv);
    process.stdout.write(`${JSON.stringify(validatePhysicalEvidence({
      filePath: manifestIndex < 0 ? manifestPath : path.resolve(process.argv[manifestIndex + 1]),
      evidenceRoot: rootIndex < 0 ? null : process.argv[rootIndex + 1],
      ...trustStore,
    }), null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`Physical lifecycle evidence validation failed: ${error.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { validateBlockedIntake, validatePhysicalEvidence };

'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { existsSync, realpathSync, readFileSync, statSync } = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const manifestPath = path.join(root, 'docs', 'lifecycle-physical-evidence-manifest.json');
const expectedRecordIds = [
  'carrier-schematic-and-layout',
  'fixture-force-current-schematic',
  'isolation-boundary-analysis',
  'host-usb-isolation-configuration',
  'shunt-selection-and-rating',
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
    requiredRecords: ['isolation-boundary-analysis', 'host-usb-isolation-configuration'],
    prerequisiteGates: ['purchased-carrier-schematic-review'],
    status: 'blocked',
    phase: 'pre-run',
  },
  {
    id: 'independent-two-reviewer-no-cell-pre-run-authorization',
    requiredRecords: ['approved-no-cell-commissioning-sop', 'calibration-certificates', 'independent-reviewer-1-no-cell-pre-run-authorization', 'independent-reviewer-2-no-cell-pre-run-authorization'],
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
    requiredRecords: ['no-cell-commissioning-report', 'no-cell-operator-invocation-attestation', 'independent-reviewer-1-no-cell-post-run-review', 'independent-reviewer-2-no-cell-post-run-review'],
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

function assertKeys(value, keys, label) {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value), `${label} must be an object`);
  assert.deepEqual(Object.keys(value).sort(), [...keys].sort(), `${label} has unexpected fields`);
}

function isWithinDirectory(directory, candidate) {
  const relativePath = path.relative(directory, candidate);
  return relativePath === '' || (
    relativePath !== '..' &&
    !relativePath.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relativePath)
  );
}

function validateBlockedIntake(manifest, { repoRoot = root, evidenceRoot = null } = {}) {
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
  for (const record of manifest.records) {
    assertKeys(record, ['id', 'status', 'artifacts', 'recordedAt', 'owner', 'reviewerIds'], `${record.id} record`);
    assert.ok(['missing', 'blocked', 'not_started', 'submitted', 'reviewed', 'accepted'].includes(record.status), `${record.id} has invalid status`);
    assert.ok(Array.isArray(record.reviewerIds), `${record.id} reviewerIds must be an array`);
    assert.ok(record.reviewerIds.every((id) => typeof id === 'string' && id.length > 0), `${record.id} reviewer IDs must be nonempty strings`);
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
      assert.ok(record.owner.length > 0, `${record.id} owner cannot be empty`);
      if (record.status === 'reviewed' || record.status === 'accepted') {
        assert.ok(record.reviewerIds.length > 0, `${record.id} reviewed record requires reviewer IDs`);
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
        const resolvedRepository = realpathSync(repoRoot);
        assert.ok(statSync(resolvedEvidenceRoot).isDirectory(), 'evidence root must be a directory');
        assert.equal(isWithinDirectory(resolvedRepository, resolvedEvidenceRoot), false,
          'physical evidence root must be outside the repository');
        const artifactPath = path.resolve(resolvedEvidenceRoot, ...artifact.path.split('/'));
        assert.equal(isWithinDirectory(resolvedEvidenceRoot, artifactPath), true, `${record.id} evidence path escapes the evidence root`);
        assert.ok(existsSync(artifactPath), `${record.id} evidence file does not exist`);
        const resolvedArtifact = realpathSync(artifactPath);
        assert.equal(isWithinDirectory(resolvedEvidenceRoot, resolvedArtifact), true, `${record.id} evidence symlink escapes the evidence root`);
        assert.ok(statSync(resolvedArtifact).isFile(), `${record.id} evidence artifact must be a file`);
        const actualSha256 = createHash('sha256').update(readFileSync(resolvedArtifact)).digest('hex');
        assert.equal(artifact.sha256, actualSha256, `${record.id} evidence file SHA-256 differs`);
      }
    }
    recordById.set(record.id, record);
  }

  assert.deepEqual(manifest.gates, expectedGates, 'physical gate requirements and blocked statuses must match the reviewed schema');
  for (const gate of manifest.gates) {
    assertKeys(gate, ['id', 'requiredRecords', 'prerequisiteGates', 'status', 'phase'], `${gate.id} gate`);
    assert.ok(['blocked', 'not_started'].includes(gate.status), `${gate.id} must remain blocked until independent hardware release review`);
    assert.ok(Array.isArray(gate.requiredRecords) && gate.requiredRecords.length > 0, `${gate.id} must list required records`);
    assert.ok(Array.isArray(gate.prerequisiteGates), `${gate.id} prerequisite gates must be an array`);
    assert.ok(['pre-run', 'test-run', 'post-run'].includes(gate.phase), `${gate.id} has an invalid phase`);
    for (const recordId of gate.requiredRecords) assert.ok(recordById.has(recordId), `${gate.id} references unknown record ${recordId}`);
    for (const prerequisiteId of gate.prerequisiteGates) {
      assert.ok(expectedGates.some((expected) => expected.id === prerequisiteId), `${gate.id} references unknown prerequisite gate ${prerequisiteId}`);
    }
  }
  const reviewerPairs = [
    ['no-cell-pre-run', 'no-cell-pre-run-authorization'],
    ['no-cell-post-run', 'no-cell-post-run-review'],
    ['cell-test-pre-run', 'cell-test-pre-run-authorization'],
    ['cell-test-post-run', 'post-run-review'],
  ];
  for (const [phase, recordSuffix] of reviewerPairs) {
    const firstApproval = recordById.get(`independent-reviewer-1-${recordSuffix}`);
    const secondApproval = recordById.get(`independent-reviewer-2-${recordSuffix}`);
    if (firstApproval.status === 'accepted' || secondApproval.status === 'accepted') {
      assert.equal(firstApproval.status, 'accepted', `both ${phase} reviewer records must be accepted together`);
      assert.equal(secondApproval.status, 'accepted', `both ${phase} reviewer records must be accepted together`);
      assert.equal(firstApproval.reviewerIds.length, 1, `${phase} reviewer 1 record must be signed by one reviewer`);
      assert.equal(secondApproval.reviewerIds.length, 1, `${phase} reviewer 2 record must be signed by one reviewer`);
      assert.notEqual(firstApproval.owner, secondApproval.owner, `${phase} approval owners must differ`);
      assert.notEqual(firstApproval.reviewerIds[0], secondApproval.reviewerIds[0], `${phase} reviewer IDs must differ`);
    }
  }
  assert.equal(new Set(manifest.gates.map((gate) => gate.id)).size, expectedGates.length, 'physical gates must be unique');

  return {
    physicalClaimsAllowed: false,
    requiredRecords: manifest.records.length,
    missingRecords: manifest.records.filter((record) => unavailableStatuses.has(record.status)).length,
    physicalGatesBlocked: manifest.gates.filter((gate) => gate.status === 'blocked').length,
    physicalGatesNotStarted: manifest.gates.filter((gate) => gate.status === 'not_started').length,
    physicalGatesPassed: 0,
  };
}

function validatePhysicalEvidence({ filePath = manifestPath, evidenceRoot = null, repoRoot = root } = {}) {
  return validateBlockedIntake(JSON.parse(readFileSync(filePath, 'utf8')), { repoRoot, evidenceRoot });
}

if (require.main === module) {
  try {
    const rootIndex = process.argv.indexOf('--evidence-root');
    const manifestIndex = process.argv.indexOf('--manifest');
    if (rootIndex >= 0 && (!process.argv[rootIndex + 1] || !path.isAbsolute(process.argv[rootIndex + 1]))) {
      throw new Error('--evidence-root requires an absolute path');
    }
    if (manifestIndex >= 0 && !process.argv[manifestIndex + 1]) throw new Error('--manifest requires a manifest file path');
    process.stdout.write(`${JSON.stringify(validatePhysicalEvidence({
      filePath: manifestIndex < 0 ? manifestPath : path.resolve(process.argv[manifestIndex + 1]),
      evidenceRoot: rootIndex < 0 ? null : process.argv[rootIndex + 1],
    }), null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`Physical lifecycle evidence validation failed: ${error.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { validateBlockedIntake, validatePhysicalEvidence };

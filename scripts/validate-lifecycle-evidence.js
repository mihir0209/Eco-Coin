'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const evidencePath = path.join(root, 'docs', 'HARDWARE-LIFECYCLE-POC-EVIDENCE.json');
const EXPECTED_CELL_IDS = ['RW9', 'RW10', 'RW11', 'RW12'];
const EXPECTED_STATUSES = ['insufficient_evidence', 'outside_observed_horizon', 'point_estimate'];
const EXPECTED_BINS = ['0-1', '1-3', '3+'];
const EXPECTED_SOFTWARE_CHECKS = [
  'npm-test',
  'typecheck',
  'lint',
  'production-build',
  'route-fence-smoke',
  'browser-lifecycle-smoke',
  'firmware-host-tests',
  'research-host-tests',
  'mpy-cross-compile',
  'pinned-nasa-archive-validation',
  'physical-evidence-intake-validation',
  'wokwi-pico2-logger-diagnostics',
];

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function assertKeys(value, expectedKeys, label) {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value), `${label} must be an object`);
  assert.deepEqual(Object.keys(value).sort(), [...expectedKeys].sort(), `${label} keys do not match the schema`);
}

function assertClose(actual, expected, label, tolerance = 1e-12) {
  assert.equal(Number.isFinite(actual), true, `${label} must be finite`);
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label} does not match; actual=${actual}, expected=${expected}`);
}

function capacityAtOrBelowThreshold(capacity, baseline) {
  return 5 * capacity <= 4 * baseline;
}

function getCrossingTarget(measurements, crossingIndex) {
  const baseline = measurements[0].capacityMicroAh;
  const capacity = measurements[crossingIndex].capacityMicroAh;
  if (5 * capacity === 4 * baseline) {
    return { start: crossingIndex, end: crossingIndex, target: crossingIndex };
  }

  const aboveIndex = crossingIndex - 1;
  assert.ok(aboveIndex >= 0, 'a non-exact crossing must have an above-threshold measurement');
  const aboveSoh = 100 * measurements[aboveIndex].capacityMicroAh / baseline;
  const belowSoh = 100 * capacity / baseline;
  assert.ok(aboveSoh > 80 && belowSoh < 80, 'crossing bracket must be strictly above and below 80%');
  return {
    start: aboveIndex,
    end: crossingIndex,
    target: aboveIndex + (80 - aboveSoh) / (belowSoh - aboveSoh),
  };
}

function horizonBin(horizon) {
  if (horizon > 0 && horizon <= 1) return '0-1';
  if (horizon > 1 && horizon <= 3) return '1-3';
  if (horizon > 3) return '3+';
  return null;
}

function median(values) {
  const ordered = [...values].sort((left, right) => left - right);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 === 0
    ? (ordered[middle - 1] + ordered[middle]) / 2
    : ordered[middle];
}

function estimatorSlope(soh, model) {
  if (model === 'theilSen') {
    const slopes = [];
    for (let left = 0; left < soh.length; left += 1) {
      for (let right = left + 1; right < soh.length; right += 1) {
        slopes.push((soh[right] - soh[left]) / (right - left));
      }
    }
    return median(slopes);
  }

  const meanX = (soh.length - 1) / 2;
  const meanY = soh.reduce((sum, value) => sum + value, 0) / soh.length;
  let numerator = 0;
  let denominator = 0;
  for (let index = 0; index < soh.length; index += 1) {
    numerator += (index - meanX) * (soh[index] - meanY);
    denominator += (index - meanX) ** 2;
  }
  return numerator / denominator;
}

function predictPrefix(measurements, originIndex, model) {
  const baseline = measurements[0].capacityMicroAh;
  const prefix = measurements.slice(0, originIndex + 1);
  if (prefix.some((measurement) => capacityAtOrBelowThreshold(measurement.capacityMicroAh, baseline))) {
    return { status: 'threshold_reached', remaining: null };
  }

  const sample = prefix.slice(-25);
  const soh = sample.map((measurement) => 100 * measurement.capacityMicroAh / baseline);
  const groupSize = Math.floor(soh.length / 3);
  if (soh.length < 5 || groupSize < 1) return { status: 'insufficient_evidence', remaining: null };
  const decline = median(soh.slice(0, groupSize)) - median(soh.slice(-groupSize));
  if (decline < 1) return { status: 'insufficient_evidence', remaining: null };

  const slope = estimatorSlope(soh, model);
  if (!Number.isFinite(slope) || slope >= 0) return { status: 'insufficient_evidence', remaining: null };
  const remaining = (soh.at(-1) - 80) / -slope;
  if (!Number.isFinite(remaining) || remaining <= 0) return { status: 'insufficient_evidence', remaining: null };
  if (remaining > soh.length - 1) return { status: 'outside_observed_horizon', remaining };
  return { status: 'point_estimate', remaining };
}

function validateModel(model, measurements, crossingIndex, cellId, modelName) {
  const label = `${cellId}.${modelName}`;
  assertKeys(model, [
    'outcome', 'firstAtOrBelow80Index', 'measuredCapacityBracketIndices', 'scoringIntervalIndices',
    'interpolatedScoringIndex', 'originCount', 'statusCounts', 'horizonBins', 'forecasts',
  ], label);
  assert.equal(model.outcome, 'observed_threshold_crossing', `${label} must reflect an observed crossing`);
  assert.equal(model.firstAtOrBelow80Index, crossingIndex, `${label} crossing index differs from source series`);
  assert.equal(model.originCount, crossingIndex, `${label} must use all and only pre-crossing origins`);
  assert.equal(model.forecasts.length, crossingIndex, `${label} forecast rows must cover all pre-crossing origins`);

  const crossing = getCrossingTarget(measurements, crossingIndex);
  assert.deepEqual(model.measuredCapacityBracketIndices, [crossing.start, crossing.end], `${label} raw bracket differs`);
  assertClose(model.scoringIntervalIndices[0], crossing.start, `${label} scoring interval start`);
  assertClose(model.scoringIntervalIndices[1], crossing.end, `${label} scoring interval end`);
  assertClose(model.interpolatedScoringIndex, crossing.target, `${label} interpolation target`);

  const statusCounts = Object.fromEntries(EXPECTED_STATUSES.map((status) => [status, 0]));
  const binnedForecasts = Object.fromEntries(EXPECTED_BINS.map((bin) => [bin, []]));
  for (const [originIndex, forecast] of model.forecasts.entries()) {
    assertKeys(forecast, [
      'originIndex', 'originSohPercent', 'historyCount', 'status', 'predictedAdditionalReferenceOccasions',
    ], `${label}.forecasts[${originIndex}]`);
    assert.equal(forecast.originIndex, originIndex, `${label} origin indices must be contiguous`);
    const measurement = measurements[originIndex];
    const baseline = measurements[0].capacityMicroAh;
    const expectedSoh = 100 * measurement.capacityMicroAh / baseline;
    assertClose(forecast.originSohPercent, expectedSoh, `${label} origin ${originIndex} SOH`);
    assert.equal(forecast.historyCount, Math.min(originIndex + 1, 25), `${label} origin ${originIndex} history cap`);
    const expectedForecast = predictPrefix(measurements, originIndex, modelName);
    assert.equal(forecast.status, expectedForecast.status, `${label} origin ${originIndex} estimator status differs`);
    assert.ok(EXPECTED_STATUSES.includes(forecast.status), `${label} origin ${originIndex} has an unknown status`);
    statusCounts[forecast.status] += 1;

    const estimatorSpan = Math.min(originIndex, 24);
    if (forecast.status === 'insufficient_evidence') {
      assert.equal(forecast.predictedAdditionalReferenceOccasions, null, `${label} insufficient forecast must be null`);
    } else if (forecast.status === 'point_estimate') {
      assert.ok(Number.isFinite(forecast.predictedAdditionalReferenceOccasions));
      assert.ok(forecast.predictedAdditionalReferenceOccasions > 0);
      assert.ok(forecast.predictedAdditionalReferenceOccasions <= estimatorSpan);
      assertClose(forecast.predictedAdditionalReferenceOccasions, expectedForecast.remaining, `${label} origin ${originIndex} estimate`);
    } else {
      assert.ok(Number.isFinite(forecast.predictedAdditionalReferenceOccasions));
      assert.ok(forecast.predictedAdditionalReferenceOccasions > estimatorSpan);
      assertClose(forecast.predictedAdditionalReferenceOccasions, expectedForecast.remaining, `${label} origin ${originIndex} outside-horizon estimate`);
    }

    const bin = horizonBin(crossing.target - originIndex);
    assert.ok(bin, `${label} pre-crossing origin ${originIndex} must fall into a positive horizon bin`);
    binnedForecasts[bin].push(forecast);
  }
  assert.deepEqual(model.statusCounts, statusCounts, `${label} aggregate status counts differ from forecast rows`);

  assert.equal(model.horizonBins.length, EXPECTED_BINS.length, `${label} must report every horizon bin`);
  for (const [binIndex, binName] of EXPECTED_BINS.entries()) {
    const row = model.horizonBins[binIndex];
    assertKeys(row, [
      'bin', 'originCount', 'statusCounts', 'pointForecastDenominator',
      'interpolatedTargetMae', 'observedIntervalDistanceMae',
    ], `${label}.horizonBins[${binIndex}]`);
    const forecasts = binnedForecasts[binName];
    const binStatusCounts = Object.fromEntries(EXPECTED_STATUSES.map((status) => [
      status,
      forecasts.filter((forecast) => forecast.status === status).length,
    ]));
    const pointForecasts = forecasts.filter((forecast) => forecast.status === 'point_estimate');
    assert.equal(row.bin, binName, `${label} bin order differs`);
    assert.equal(row.originCount, forecasts.length, `${label} ${binName} origin count differs`);
    assert.deepEqual(row.statusCounts, binStatusCounts, `${label} ${binName} statuses differ`);
    assert.equal(row.pointForecastDenominator, pointForecasts.length, `${label} ${binName} point denominator differs`);

    if (pointForecasts.length === 0) {
      assert.equal(row.interpolatedTargetMae, null);
      assert.equal(row.observedIntervalDistanceMae, null);
      continue;
    }

    const targetErrors = pointForecasts.map((forecast) => {
      const predictedCrossing = forecast.originIndex + forecast.predictedAdditionalReferenceOccasions;
      return {
        targetError: Math.abs(predictedCrossing - crossing.target),
        intervalDistance: Math.max(0, crossing.start - predictedCrossing, predictedCrossing - crossing.end),
      };
    });
    const expectedTargetMae = targetErrors.reduce((sum, rowError) => sum + rowError.targetError, 0) / pointForecasts.length;
    const expectedIntervalMae = targetErrors.reduce((sum, rowError) => sum + rowError.intervalDistance, 0) / pointForecasts.length;
    assertClose(row.interpolatedTargetMae, expectedTargetMae, `${label} ${binName} target MAE`);
    assertClose(row.observedIntervalDistanceMae, expectedIntervalMae, `${label} ${binName} interval MAE`);
  }
}

function validateEvidence(repoRoot = root, evidencePathOverride = evidencePath) {
  const evidence = readJson(evidencePathOverride);
  const sourceManifestPath = path.join(repoRoot, 'scripts', 'research', 'nasa_rw1_source_manifest.json');
  const seriesPath = path.join(repoRoot, 'data', 'research', 'nasa-rw1-reference-capacity.jcs.json');
  const reportPath = path.join(repoRoot, 'data', 'research', 'nasa-rw1-capacity-benchmark.jcs.json');
  const sourceManifestBytes = readFileSync(sourceManifestPath);
  const seriesBytes = readFileSync(seriesPath);
  const reportBytes = readFileSync(reportPath);
  const sourceManifest = JSON.parse(sourceManifestBytes.toString('utf8'));
  const series = JSON.parse(seriesBytes.toString('utf8'));
  const report = JSON.parse(reportBytes.toString('utf8'));
  const physicalIntakePath = path.join(repoRoot, 'docs', 'lifecycle-physical-evidence-manifest.json');
  const physicalIntake = readJson(physicalIntakePath);
  const physicalIntakeValidator = require('./validate-lifecycle-physical-evidence.js');
  const physicalEvidenceRoot = process.env.ECOCOIN_PHYSICAL_EVIDENCE_ROOT ?? null;
  const physicalIntakeSummary = physicalIntakeValidator.validateBlockedIntake(physicalIntake, {
    evidenceRoot: physicalEvidenceRoot,
    trustedReviewerRegistryPath: process.env.ECOCOIN_TRUSTED_REVIEWER_REGISTRY_PATH ?? null,
  });

  assertKeys(evidence, [
    'schemaVersion', 'reviewState', 'sourceManifestSha256', 'physicalEvidenceManifestSha256', 'archive', 'fixtures', 'referenceCells',
    'softwareChecks', 'virtualBench', 'physicalGates',
  ], 'evidence manifest');
  assert.equal(evidence.schemaVersion, 1);
  assert.equal(evidence.reviewState, 'software-scope-ready-physical-blocked');
  assert.equal(sha256(sourceManifestBytes), evidence.sourceManifestSha256, 'source manifest SHA-256 differs');
  assert.equal(evidence.sourceManifestSha256, '8a5afd20c7805db6e29d5b585b240268cbad485fda7e4209b54dd4052ee830b3');
  assert.equal(
    sha256(readFileSync(physicalIntakePath)),
    evidence.physicalEvidenceManifestSha256,
    'physical evidence intake manifest SHA-256 differs',
  );

  assertKeys(evidence.archive, ['sha256', 'md5', 'bytes', 'archiveMatMembers'], 'archive evidence');
  assert.equal(evidence.archive.sha256, sourceManifest.archiveSha256);
  assert.equal(evidence.archive.md5, sourceManifest.archiveMd5);
  assert.equal(evidence.archive.bytes, sourceManifest.archiveBytes);
  assert.equal(evidence.archive.archiveMatMembers, 4);

  assertKeys(evidence.fixtures, ['series', 'benchmark'], 'fixture evidence');
  assertKeys(evidence.fixtures.series, ['path', 'sha256', 'bytes'], 'series fixture evidence');
  assertKeys(evidence.fixtures.benchmark, ['path', 'sha256', 'bytes'], 'benchmark fixture evidence');
  assert.equal(evidence.fixtures.series.path, 'data/research/nasa-rw1-reference-capacity.jcs.json');
  assert.equal(evidence.fixtures.benchmark.path, 'data/research/nasa-rw1-capacity-benchmark.jcs.json');
  assert.equal(sha256(seriesBytes), evidence.fixtures.series.sha256, 'series fixture SHA-256 differs');
  assert.equal(sha256(reportBytes), evidence.fixtures.benchmark.sha256, 'benchmark fixture SHA-256 differs');
  assert.equal(seriesBytes.length, evidence.fixtures.series.bytes, 'series fixture byte count differs');
  assert.equal(reportBytes.length, evidence.fixtures.benchmark.bytes, 'benchmark fixture byte count differs');
  assert.equal(evidence.fixtures.series.sha256, sourceManifest.canonicalOutput.seriesSha256);
  assert.equal(evidence.fixtures.benchmark.sha256, sourceManifest.canonicalOutput.reportSha256);
  assert.equal(seriesBytes.at(-1), 0x7d, 'canonical series must not have a trailing newline');
  assert.equal(reportBytes.at(-1), 0x7d, 'canonical report must not have a trailing newline');

  assertKeys(series, ['cells', 'schemaVersion', 'source', 'toolchain'], 'series artifact');
  assert.equal(series.schemaVersion, 1);
  assert.equal(series.source.archiveSha256, evidence.archive.sha256);
  assert.equal(series.source.archiveMd5, evidence.archive.md5);
  assert.equal(series.source.zenodoRecord, sourceManifest.zenodoRecord);
  assert.equal(series.source.license, sourceManifest.license);
  assert.deepEqual(Object.keys(series.toolchain).sort(), ['architecture', 'numpy', 'platform', 'python', 'rfc8785', 'scipy']);
  assert.equal(series.toolchain.python, '3.12.10');
  assert.equal(series.toolchain.numpy, '2.2.6');
  assert.equal(series.toolchain.scipy, '1.15.3');
  assert.equal(series.toolchain.rfc8785, '0.1.4');
  assert.equal(series.toolchain.platform, 'Windows-2025Server-10.0.26100-SP0');
  assert.equal(series.toolchain.architecture, 'AMD64');
  assertKeys(report, [
    'cells', 'forecastUnit', 'models', 'schemaVersion', 'sourceArtifactSha256', 'threshold', 'unweightedCellMacroMean',
  ], 'benchmark report');
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.sourceArtifactSha256, evidence.fixtures.series.sha256);
  assert.equal(report.forecastUnit, 'additional standardized reference-measurement occasions');
  assert.equal(report.threshold, "measured capacity <= 80% of that cell's referenceIndex 0 capacity");

  assert.deepEqual(evidence.referenceCells.map((cell) => cell.cellId), EXPECTED_CELL_IDS);
  assert.deepEqual(sourceManifest.cells.map((cell) => cell.cellId), EXPECTED_CELL_IDS);
  assert.deepEqual(series.cells.map((cell) => cell.cellId), EXPECTED_CELL_IDS);
  assert.deepEqual(report.cells.map((cell) => cell.cellId), EXPECTED_CELL_IDS);
  for (const [index, cellId] of EXPECTED_CELL_IDS.entries()) {
    const expectedCell = evidence.referenceCells[index];
    const manifestCell = sourceManifest.cells[index];
    const seriesCell = series.cells[index];
    const reportCell = report.cells[index];
    assertKeys(expectedCell, ['cellId', 'archiveMember', 'sourceSha256', 'measurementCount', 'firstAtOrBelow80Index'], `${cellId} evidence`);
    assert.equal(expectedCell.archiveMember, manifestCell.archiveMember);
    assert.equal(expectedCell.sourceSha256, manifestCell.sourceSha256);
    assert.equal(seriesCell.archiveMember, manifestCell.archiveMember);
    assert.equal(seriesCell.sourceSha256, manifestCell.sourceSha256);
    assert.equal(seriesCell.measurements.length, expectedCell.measurementCount);
    assert.equal(seriesCell.measurements.length, manifestCell.referenceCount);
    assert.equal(reportCell.baselineCapacityMicroAh, seriesCell.measurements[0].capacityMicroAh);

    const crossingIndex = seriesCell.measurements.findIndex((measurement) =>
      capacityAtOrBelowThreshold(measurement.capacityMicroAh, seriesCell.measurements[0].capacityMicroAh));
    assert.equal(crossingIndex, expectedCell.firstAtOrBelow80Index);
    assert.equal(crossingIndex, manifestCell.firstAtOrBelow80Index);
    for (const [measurementIndex, measurement] of seriesCell.measurements.entries()) {
      assertKeys(measurement, ['referenceIndex', 'sourceStepIndex', 'referenceDate', 'capacityMicroAh'], `${cellId} measurement ${measurementIndex}`);
      assert.equal(measurement.referenceIndex, measurementIndex);
      assert.ok(Number.isSafeInteger(measurement.sourceStepIndex) && measurement.sourceStepIndex >= 0);
      assert.ok(Number.isSafeInteger(measurement.capacityMicroAh) && measurement.capacityMicroAh > 0);
      assert.match(measurement.referenceDate, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
      const date = new Date(`${measurement.referenceDate}Z`);
      assert.equal(date.toISOString().slice(0, 19), measurement.referenceDate, `${cellId} measurement ${measurementIndex} date is invalid`);
      if (measurementIndex > 0) {
        assert.ok(measurement.sourceStepIndex > seriesCell.measurements[measurementIndex - 1].sourceStepIndex);
        assert.ok(date.getTime() > new Date(`${seriesCell.measurements[measurementIndex - 1].referenceDate}Z`).getTime());
      }
    }

    validateModel(reportCell.theilSen, seriesCell.measurements, crossingIndex, cellId, 'theilSen');
    validateModel(reportCell.ols, seriesCell.measurements, crossingIndex, cellId, 'ols');
  }

  for (const [modelKey, macroKey] of [['theilSen', 'theilSen'], ['ols', 'ols']]) {
    const macro = report.unweightedCellMacroMean[macroKey];
    assert.equal(macro.length, EXPECTED_BINS.length, `${modelKey} macro bins are incomplete`);
    for (const [binIndex, binName] of EXPECTED_BINS.entries()) {
      const rows = report.cells.map((cell) => cell[modelKey].horizonBins[binIndex]);
      const targetRows = rows.filter((row) => row.interpolatedTargetMae !== null);
      const intervalRows = rows.filter((row) => row.observedIntervalDistanceMae !== null);
      const macroRow = macro[binIndex];
      assert.equal(macroRow.bin, binName);
      assert.equal(macroRow.cellCount, targetRows.length);
      const targetMean = targetRows.length === 0 ? null : targetRows.reduce((sum, row) => sum + row.interpolatedTargetMae, 0) / targetRows.length;
      const intervalMean = intervalRows.length === 0 ? null : intervalRows.reduce((sum, row) => sum + row.observedIntervalDistanceMae, 0) / intervalRows.length;
      if (targetMean === null) assert.equal(macroRow.unweightedMeanInterpolatedTargetMae, null);
      else assertClose(macroRow.unweightedMeanInterpolatedTargetMae, targetMean, `${modelKey} ${binName} macro target MAE`);
      if (intervalMean === null) assert.equal(macroRow.unweightedMeanObservedIntervalDistanceMae, null);
      else assertClose(macroRow.unweightedMeanObservedIntervalDistanceMae, intervalMean, `${modelKey} ${binName} macro interval MAE`);
    }
  }

  assert.deepEqual(evidence.softwareChecks.map((check) => check.id), EXPECTED_SOFTWARE_CHECKS);
  for (const check of evidence.softwareChecks) {
    assert.equal(check.status, 'passed', `${check.id} is not marked passed`);
    assert.equal(typeof check.command, 'string');
  }
  assertKeys(evidence.virtualBench, [
    'status', 'classification', 'simulator', 'simulatorVersion', 'firmware',
    'baseFirmwareSha256', 'compositeFirmwareSha256', 'filesystem', 'diagnosticSchema',
    'deviceDiagnostic', 'hostDiagnosticValidator', 'execution', 'ina228DeviceId', 'tmp117DeviceId',
    'ambientTmp117DeviceId', 'ina228Configuration', 'ina228AdcConfiguration',
    'ina228Status', 'i2cAddresses', 'bootFilesystemErrorObserved', 'measurementProduced',
    'cellConnectionVerified', 'isolationVerified',
    'procedureApproved', 'loggerLoopExecuted',
  ], 'virtual bench evidence');
  assert.equal(evidence.virtualBench.status, 'passed');
  assert.equal(evidence.virtualBench.classification, 'software-only virtual-device integration; no physical or metrology result');
  assert.equal(evidence.virtualBench.simulator, 'Wokwi CLI');
  assert.equal(evidence.virtualBench.simulatorVersion, '0.29.1 (0aa185144b92)');
  assert.equal(evidence.virtualBench.firmware, 'RPI_PICO2-20260824-v1.29.0-ecocoin-littlefs.uf2');
  assert.equal(evidence.virtualBench.baseFirmwareSha256, '6bfc5d110f293870f60150468dfeec8aec5323b57415a0b9a86e6c334e876e93');
  assert.match(evidence.virtualBench.compositeFirmwareSha256, /^[0-9a-f]{64}$/u);
  assert.equal(evidence.virtualBench.filesystem, 'preformatted LittleFS, 3 MiB, copied into Pico 2 UF2 flash region');
  assert.equal(evidence.virtualBench.deviceDiagnostic, 'monitor_core.inspect_sensor_chain via device_logger.start');
  assert.equal(evidence.virtualBench.hostDiagnosticValidator, 'monitor_core.validate_diagnostic_response');
  assert.equal(evidence.virtualBench.diagnosticSchema, 'ecocoin.lab-monitor-commissioning.v0.1');
  assert.equal(evidence.virtualBench.ina228DeviceId, '0x2281');
  assert.equal(evidence.virtualBench.tmp117DeviceId, '0x0117');
  assert.equal(evidence.virtualBench.ambientTmp117DeviceId, '0x0117');
  assert.equal(evidence.virtualBench.ina228Configuration, '0x0000');
  assert.equal(evidence.virtualBench.ina228AdcConfiguration, '0x7B68');
  assert.equal(evidence.virtualBench.ina228Status, '0x0003');
  assert.deepEqual(evidence.virtualBench.i2cAddresses, ['0x41', '0x48', '0x49']);
  assert.equal(evidence.virtualBench.execution, 'COMMAND DIAGNOSTICS_ONLY over Pico 2 MicroPython USB-CDC via RFC2217');
  assert.equal(evidence.virtualBench.bootFilesystemErrorObserved, false);
  for (const field of ['measurementProduced', 'cellConnectionVerified', 'isolationVerified', 'procedureApproved']) {
    assert.equal(evidence.virtualBench[field], false, `virtual bench must not claim ${field}`);
  }
  assert.equal(evidence.virtualBench.loggerLoopExecuted, true);
  assert.ok(evidence.physicalGates.length > 0, 'physical verification gates must be explicit');
  for (const gate of evidence.physicalGates) assert.ok(['not_started', 'blocked', 'passed'].includes(gate.status), `physical gate ${gate.id} has an invalid status`);
  assert.deepEqual(
    evidence.physicalGates.map(({ id, status }) => ({ id, status })),
    physicalIntake.gates.map(({ id, status }) => ({ id, status })),
    'physical gate status must match the hashed intake manifest',
  );
  assert.equal(physicalIntakeSummary.missingRecords, 25, 'checked-in POC snapshot must remain pinned to 25 missing physical records');
  assert.equal(physicalIntakeSummary.physicalGatesBlocked, 8, 'checked-in POC snapshot must remain pinned to eight blocked physical gates');
  assert.equal(physicalIntakeSummary.physicalGatesNotStarted, 1, 'checked-in POC snapshot must remain pinned to one not-started physical gate');
  assert.equal(physicalIntakeSummary.physicalGatesPassed, 0, 'checked-in POC snapshot must not claim a passed physical gate');
  for (const gate of evidence.physicalGates) {
    assert.notEqual(gate.status, 'passed', `checked-in POC snapshot cannot claim physical gate ${gate.id} passed`);
    const intakeGate = physicalIntake.gates.find((candidate) => candidate.id === gate.id);
    if (gate.status === 'passed') {
      const requiredEvidence = intakeGate.requiredRecords.flatMap((recordId) => {
        const record = physicalIntake.records.find((candidate) => candidate.id === recordId);
        return record.artifacts.map((artifact) => ({ recordId, path: artifact.path, revision: artifact.revision, sha256: artifact.sha256 }));
      });
      assert.deepEqual(gate.evidence, requiredEvidence, `passed physical gate ${gate.id} must list all accepted record attachments`);
    } else {
      assert.equal(gate.evidence, null, `unpassed physical gate ${gate.id} cannot claim accepted evidence`);
    }
  }
  assert.equal(physicalIntakeSummary.physicalClaimsAllowed, false);

  return {
    seriesSha256: evidence.fixtures.series.sha256,
    benchmarkSha256: evidence.fixtures.benchmark.sha256,
    cells: evidence.referenceCells.map((cell) => ({
      cellId: cell.cellId,
      measurementCount: cell.measurementCount,
      firstAtOrBelow80Index: cell.firstAtOrBelow80Index,
    })),
    softwareChecks: evidence.softwareChecks.length,
    virtualBench: evidence.virtualBench.status,
    physicalGatesBlocked: physicalIntakeSummary.physicalGatesBlocked,
    physicalGatesNotStarted: physicalIntakeSummary.physicalGatesNotStarted,
    physicalEvidenceRecordsMissing: physicalIntakeSummary.missingRecords,
  };
}

if (require.main === module) {
  try {
    const summary = validateEvidence();
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`Lifecycle evidence validation failed: ${error.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { validateEvidence };

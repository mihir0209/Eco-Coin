'use strict';

import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { validateEvidence } = require('../scripts/validate-lifecycle-evidence');

describe('lifecycle evidence manifest', () => {
  it('validates pinned fixtures, all pre-crossing forecast metrics, and explicit physical blockers', () => {
    const summary = validateEvidence();

    expect(summary.cells).toEqual([
      { cellId: 'RW9', measurementCount: 80, firstAtOrBelow80Index: 14 },
      { cellId: 'RW10', measurementCount: 77, firstAtOrBelow80Index: 14 },
      { cellId: 'RW11', measurementCount: 77, firstAtOrBelow80Index: 13 },
      { cellId: 'RW12', measurementCount: 76, firstAtOrBelow80Index: 34 },
    ]);
    expect(summary.softwareChecks).toBe(12);
    expect(summary.virtualBench).toBe('passed');
    expect(summary.physicalGatesBlocked).toBe(8);
    expect(summary.physicalGatesNotStarted).toBe(1);
    expect(summary.physicalEvidenceRecordsMissing).toBe(25);
  });

  it('rejects Wokwi results that imply physical or procedure verification', () => {
    const temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'lifecycle-evidence-'));
    const corruptedPath = path.join(temporaryDirectory, 'evidence.json');
    try {
      const evidence = JSON.parse(readFileSync(path.join(import.meta.dirname, '..', 'docs', 'HARDWARE-LIFECYCLE-POC-EVIDENCE.json'), 'utf8'));
      evidence.virtualBench.isolationVerified = true;
      writeFileSync(corruptedPath, JSON.stringify(evidence));

      expect(() => validateEvidence(undefined, corruptedPath)).toThrow(/virtual bench must not claim isolationVerified/);
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('rejects changed review claims in the evidence file', () => {
    const temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'lifecycle-evidence-'));
    const corruptedPath = path.join(temporaryDirectory, 'evidence.json');
    try {
      const evidence = JSON.parse(readFileSync(path.join(import.meta.dirname, '..', 'docs', 'HARDWARE-LIFECYCLE-POC-EVIDENCE.json'), 'utf8'));
      evidence.physicalGates[0].status = 'passed';
      evidence.physicalGates[0].evidence = 'unsupported';
      writeFileSync(corruptedPath, JSON.stringify(evidence));

      expect(() => validateEvidence(undefined, corruptedPath)).toThrow(/physical gate status must match the hashed intake manifest/);
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('rejects a changed series fixture hash', () => {
    const temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'lifecycle-evidence-'));
    const temporaryRoot = path.join(temporaryDirectory, 'repo');
    const copy = (relativePath) => {
      const destination = path.join(temporaryRoot, relativePath);
      mkdirSync(path.dirname(destination), { recursive: true });
      copyFileSync(path.join(import.meta.dirname, '..', relativePath), destination);
      return destination;
    };
    try {
      copy('scripts/research/nasa_rw1_source_manifest.json');
      copy('docs/lifecycle-physical-evidence-manifest.json');
      const seriesPath = copy('data/research/nasa-rw1-reference-capacity.jcs.json');
      copy('data/research/nasa-rw1-capacity-benchmark.jcs.json');
      writeFileSync(seriesPath, readFileSync(seriesPath, 'utf8') + ' ');

      expect(() => validateEvidence(temporaryRoot)).toThrow(/series fixture SHA-256 differs/);
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });
});

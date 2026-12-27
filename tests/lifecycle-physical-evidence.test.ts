import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { validateBlockedIntake, type LifecyclePhysicalManifest } from '../scripts/validate-lifecycle-physical-evidence.js';

const manifestPath = path.resolve(__dirname, '../docs/lifecycle-physical-evidence-manifest.json');
const sourceManifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as LifecyclePhysicalManifest;

function createEvidenceDirectory(): string {
  return mkdtempSync(path.join(tmpdir(), 'ecocoin-physical-evidence-'));
}

describe('lifecycle physical evidence intake', () => {
  it('keeps every physical claim and gate blocked while hardware records are absent', () => {
    expect(validateBlockedIntake(sourceManifest)).toEqual({
      physicalClaimsAllowed: false,
      requiredRecords: 23,
      missingRecords: 23,
      physicalGatesBlocked: 8,
      physicalGatesNotStarted: 1,
      physicalGatesPassed: 0,
    });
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
      expect(validateBlockedIntake(manifest, { evidenceRoot: temporaryRoot }).missingRecords).toBe(22);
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

  it('rejects any physical gate marked passed by the intake file', () => {
    const manifest = structuredClone(sourceManifest);
    manifest.gates[0].status = 'passed' as unknown as LifecyclePhysicalManifest['gates'][number]['status'];
    expect(() => validateBlockedIntake(manifest)).toThrow(/physical gate requirements and blocked statuses must match the reviewed schema/);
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
      expect(validateBlockedIntake(manifest, { evidenceRoot: temporaryRoot }).missingRecords).toBe(22);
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
});

import { describe, it, expect } from 'vitest';
import { canonicalizePayload, createSigningString, signPayload, verifyDeviceSignature,
  generateDeviceSecret, signSyncEnvelope, verifySyncSignature, parseSyncSubmission,
  validateSyncFreshness, SyncEnvelope, OFFLINE_MAX_AGE_MS } from '@/lib/device_auth';

function envelope(): SyncEnvelope {
  return { version: 1, deviceId: '0123456789abcdef01234567', timestamp: Date.now(), nonce: 'batch_nonce_000001',
    events: [{ type: 'telemetry', payload: { health: 70 }, timestamp: Date.now(), nonce: 'event_nonce_000001' }] };
}

describe('Device signatures and strict version 1 envelopes', () => {
  const key = generateDeviceSecret();

  it('preserves historical canonicalization and signature verification', () => {
    expect(canonicalizePayload({ b: 2, a: { y: 2, x: 1 } })).toBe('{"a":{"x":1,"y":2},"b":2}');
    expect(canonicalizePayload(null)).toBe('');
    expect(canonicalizePayload(undefined)).toBe('');
    expect(canonicalizePayload('raw_string')).toBe('raw_string');
    expect(canonicalizePayload(123)).toBe('123');
    expect(canonicalizePayload([{ b: 2, a: 1 }, null])).toBe('[{"a":1,"b":2},null]');
    expect(createSigningString({ temp: 35 }, 1700000000, 'nonce_123')).toBe('{"temp":35}:1700000000:nonce_123');
    const input = { payload: { temp: 35 }, timestamp: 1700000000, nonce: 'nonce_123', secretKey: key };
    const signature = signPayload(input.payload, input.timestamp, input.nonce, key);
    expect(verifyDeviceSignature({ ...input, signature })).toBe(true);
    expect(verifyDeviceSignature({ ...input, signature, payload: { temp: 36 } })).toBe(false);
    expect(verifyDeviceSignature({ ...input, signature: `${signature}junk` })).toBe(false);
  });

  it('binds device, wire version, event order, operation, payload, timestamps and nonces', () => {
    const original = envelope();
    original.events.push({ type: 'status', payload: {}, timestamp: original.timestamp, nonce: 'event_nonce_000002' });
    const signature = signSyncEnvelope(original, key);
    expect(verifySyncSignature(original, signature, key)).toBe(true);
    const changes: SyncEnvelope[] = [
      { ...original, deviceId: 'fedcba987654321001234567' },
      { ...original, timestamp: original.timestamp + 1 },
      { ...original, nonce: 'batch_nonce_000002' },
      { ...original, events: [...original.events].reverse() },
      { ...original, events: [{ ...original.events[0], type: 'recycle' }, original.events[1]] },
      { ...original, events: [{ ...original.events[0], payload: { health: 71 } }, original.events[1]] },
      { ...original, events: [{ ...original.events[0], timestamp: original.timestamp - 1 }, original.events[1]] },
      { ...original, events: [{ ...original.events[0], nonce: 'event_nonce_000003' }, original.events[1]] },
    ];
    for (const changed of changes) expect(verifySyncSignature(changed, signature, key)).toBe(false);
    expect(verifySyncSignature(original, signature, generateDeviceSecret())).toBe(false);
    expect(() => parseSyncSubmission({ envelope: { ...original, version: 2 }, signature })).toThrow();
  });

  it('requires detached signatures and rejects siblings, event signatures, unknown types and legacy shapes', () => {
    const value = envelope();
    const signature = signSyncEnvelope(value, key);
    expect(parseSyncSubmission({ envelope: value, signature }).envelope).toEqual(value);
    const invalid: unknown[] = [value, { ...value, signature }, { envelope: value, signature, payload: {} },
      { envelope: { ...value, signature }, signature },
      { envelope: { ...value, events: [{ ...value.events[0], signature }] }, signature },
      { envelope: { ...value, events: [{ ...value.events[0], type: 'award' }] }, signature },
      { envelope: { ...value, events: [{ ...value.events[0], payload: { health: 101 } }] }, signature },
      { envelope: { ...value, events: [{ ...value.events[0], payload: { health: '70' } }] }, signature },
      { envelope: { ...value, events: [] }, signature },
      { envelope: { ...value, events: Array.from({ length: 101 }, () => value.events[0]) }, signature },
      { envelope: { ...value, timestamp: String(value.timestamp) }, signature },
    ];
    for (const body of invalid) expect(() => parseSyncSubmission(body)).toThrow();
  });

  it('uses milliseconds only and enforces envelope and offline event age boundaries', () => {
    const value = envelope();
    const now = value.timestamp;
    value.events[0].timestamp = now - OFFLINE_MAX_AGE_MS;
    expect(() => validateSyncFreshness(value, now)).not.toThrow();
    value.events[0].timestamp--;
    expect(() => validateSyncFreshness(value, now)).toThrow(/30 days/);
    value.events[0].timestamp = now + 300001;
    expect(() => validateSyncFreshness(value, now)).toThrow();
    value.events[0].timestamp = now;
    expect(() => validateSyncFreshness({ ...value, timestamp: now - 300001 }, now)).toThrow(/300s/);
    expect(() => validateSyncFreshness({ ...value, timestamp: Math.floor(now / 1000) }, now)).toThrow();
  });
});

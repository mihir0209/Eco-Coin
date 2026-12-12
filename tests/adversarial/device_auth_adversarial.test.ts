import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { POST } from '@/app/api/sync/route';
import { disconnectDB } from '@/lib/mongodb';
import { signSyncEnvelope, signPayload } from '@/lib/device_auth';
import Device from '@/models/Device';
import AuditLedger from '@/models/AuditLedger';
import { initializeSettlementFixtures, clearSettlementFixtures, createOwner, createDevice,
  syncEnvelope, rawSyncRequest } from '../device-settlement-fixtures';

describe('Adversarial signed-operation binding', () => {
  beforeAll(initializeSettlementFixtures);
  beforeEach(clearSettlementFixtures);
  afterAll(async () => { await clearSettlementFixtures(); await disconnectDB(); });

  it('rejects forged signatures and signatures made with another device key', async () => {
    const owner = await createOwner();
    const device = await createDevice(String(owner._id));
    const other = await createDevice(String(owner._id));
    const envelope = syncEnvelope(String(device._id));
    for (const signature of ['a'.repeat(64), signSyncEnvelope(envelope, other.secretKey)]) {
      expect((await POST(rawSyncRequest({ envelope, signature }))).status).toBe(401);
    }
    expect(await Device.findById(device._id)).toMatchObject({ health: 80, isRecycled: false });
    expect(await AuditLedger.countDocuments()).toBe(0);
  });

  it('cannot move a signature between devices, change telemetry into recycling, or append unsigned events', async () => {
    const owner = await createOwner();
    const device = await createDevice(String(owner._id));
    const other = await createDevice(String(owner._id));
    // Even two devices with the same key cannot share a signed operation.
    await Device.updateOne({ _id: other._id }, { $set: { secretKey: device.secretKey } });
    const envelope = syncEnvelope(String(device._id));
    const signature = signSyncEnvelope(envelope, device.secretKey);
    const altered = [
      { ...envelope, deviceId: String(other._id) },
      { ...envelope, events: [{ ...envelope.events[0], type: 'recycle', payload: {} }] },
      { ...envelope, events: [...envelope.events, { type: 'recycle', payload: {}, timestamp: Date.now(), nonce: 'appended_event_000001' }] },
      { ...envelope, events: [{ ...envelope.events[0], payload: { health: 1 } }] },
    ];
    for (const changed of altered) expect((await POST(rawSyncRequest({ envelope: changed, signature }))).status).toBe(401);
    expect(await Device.findById(device._id)).toMatchObject({ health: 80, isRecycled: false });
    expect(await AuditLedger.countDocuments()).toBe(0);
  });

  it('rejects historical message signatures even when attached to a valid new envelope', async () => {
    const owner = await createOwner();
    const device = await createDevice(String(owner._id));
    const envelope = syncEnvelope(String(device._id));
    const signature = signPayload(envelope.events, envelope.timestamp, envelope.nonce, device.secretKey);
    expect((await POST(rawSyncRequest({ envelope, signature }))).status).toBe(401);
    const mixedEvents = [{ ...envelope.events[0], signature },
      { type: 'recycle', payload: {}, timestamp: envelope.timestamp, nonce: 'unsigned_event_00001' }];
    expect((await POST(rawSyncRequest({ envelope: { ...envelope, events: mixedEvents }, signature }))).status).toBe(400);
    expect(await AuditLedger.countDocuments()).toBe(0);
  });

  it('rejects malformed operations and all timestamp/string coercions before a valid sibling has effects', async () => {
    const owner = await createOwner();
    const device = await createDevice(String(owner._id));
    const envelope = syncEnvelope(String(device._id));
    const invalidEvents = [
      { type: 'mint', payload: {}, timestamp: envelope.timestamp, nonce: 'invalid_event_000001' },
      { type: 'status', payload: { status: ['good'] }, timestamp: envelope.timestamp, nonce: 'invalid_event_000001' },
      { type: 'telemetry', payload: { health: -1 }, timestamp: envelope.timestamp, nonce: 'invalid_event_000001' },
      { type: 'recycle', payload: {}, timestamp: String(envelope.timestamp), nonce: 'invalid_event_000001' },
    ];
    for (const invalid of invalidEvents) {
      const changed = { ...envelope, events: [...envelope.events, invalid] };
      expect((await POST(rawSyncRequest({ envelope: changed, signature: 'a'.repeat(64) }))).status).toBe(400);
    }
    expect(await Device.findById(device._id)).toMatchObject({ health: 80, isRecycled: false });
    expect(await AuditLedger.countDocuments()).toBe(0);
  });
});

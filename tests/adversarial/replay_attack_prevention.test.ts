import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import crypto from 'crypto';
import { POST } from '@/app/api/sync/route';
import { disconnectDB } from '@/lib/mongodb';
import { recordAuditEntry, verifyLedgerIntegrity } from '@/lib/audit_ledger';
import Device from '@/models/Device';
import User from '@/models/User';
import Transaction from '@/models/Transaction';
import AuditLedger from '@/models/AuditLedger';
import SyncBatch from '@/models/SyncBatch';
import { initializeSettlementFixtures, clearSettlementFixtures, createOwner, createDevice,
  syncEnvelope, syncRequest } from '../device-settlement-fixtures';

describe('Whole-batch retries and global nonce protection', () => {
  beforeAll(initializeSettlementFixtures);
  beforeEach(clearSettlementFixtures);
  afterAll(async () => { await clearSettlementFixtures(); await disconnectDB(); });

  it('handles concurrent exact retries with one state transition and identical original receipts', async () => {
    const owner = await createOwner();
    const device = await createDevice(String(owner._id));
    const envelope = syncEnvelope(String(device._id), [{ type: 'recycle', payload: {}, timestamp: Date.now(), nonce: crypto.randomUUID() }]);
    const responses = await Promise.all(Array.from({ length: 4 }, () => POST(syncRequest(envelope, device.secretKey))));
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200, 200]);
    const results = await Promise.all(responses.map((response) => response.json()));
    for (const result of results) expect(result).toEqual(results[0]);
    expect(await User.findById(owner._id)).toMatchObject({ totalEcoCoins: 350, devicesRecycled: 1, co2Saved: 0.5 });
    expect(await Transaction.countDocuments()).toBe(1);
    expect(await AuditLedger.countDocuments()).toBe(2);
    expect(await SyncBatch.countDocuments()).toBe(1);
    expect((await verifyLedgerIntegrity()).valid).toBe(true);
  });

  it('rejects same-envelope-nonce conflicts and mixed old/new event batches atomically', async () => {
    const owner = await createOwner();
    const device = await createDevice(String(owner._id));
    const envelope = syncEnvelope(String(device._id));
    expect((await POST(syncRequest(envelope, device.secretKey))).status).toBe(200);
    const changed = { ...envelope, events: [{ ...envelope.events[0], payload: { health: 1 } }] };
    expect((await POST(syncRequest(changed, device.secretKey))).status).toBe(409);
    const overlap = syncEnvelope(String(device._id), [
      { type: 'recycle', payload: {}, timestamp: Date.now(), nonce: crypto.randomUUID() }, envelope.events[0],
    ]);
    expect((await POST(syncRequest(overlap, device.secretKey))).status).toBe(409);
    expect(await Device.findById(device._id)).toMatchObject({ health: 60, isRecycled: false });
    expect(await User.findById(owner._id)).toMatchObject({ totalEcoCoins: 100 });
    expect(await Transaction.countDocuments()).toBe(0);
    expect(await AuditLedger.countDocuments()).toBe(2);
    expect(await SyncBatch.countDocuments()).toBe(1);
  });

  it('preserves global nonce uniqueness across devices and historical ledger entries', async () => {
    const owner = await createOwner();
    const first = await createDevice(String(owner._id));
    const second = await createDevice(String(owner._id));
    const oldNonce = crypto.randomUUID();
    expect((await recordAuditEntry({ deviceId: String(first._id), nonce: oldNonce, timestamp: Date.now(),
      eventType: 'legacy', payload: { old: true }, signature: 'historical-signature' })).success).toBe(true);
    const envelope = syncEnvelope(String(second._id));
    envelope.events[0].nonce = oldNonce;
    expect((await POST(syncRequest(envelope, second.secretKey))).status).toBe(409);
    const batchCollision = syncEnvelope(String(second._id));
    batchCollision.nonce = oldNonce;
    expect((await POST(syncRequest(batchCollision, second.secretKey))).status).toBe(409);
    expect(await Device.findById(second._id)).toMatchObject({ health: 80 });
    expect(await AuditLedger.countDocuments()).toBe(1);
    expect(await SyncBatch.countDocuments()).toBe(0);
  });

  it('resolves concurrent cross-device nonce collisions with one full commit and one full rejection', async () => {
    const firstOwner = await createOwner(0);
    const secondOwner = await createOwner(0);
    const first = await createDevice(String(firstOwner._id));
    const second = await createDevice(String(secondOwner._id));
    const eventNonce = crypto.randomUUID();
    const event = { type: 'recycle' as const, payload: {}, timestamp: Date.now(), nonce: eventNonce };
    const responses = await Promise.all([
      POST(syncRequest(syncEnvelope(String(first._id), [event]), first.secretKey)),
      POST(syncRequest(syncEnvelope(String(second._id), [event]), second.secretKey)),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    const owners = await User.find({ _id: { $in: [firstOwner._id, secondOwner._id] } });
    expect(owners.reduce((sum, owner) => sum + owner.totalEcoCoins, 0)).toBe(250);
    expect(await Device.countDocuments({ isRecycled: true })).toBe(1);
    expect(await Transaction.countDocuments({ type: 'recycle' })).toBe(1);
    expect(await AuditLedger.countDocuments()).toBe(2);
    expect(await SyncBatch.countDocuments()).toBe(1);
    expect((await verifyLedgerIntegrity()).valid).toBe(true);
  });

  it('rejects duplicate nonces within a batch including the envelope nonce before any sibling effect', async () => {
    const owner = await createOwner();
    const device = await createDevice(String(owner._id));
    const envelope = syncEnvelope(String(device._id));
    envelope.events.push({ ...envelope.events[0], type: 'recycle', payload: {} });
    expect((await POST(syncRequest(envelope, device.secretKey))).status).toBe(409);
    envelope.events.pop();
    envelope.events[0].nonce = envelope.nonce;
    expect((await POST(syncRequest(envelope, device.secretKey))).status).toBe(409);
    expect(await Device.findById(device._id)).toMatchObject({ health: 80, isRecycled: false });
    expect(await AuditLedger.countDocuments()).toBe(0);
  });
});

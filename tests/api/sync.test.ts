import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { POST, GET } from '@/app/api/sync/route';
import { disconnectDB } from '@/lib/mongodb';
import Device from '@/models/Device';
import User from '@/models/User';
import Transaction from '@/models/Transaction';
import Notification from '@/models/Notification';
import AuditLedger from '@/models/AuditLedger';
import AuditHead from '@/models/AuditHead';
import SyncBatch from '@/models/SyncBatch';
import { signSyncEnvelope, MAX_SYNC_BYTES } from '@/lib/device_auth';
import { verifyLedgerIntegrity } from '@/lib/audit_ledger';
import { initializeSettlementFixtures, clearSettlementFixtures, createOwner, createDevice,
  syncEnvelope, syncRequest, rawSyncRequest, ownerRequest } from '../device-settlement-fixtures';

describe('Atomic device sync API', () => {
  beforeAll(initializeSettlementFixtures);
  beforeEach(clearSettlementFixtures);
  afterAll(async () => { await clearSettlementFixtures(); await disconnectDB(); });

  it('accepts signed offline telemetry without browser authentication and commits chain and device state', async () => {
    const user = await createOwner();
    const device = await createDevice(String(user._id));
    const envelope = syncEnvelope(String(device._id), [
      { type: 'telemetry', payload: { health: 65, batteryHealth: 75 }, timestamp: Date.now() - 86400000, nonce: crypto.randomUUID() },
      { type: 'health_check', payload: { health: 20, performanceScore: 40 }, timestamp: Date.now() - 5000, nonce: crypto.randomUUID() },
    ]);
    const response = await POST(syncRequest(envelope, device.secretKey));
    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.data.processedCount).toBe(2);
    expect(json.data.results.map((result: { status: string }) => result.status)).toEqual(['processed', 'processed']);
    const updated = await Device.findById(device._id);
    expect(updated).toMatchObject({ health: 20, batteryHealth: 75, performanceScore: 40, status: 'critical' });
    expect(updated?.lastCheck.getTime()).toBe(envelope.events[1].timestamp);
    expect(await AuditLedger.countDocuments()).toBe(3);
    expect(await verifyLedgerIntegrity()).toMatchObject({ valid: true, verifiedCount: 3 });
  });

  it('returns the original committed result for an exact recycle batch retry, even when stale', async () => {
    const user = await createOwner();
    const device = await createDevice(String(user._id));
    const envelope = syncEnvelope(String(device._id), [{ type: 'recycle', payload: {}, timestamp: Date.now(), nonce: crypto.randomUUID() }]);
    const first = await POST(syncRequest(envelope, device.secretKey));
    expect(first.status).toBe(200);
    const result = await first.json();
    const head = await AuditHead.findById('global').lean();
    vi.spyOn(Date, 'now').mockReturnValue(envelope.timestamp + 31 * 86400000);
    try {
      const retry = await POST(syncRequest(envelope, device.secretKey));
      expect(retry.status).toBe(200);
      expect(await retry.json()).toEqual(result);
    } finally { vi.restoreAllMocks(); }
    expect(await AuditHead.findById('global').lean()).toEqual(head);
    expect(await User.findById(user._id)).toMatchObject({ totalEcoCoins: 350, devicesRecycled: 1, co2Saved: 0.5 });
    expect(await Transaction.countDocuments({ deviceId: device._id, type: 'recycle' })).toBe(1);
    expect(await AuditLedger.countDocuments()).toBe(2);
    expect(await SyncBatch.countDocuments()).toBe(1);
  });

  it('rolls back recycling, balance, notifications and chain when a later event fails', async () => {
    const user = await createOwner();
    const device = await createDevice(String(user._id));
    const notification = await Notification.create({ userId: user._id, deviceId: device._id,
      deviceName: device.name, message: 'Recycle fixture', type: 'info', isRead: false });
    const envelope = syncEnvelope(String(device._id), [
      { type: 'recycle', payload: {}, timestamp: Date.now(), nonce: crypto.randomUUID() },
      { type: 'status', payload: {}, timestamp: Date.now(), nonce: crypto.randomUUID() },
    ]);
    const response = await POST(syncRequest(envelope, device.secretKey));
    expect(response.status).toBe(409);
    expect(await Device.findById(device._id)).toMatchObject({ isRecycled: false });
    expect(await User.findById(user._id)).toMatchObject({ totalEcoCoins: 100, devicesRecycled: 0, co2Saved: 0 });
    expect(await Notification.findById(notification._id)).toMatchObject({ isRead: false });
    expect(await Transaction.countDocuments()).toBe(0);
    expect(await AuditLedger.countDocuments()).toBe(0);
    expect(await SyncBatch.countDocuments()).toBe(0);
    expect(await AuditHead.findById('global')).toMatchObject({ sequence: 0 });
  });

  it('rolls back device, coin and audit writes when the committed-batch receipt cannot be stored', async () => {
    const user = await createOwner();
    const device = await createDevice(String(user._id));
    const envelope = syncEnvelope(String(device._id), [{ type: 'recycle', payload: {}, timestamp: Date.now(), nonce: crypto.randomUUID() }]);
    const failure = vi.spyOn(SyncBatch, 'create').mockRejectedValueOnce(new Error('Batch receipt failed'));
    try { expect((await POST(syncRequest(envelope, device.secretKey))).status).toBe(500); }
    finally { failure.mockRestore(); }
    expect(await Device.findById(device._id)).toMatchObject({ isRecycled: false });
    expect(await User.findById(user._id)).toMatchObject({ totalEcoCoins: 100, devicesRecycled: 0 });
    expect(await Transaction.countDocuments()).toBe(0);
    expect(await AuditLedger.countDocuments()).toBe(0);
    expect(await SyncBatch.countDocuments()).toBe(0);
    expect(await AuditHead.findById('global')).toMatchObject({ sequence: 0 });
  });

  it('fails closed on audit index initialization errors instead of processing an unprotected batch', async () => {
    const user = await createOwner();
    const device = await createDevice(String(user._id));
    const envelope = syncEnvelope(String(device._id));
    const failure = vi.spyOn(AuditLedger, 'init').mockRejectedValueOnce(new Error('Index initialization failed'));
    try { expect((await POST(syncRequest(envelope, device.secretKey))).status).toBe(500); }
    finally { failure.mockRestore(); }
    expect(await Device.findById(device._id)).toMatchObject({ health: 80 });
    expect(await AuditLedger.countDocuments()).toBe(0);
  });

  it('rejects invalid JSON and oversized wire bodies before effects', async () => {
    const malformed = new NextRequest('http://localhost:3000/api/sync', { method: 'POST', body: '{' });
    expect((await POST(malformed)).status).toBe(400);
    const oversized = new NextRequest('http://localhost:3000/api/sync', { method: 'POST', body: 'x'.repeat(MAX_SYNC_BYTES + 1) });
    expect((await POST(oversized)).status).toBe(413);
    expect(await AuditLedger.countDocuments()).toBe(0);
    const duplicateKey = new NextRequest('http://localhost:3000/api/sync', {
      method: 'POST', body: '{"envelope":{},"envel\\u006fpe":{},"signature":"' + 'a'.repeat(64) + '"}',
    });
    expect((await POST(duplicateKey)).status).toBe(400);
  });

  it('rejects unknown devices and legacy keys and requires all rotated credential fields', async () => {
    const user = await createOwner();
    const device = await createDevice(String(user._id), false);
    const envelope = syncEnvelope(String(device._id));
    expect((await POST(syncRequest(envelope, device.secretKey))).status).toBe(401);
    await Device.updateOne({ _id: device._id }, { $set: { keyProtocolVersion: 1 } });
    expect((await POST(syncRequest(envelope, device.secretKey))).status).toBe(401);
    const unknown = syncEnvelope('0123456789abcdef01234567');
    expect((await POST(syncRequest(unknown, device.secretKey))).status).toBe(401);
    expect(await AuditLedger.countDocuments()).toBe(0);
  });

  it('does not let a valid browser session bypass an invalid device HMAC', async () => {
    const user = await createOwner();
    const device = await createDevice(String(user._id));
    const browser = await ownerRequest(String(user._id), '/api/sync');
    const envelope = syncEnvelope(String(device._id));
    const response = await POST(rawSyncRequest({ envelope, signature: '0'.repeat(64) }, {
      cookie: browser.headers.get('cookie') ?? '',
    }));
    expect(response.status).toBe(401);
    expect(await Device.findById(device._id)).toMatchObject({ health: 80 });
    expect(await AuditLedger.countDocuments()).toBe(0);
  });

  it('rejects unsigned siblings and ambiguous legacy headers, not just unsigned legacy bodies', async () => {
    const user = await createOwner();
    const device = await createDevice(String(user._id));
    const envelope = syncEnvelope(String(device._id));
    const signature = signSyncEnvelope(envelope, device.secretKey);
    expect((await POST(rawSyncRequest({ envelope, signature, events: [] }))).status).toBe(400);
    expect((await POST(rawSyncRequest({ envelope, signature }, { 'x-device-id': String(device._id) }))).status).toBe(400);
    expect((await POST(rawSyncRequest({ ...envelope, signature }))).status).toBe(400);
    expect(await Device.findById(device._id)).toMatchObject({ health: 80 });
    expect(await AuditLedger.countDocuments()).toBe(0);
  });

  it('restricts ledger GET to authenticated owners and admins without disclosing other devices', async () => {
    const owner = await createOwner();
    const other = await createOwner();
    const admin = await createOwner(0, true);
    const device = await createDevice(String(owner._id));
    const envelope = syncEnvelope(String(device._id));
    expect((await POST(syncRequest(envelope, device.secretKey))).status).toBe(200);
    const path = `/api/sync?deviceId=${device._id}`;
    expect((await GET(new NextRequest(`http://localhost:3000${path}`))).status).toBe(401);
    expect((await GET(await ownerRequest(String(other._id), path))).status).toBe(404);
    const owned = await GET(await ownerRequest(String(owner._id), path));
    expect(owned.status).toBe(200);
    expect((await owned.json()).data.count).toBe(2);
    expect((await Device.findById(device._id).orFail()).measurementsReportedAt).toBeInstanceOf(Date);
    const empty = await GET(await ownerRequest(String(other._id), '/api/sync'));
    expect((await empty.json()).data.entries).toEqual([]);
    const privileged = await GET(await ownerRequest(String(admin._id), '/api/sync'));
    const adminData = (await privileged.json()).data;
    expect(adminData.ledgerIntegrity.valid).toBe(true);
    expect(adminData.count).toBeUndefined();
    expect(adminData.entries).toBeUndefined();
    expect((await GET(await ownerRequest(String(admin._id), path))).status).toBe(400);
    expect((await GET(await ownerRequest(String(admin._id), '/api/sync?limit=1'))).status).toBe(400);
  });
});

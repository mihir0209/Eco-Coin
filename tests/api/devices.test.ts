import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import connectDB, { disconnectDB } from '@/lib/mongodb';
import { GET as dashboard } from '@/app/api/dashboard/route';
import { GET, POST, PUT, DELETE } from '@/app/api/devices/route';
import { POST as register } from '@/app/api/devices/register/route';
import { POST as recycle } from '@/app/api/devices/recycle/route';
import { POST as rotate } from '@/app/api/devices/credentials/route';
import { POST as sync } from '@/app/api/sync/route';
import User from '@/models/User';
import Device from '@/models/Device';
import DeviceCode from '@/models/DeviceCode';
import Transaction from '@/models/Transaction';
import Notification from '@/models/Notification';
import AuditLedger from '@/models/AuditLedger';
import AuditHead from '@/models/AuditHead';
import SyncBatch from '@/models/SyncBatch';
import { createOwner, createDevice, syncEnvelope, syncRequest } from '../device-settlement-fixtures';
import { request, sessionCookie, dummyPassword } from './helpers';
describe('Device owner and settlement APIs', () => {
  let cookie: string, id: string, deviceId: string, otherDeviceId: string;
  beforeAll(async () => {
    await connectDB();
    const user = await User.create({ name: 'Device dummy', email: 'device@example.test', password: dummyPassword });
    const other = await User.create({ name: 'Other device dummy', email: 'device-other@example.test', password: dummyPassword });
    id = String(user._id); cookie = await sessionCookie(id);
    const fixture = { name: 'Fixture phone', type: 'smartphone' as const, health: 50, performanceScore: 50, eolPrediction: '1 month', ecoCoins: 50 };
    const device = await Device.create({ ...fixture, userId: id, secretKey: 'a'.repeat(64), keyProtocolVersion: 0 });
    deviceId = String(device._id);
    otherDeviceId = String((await Device.create({ ...fixture, userId: other._id }))._id);
  });
  afterAll(async () => { await disconnectDB(); });
  it('never discloses credentials and cannot read or rename another owner device', async () => {
    expect((await GET(request(`/api/devices?id=${otherDeviceId}`, cookie))).status).toBe(404);
    expect((await PUT(request('/api/devices', cookie, 'PUT', { id: otherDeviceId, name: 'Stolen' }))).status).toBe(404);
    const result = await (await GET(request('/api/devices', cookie))).json();
    expect(result.data.map((device: { _id: string }) => device._id)).toEqual([deviceId]);
    expect(result.data[0].secretKey).toBeUndefined();
    const renamed = await PUT(request('/api/devices', cookie, 'PUT', { id: deviceId, name: 'Renamed' }));
    expect((await renamed.json()).data.name).toBe('Renamed');
  });
  it('rejects direct CRUD and protected device updates', async () => {
    expect((await POST(request('/api/devices', cookie, 'POST', {}))).status).toBe(405);
    expect((await DELETE(request(`/api/devices?id=${deviceId}`, cookie, 'DELETE'))).status).toBe(405);
    for (const field of ['userId', 'health', 'ecoCoins', 'isRecycled', 'secretKey', 'keyProtocolVersion', 'credentialRotatedAt']) {
      expect((await PUT(request('/api/devices', cookie, 'PUT', { id: deviceId, [field]: 999 }))).status).toBe(400);
    }
  });
  it('requires password reauthentication, owner scope and Origin for rotation', async () => {
    expect((await rotate(request('/api/devices/credentials', cookie, 'POST', { deviceId, password: dummyPassword }, null))).status).toBe(403);
    expect((await rotate(request('/api/devices/credentials', cookie, 'POST', { deviceId, password: 'wrong-password' }))).status).toBe(401);
    expect((await rotate(request('/api/devices/credentials', cookie, 'POST', { deviceId: otherDeviceId, password: dummyPassword }))).status).toBe(404);
    const response = await rotate(request('/api/devices/credentials', cookie, 'POST', { deviceId, password: dummyPassword }));
    expect(response.status).toBe(200);
    const first = (await response.json()).data;
    expect(first.protocolVersion).toBe(1); expect(first.secretKey).not.toBe('a'.repeat(64));
    const saved = await Device.findById(deviceId).select('+secretKey +keyProtocolVersion +credentialRotatedAt').orFail();
    expect(saved.secretKey).toBe(first.secretKey); expect(saved.keyProtocolVersion).toBe(1); expect(saved.credentialRotatedAt).toBeInstanceOf(Date);
    const second = (await (await rotate(request('/api/devices/credentials', cookie, 'POST', { deviceId, password: dummyPassword }))).json()).data;
    expect(second.secretKey).not.toBe(first.secretKey);
    expect((await Device.findById(deviceId).select('+secretKey').orFail()).secretKey).toBe(second.secretKey);
    expect((await (await GET(request(`/api/devices?id=${deviceId}`, cookie))).json()).data.secretKey).toBeUndefined();
  });
  it('registers manufacturer codes once using session owner and atomic settlement', async () => {
    await DeviceCode.create({ code: 'DUMMY001-0100', deviceType: 'smartphone', brand: 'Dummy', deviceModel: 'Phone', ecoCoinsValue: 100 });
    expect((await register(request('/api/devices/register', cookie, 'POST', { code: 'DUMMY001-0100', userId: id }))).status).toBe(400);
    const code = (await DeviceCode.findOne().orFail()).code;
    expect((await register(request('/api/devices/register', cookie, 'POST', { code, expectedOwnerId: '0'.repeat(24) }))).status).toBe(409);
    expect(await DeviceCode.exists({ code, isRegistered: true })).toBeNull();
    const result = await register(request('/api/devices/register', cookie, 'POST', { code, expectedOwnerId: id }));
    expect(result.status).toBe(200);
    const json = await result.json(); expect(json.data.coinsAwarded).toBe(100); expect(json.data.device.secretKey).toBeUndefined();
    expect((await User.findById(id).orFail()).totalEcoCoins).toBe(100);
    expect(await Transaction.countDocuments({ userId: id, type: 'earn' })).toBe(1);
    expect((await register(request('/api/devices/register', cookie, 'POST', { code: 'DUMMY001-0100' }))).status).toBeGreaterThanOrEqual(400);
    expect((await User.findById(id).orFail()).totalEcoCoins).toBe(100);
  });
  it('recycles only owner devices exactly once', async () => {
    expect((await recycle(request('/api/devices/recycle', cookie, 'POST', { deviceId: otherDeviceId }))).status).toBeGreaterThanOrEqual(400);
    const before = await User.findById(id).orFail();
    const response = await recycle(request('/api/devices/recycle', cookie, 'POST', { deviceId }));
    expect(response.status).toBe(200); expect((await response.json()).data.device.secretKey).toBeUndefined();
    const after = await User.findById(id).orFail(); expect(after.totalEcoCoins).toBe(before.totalEcoCoins + 50); expect(after.devicesRecycled).toBe(before.devicesRecycled + 1);
    expect((await recycle(request('/api/devices/recycle', cookie, 'POST', { deviceId }))).status).toBeGreaterThanOrEqual(400);
    expect((await User.findById(id).orFail()).totalEcoCoins).toBe(after.totalEcoCoins);
  });
  it('keeps malformed values visible as null alongside valid dashboard credits and rejects recycling without a conflict', async () => {
    const owner = await createOwner(5.5);
    const ownerCookie = await sessionCookie(String(owner._id));
    const malformed = [false, '0', { _id: 25 }, undefined, NaN, Infinity, -1, Number.MAX_SAFE_INTEGER + 1];
    const values = [...malformed, 0, 12.125];
    const { insertedIds } = await Device.collection.insertMany(values.map((ecoCoins, index) => ({
      userId: owner._id, name: `Tablet ${index}`, type: 'tablet', health: 80, performanceScore: 80,
      eolPrediction: '1 year', isRecycled: false, ...(ecoCoins === undefined ? {} : { ecoCoins }),
    })));
    const response = await dashboard(request('/api/dashboard', ownerCookie));
    expect(response.status).toBe(200);
    const devices = (await response.json()).data.devices;
    expect(devices).toHaveLength(values.length);
    for (const [index, value] of values.entries()) {
      const ecoCoins = index < malformed.length ? null : value;
      expect(devices).toContainEqual(expect.objectContaining({ _id: String(insertedIds[index]), ecoCoins }));
    }
    const invalidId = String(insertedIds[0]);
    const result = await recycle(request('/api/devices/recycle', ownerCookie, 'POST', { deviceId: invalidId }));
    expect(result.status).toBe(400);
    expect((await (await GET(request(`/api/devices?id=${invalidId}`, ownerCookie))).json()).data).toMatchObject({ ecoCoins: null, isRecycled: false });
    expect(await User.findById(owner._id)).toMatchObject({ totalEcoCoins: 5.5, devicesRecycled: 0, co2Saved: 0 });
    expect(await Transaction.countDocuments({ userId: owner._id })).toBe(0);
  });
  it('rolls back signed telemetry and audit entries when the same batch recycles a device with invalid credit', async () => {
    const owner = await createOwner(5.5);
    const device = await createDevice(String(owner._id));
    const filter = { _id: device._id };
    await Device.collection.updateOne(filter, { $set: { ecoCoins: '250' } });
    const original = await Device.collection.findOne(filter);
    const notification = await Notification.create({ userId: owner._id, deviceId: device._id, deviceName: device.name,
      message: 'Recycle this device', type: 'info', isRead: false });
    const envelope = syncEnvelope(String(device._id), [
      { type: 'telemetry', payload: { health: 10 }, timestamp: Date.now() - 1000, nonce: randomUUID() },
      { type: 'recycle', payload: {}, timestamp: Date.now(), nonce: randomUUID() },
    ]);
    const response = await sync(syncRequest(envelope, device.secretKey));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/credit/i);
    expect(await Device.collection.findOne(filter)).toEqual(original);
    expect(await User.findById(owner._id)).toMatchObject({ totalEcoCoins: 5.5, devicesRecycled: 0, co2Saved: 0 });
    expect(await Notification.findById(notification._id)).toMatchObject({ isRead: false });
    expect(await Transaction.countDocuments({ userId: owner._id })).toBe(0);
    expect(await AuditLedger.countDocuments()).toBe(0);
    expect(await AuditHead.findById('global')).toMatchObject({ sequence: 0 });
    expect(await SyncBatch.countDocuments()).toBe(0);
  });
});

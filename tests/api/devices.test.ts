import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import connectDB, { disconnectDB } from '@/lib/mongodb';
import { GET, POST, PUT, DELETE } from '@/app/api/devices/route';
import { POST as register } from '@/app/api/devices/register/route';
import { POST as recycle } from '@/app/api/devices/recycle/route';
import { POST as rotate } from '@/app/api/devices/credentials/route';
import User from '@/models/User';
import Device from '@/models/Device';
import DeviceCode from '@/models/DeviceCode';
import Transaction from '@/models/Transaction';
import { request, sessionCookie, dummyPassword } from './helpers';
describe('Device owner and settlement APIs', () => {
  let cookie: string, id: string, deviceId: string, otherDeviceId: string;
  beforeAll(async () => {
    await connectDB();
    const user = await User.create({ name: 'Device dummy', email: 'device@example.test', password: dummyPassword });
    const other = await User.create({ name: 'Other device dummy', email: 'device-other@example.test', password: dummyPassword });
    id = String(user._id); cookie = await sessionCookie(id);
    const fixture = { name: 'Fixture phone', type: 'smartphone', health: 50, performanceScore: 50, eolPrediction: '1 month', ecoCoins: 50 };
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
    const result = await register(request('/api/devices/register', cookie, 'POST', { code: 'DUMMY001-0100' }));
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
});

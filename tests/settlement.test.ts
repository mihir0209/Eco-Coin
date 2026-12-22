import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import mongoose from 'mongoose';
import { registerDevice, recycleDevice } from '@/lib/settlement';
import { disconnectDB } from '@/lib/mongodb';
import DeviceCode from '@/models/DeviceCode';
import Device, { type IDevice } from '@/models/Device';
import User from '@/models/User';
import Transaction from '@/models/Transaction';
import Notification from '@/models/Notification';
import { initializeSettlementFixtures, clearSettlementFixtures, createOwner, createDevice,
  recycleInTransaction } from './device-settlement-fixtures';

const malformedCredits = [true, false, '250', '0', { _id: 25 }, null, undefined, NaN, Infinity, -Infinity, -0.25];

function createCode(deviceType: IDevice['type'] = 'tablet', ecoCoinsValue = 250) {
  return DeviceCode.create({ code: 'CLAIM001-0250', brand: 'Fixture', deviceModel: 'Model 1', deviceType, ecoCoinsValue });
}

describe('Manufacturer claim and shared recycling settlement', () => {
  beforeAll(initializeSettlementFixtures);
  beforeEach(clearSettlementFixtures);
  afterAll(async () => { await clearSettlementFixtures(); await disconnectDB(); });

  it('rejects malformed credits on model writes before storing a code or device', async () => {
    const userId = new mongoose.Types.ObjectId();
    const code = new DeviceCode({ code: 'CLAIM001-0250', brand: 'Fixture', deviceModel: 'Model 1', deviceType: 'tablet' });
    const device = new Device({ userId, name: 'Fixture tablet', type: 'tablet', health: 80, eolPrediction: '1 year', performanceScore: 80 });
    for (const value of [...malformedCredits, 9999.5]) {
      code.set('ecoCoinsValue', value);
      await expect(code.save()).rejects.toMatchObject({ errors: { ecoCoinsValue: expect.anything() } });
    }
    for (const value of [...malformedCredits, Number.MAX_SAFE_INTEGER + 1]) {
      device.set('ecoCoins', value);
      await expect(device.save()).rejects.toMatchObject({ errors: { ecoCoins: expect.anything() } });
    }
    expect(await DeviceCode.countDocuments()).toBe(0);
    expect(await Device.countDocuments()).toBe(0);
  });

  it.each([...malformedCredits, 9999.5])('leaves a code with invalid stored credit %o unclaimed', async (ecoCoinsValue) => {
    const owner = await createOwner(10.5);
    const code = await createCode();
    const filter = { _id: code._id };
    await DeviceCode.collection.updateOne(filter, ecoCoinsValue === undefined ? { $unset: { ecoCoinsValue: '' } } : { $set: { ecoCoinsValue } });
    const original = await DeviceCode.collection.findOne(filter);
    await expect(registerDevice(code.code, String(owner._id))).rejects.toMatchObject({ status: 400 });
    expect(await DeviceCode.collection.findOne(filter)).toEqual(original);
    expect(await User.findById(owner._id)).toMatchObject({ totalEcoCoins: 10.5, devicesOwned: 0 });
    expect(await Device.countDocuments()).toBe(0);
    expect(await Transaction.countDocuments()).toBe(0);
  });

  it.each([0, 12.015625, 9999])('uses the stored credit %d for both awards regardless of the code suffix', async (value) => {
    const owner = await createOwner(10.5);
    const code = await createCode('tablet', value);
    const registered = await registerDevice(code.code, String(owner._id));
    expect(registered).toMatchObject({ coinsAwarded: value, newBalance: 10.5 + value, device: { ecoCoins: value } });
    const deviceId = registered.device._id;
    const recycled = await recycleInTransaction(String(deviceId), String(owner._id));
    expect(recycled).toMatchObject({ coinsAwarded: value, newBalance: 10.5 + 2 * value, device: { ecoCoins: value, isRecycled: true } });
    expect(await DeviceCode.findById(code._id)).toMatchObject({ isRegistered: true, ecoCoinsValue: value });
    expect(await User.findById(owner._id)).toMatchObject({ totalEcoCoins: 10.5 + 2 * value, devicesOwned: 1, devicesRecycled: 1, co2Saved: 0.5 });
    expect(await Transaction.find({ deviceId }).sort({ _id: 1 }).lean()).toMatchObject([{ type: 'earn', amount: value }, { type: 'recycle', amount: value }]);
  });

  it('awards one device and one registration credit under parallel manufacturer-code claims', async () => {
    const first = await createOwner(0);
    const second = await createOwner(0);
    await createCode('desktop');
    const results = await Promise.allSettled([registerDevice('CLAIM001-0250', String(first._id)), registerDevice('claim001-0250', String(second._id))]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected');
    expect(rejected?.status === 'rejected' ? rejected.reason : undefined).toMatchObject({ status: 409 });
    const code = await DeviceCode.findOne({ code: 'CLAIM001-0250' });
    const devices = await Device.find();
    expect(devices).toHaveLength(1);
    expect(devices[0].type).toBe('desktop');
    expect(String(devices[0].userId)).toBe(String(code?.registeredBy));
    const users = await User.find({ _id: { $in: [first._id, second._id] } });
    expect(users.reduce((sum, user) => sum + user.totalEcoCoins, 0)).toBe(250);
    expect(users.reduce((sum, user) => sum + user.devicesOwned, 0)).toBe(1);
    expect(await Transaction.countDocuments({ type: 'earn' })).toBe(1);
    expect(devices[0].toJSON()).not.toHaveProperty('secretKey');
  });

  it('rolls back claim, device, balance and counters if registration receipt creation fails', async () => {
    const owner = await createOwner(10);
    await createCode();
    const failure = vi.spyOn(Transaction, 'create').mockRejectedValueOnce(new Error('Receipt failed'));
    try {
      await expect(registerDevice('CLAIM001-0250', String(owner._id))).rejects.toThrow('Receipt failed');
    } finally { failure.mockRestore(); }
    expect(await DeviceCode.findOne({ code: 'CLAIM001-0250' })).toMatchObject({ isRegistered: false });
    expect(await Device.countDocuments()).toBe(0);
    expect(await User.findById(owner._id)).toMatchObject({ totalEcoCoins: 10, devicesOwned: 0 });
    expect(await Transaction.countDocuments()).toBe(0);
  });

  it.each([...malformedCredits, Number.MAX_SAFE_INTEGER + 1])('rejects stored recycling credit %o without changing the device or alerts', async (ecoCoins) => {
    const owner = await createOwner(10.5);
    const device = await createDevice(String(owner._id));
    const filter = { _id: device._id };
    await Device.collection.updateOne(filter, ecoCoins === undefined ? { $unset: { ecoCoins: '' } } : { $set: { ecoCoins } });
    const original = await Device.collection.findOne(filter);
    const notification = await Notification.create({ userId: owner._id, deviceId: device._id, deviceName: device.name,
      message: 'Recycle this device', type: 'info', isRead: false });
    await expect(recycleInTransaction(String(device._id), String(owner._id))).rejects.toMatchObject({ status: 400 });
    expect(await Device.collection.findOne(filter)).toEqual(original);
    expect(await User.findById(owner._id)).toMatchObject({ totalEcoCoins: 10.5, devicesRecycled: 0, co2Saved: 0 });
    expect(await Transaction.countDocuments()).toBe(0);
    expect(await Notification.findById(notification._id)).toMatchObject({ isRead: false });
  });

  it.each([10000.125, Number.MAX_SAFE_INTEGER])('preserves the original device credit %d above the code limit', async (ecoCoins) => {
    const owner = await createOwner(0);
    const device = await createDevice(String(owner._id));
    await Device.collection.updateOne({ _id: device._id }, { $set: { ecoCoins } });
    const result = await recycleInTransaction(String(device._id), String(owner._id));
    expect(result).toMatchObject({ coinsAwarded: ecoCoins, newBalance: ecoCoins, device: { ecoCoins } });
    expect(await Transaction.findOne({ deviceId: device._id })).toMatchObject({ type: 'recycle', amount: ecoCoins });
  });

  it('credits exactly one recycling transition in parallel and closes owned notifications atomically', async () => {
    const owner = await createOwner(0);
    const device = await createDevice(String(owner._id));
    const notification = await Notification.create({ userId: owner._id, deviceId: device._id, deviceName: device.name,
      message: 'Recycle this device', type: 'info', isRead: false });
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => recycleInTransaction(String(device._id), String(owner._id))));
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    for (const result of results) if (result.status === 'rejected') expect(result.reason).toMatchObject({ status: 409 });
    expect(await User.findById(owner._id)).toMatchObject({ totalEcoCoins: 250, devicesRecycled: 1, co2Saved: 0.5 });
    expect(await Device.findById(device._id)).toMatchObject({ isRecycled: true });
    expect(await Notification.findById(notification._id)).toMatchObject({ isRead: true });
    expect(await Transaction.countDocuments({ deviceId: device._id, type: 'recycle' })).toBe(1);
  });

  it('rejects nonowners and rolls back all effects for a missing owner or late notification write failure', async () => {
    const owner = await createOwner(0);
    const stranger = await createOwner(0);
    const device = await createDevice(String(owner._id));
    await expect(recycleInTransaction(String(device._id), String(stranger._id))).rejects.toMatchObject({ status: 404 });
    const failure = vi.spyOn(Notification, 'updateMany').mockRejectedValueOnce(new Error('Notification failed'));
    try {
      await expect(recycleInTransaction(String(device._id), String(owner._id))).rejects.toThrow('Notification failed');
    } finally { failure.mockRestore(); }
    expect(await User.findById(owner._id)).toMatchObject({ totalEcoCoins: 0, devicesRecycled: 0 });
    expect(await Device.findById(device._id)).toMatchObject({ isRecycled: false });
    expect(await Transaction.countDocuments()).toBe(0);
    await User.deleteOne({ _id: owner._id });
    await expect(recycleInTransaction(String(device._id), String(owner._id))).rejects.toMatchObject({ status: 404 });
    expect(await Device.findById(device._id)).toMatchObject({ isRecycled: false });
    expect(await Transaction.countDocuments()).toBe(0);
  });

  it('requires a real caller transaction rather than silently performing independent writes', async () => {
    const owner = await createOwner(0);
    const device = await createDevice(String(owner._id));
    const session = await mongoose.startSession();
    try {
      await expect(recycleDevice(String(device._id), String(owner._id), session)).rejects.toThrow(/active MongoDB transaction/);
    } finally { await session.endSession(); }
    expect(await Device.findById(device._id)).toMatchObject({ isRecycled: false });
    expect(await User.findById(owner._id)).toMatchObject({ totalEcoCoins: 0 });
  });
});

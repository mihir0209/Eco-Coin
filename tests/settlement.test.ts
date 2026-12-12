import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import mongoose from 'mongoose';
import { registerDevice, recycleDevice } from '@/lib/settlement';
import { disconnectDB } from '@/lib/mongodb';
import DeviceCode from '@/models/DeviceCode';
import Device from '@/models/Device';
import User from '@/models/User';
import Transaction from '@/models/Transaction';
import Notification from '@/models/Notification';
import { initializeSettlementFixtures, clearSettlementFixtures, createOwner, createDevice,
  recycleInTransaction } from './device-settlement-fixtures';

function createCode(deviceType = 'tablet') {
  return DeviceCode.create({ code: 'CLAIM001-0250', brand: 'Fixture', deviceModel: 'Model 1', deviceType, ecoCoinsValue: 250 });
}

describe('Manufacturer claim and shared recycling settlement', () => {
  beforeAll(initializeSettlementFixtures);
  beforeEach(clearSettlementFixtures);
  afterAll(async () => { await clearSettlementFixtures(); await disconnectDB(); });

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

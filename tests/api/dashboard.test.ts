import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import connectDB, { disconnectDB } from '@/lib/mongodb';
import { GET } from '@/app/api/dashboard/route';
import User from '@/models/User';
import Device from '@/models/Device';
import Transaction from '@/models/Transaction';
import { request, sessionCookie, dummyPassword } from './helpers';
describe('Authenticated owner dashboard', () => {
  let cookie: string, adminCookie: string, otherId: string;
  beforeAll(async () => {
    await connectDB();
    const user = await User.create({ name: 'Dashboard dummy', email: 'dashboard@example.test', password: dummyPassword, totalEcoCoins: 350, devicesOwned: 2, devicesRecycled: 1, co2Saved: 1.5 });
    const other = await User.create({ name: 'Other dashboard', email: 'dashboard-other@example.test', password: dummyPassword, totalEcoCoins: 999 });
    const admin = await User.create({ name: 'Dashboard administrator', email: 'dashboard-admin@example.test', password: dummyPassword, isAdmin: true });
    cookie = await sessionCookie(String(user._id)); adminCookie = await sessionCookie(String(admin._id)); otherId = String(other._id);
    const fixture = { userId: user._id, type: 'smartphone' as const, health: 90, eolPrediction: '18 months', ecoCoins: 100, performanceScore: 90 };
    await Device.create([{ ...fixture, name: 'Active' }, { ...fixture, name: 'Recycled', isRecycled: true }]);
    await Transaction.create({ userId: user._id, type: 'earn', amount: 100, description: 'Dummy current month earnings', timestamp: new Date() });
    const lastMonth = new Date(); lastMonth.setDate(1); lastMonth.setMonth(lastMonth.getMonth() - 1);
    const older = new Date(); older.setDate(1); older.setMonth(older.getMonth() - 3);
    await Transaction.create([
      { userId: user._id, type: 'recycle', amount: 50, description: 'Current recycling', timestamp: new Date() },
      { userId: user._id, type: 'earn', amount: 40, description: 'Previous month credit', timestamp: lastMonth },
      { userId: user._id, type: 'earn', amount: 30, description: 'Older credit', timestamp: older },
      { userId: user._id, type: 'redeem', amount: -20, description: 'Spending is not earnings', timestamp: older },
      { userId: user._id, type: 'earn', amount: 70, status: 'pending', description: 'Pending entry' },
      { userId: user._id, type: 'recycle', amount: 40, status: 'failed', description: 'Failed entry' },
      { userId: user._id, type: 'earn', amount: 60, description: 'Legacy disposition: EnergyOrder/123', receiptHash: 'a'.repeat(64) },
      { userId: other._id, type: 'earn', amount: 999, description: 'Foreign credit', timestamp: new Date() },
    ]);
  });
  afterAll(async () => { await disconnectDB(); });
  it('requires cookie identity, not a userId selector', async () => {
    expect((await GET(request('/api/dashboard'))).status).toBe(401);
    expect((await GET(request(`/api/dashboard?userId=${otherId}`, cookie))).status).toBe(403);
    expect((await GET(request('/api/dashboard', adminCookie))).status).toBe(403);
  });
  it('returns owner statistics with safe device and profile DTOs', async () => {
    const response = await GET(request('/api/dashboard', cookie)); expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.data.user.name).toBe('Dashboard dummy'); expect(json.data.user.passwordHash).toBeUndefined();
    expect(json.data.devices.length).toBe(1); expect(json.data.recycledDevices.length).toBe(1);
    expect(json.data.devices[0].secretKey).toBeUndefined(); expect(json.data.recycledDevices[0].secretKey).toBeUndefined();
    expect(json.data.earnings).toEqual({ thisMonth: 150, lastMonth: 40, allTime: 220 });
    expect(json.data.user.totalEcoCoins).toBe(350);
  });
});

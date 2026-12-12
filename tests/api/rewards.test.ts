import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import connectDB, { disconnectDB } from '@/lib/mongodb';
import { GET, POST, PUT, DELETE } from '@/app/api/rewards/route';
import { POST as redeem } from '@/app/api/rewards/redeem/route';
import User from '@/models/User';
import Reward from '@/models/Reward';
import Transaction from '@/models/Transaction';
import { request, sessionCookie, dummyPassword } from './helpers';
describe('Catalog administration and owner redemption', () => {
  let cookie: string, adminCookie: string, id: string, rewardId: string;
  const reward = { title: 'Dummy trees', description: 'Dummy reward only', costInCoins: 75, category: 'environmental' };
  beforeAll(async () => {
    await connectDB();
    const user = await User.create({ name: 'Reward dummy', email: 'reward@example.test', password: dummyPassword, totalEcoCoins: 200 });
    const admin = await User.create({ name: 'Trusted dummy admin', email: 'reward-admin@example.test', password: dummyPassword, isAdmin: true });
    id = String(user._id); cookie = await sessionCookie(id); adminCookie = await sessionCookie(String(admin._id));
  });
  afterAll(async () => { await disconnectDB(); });
  it('gates catalog changes on trusted administrator role and Origin', async () => {
    expect((await POST(request('/api/rewards', cookie, 'POST', reward))).status).toBe(403);
    expect((await POST(request('/api/rewards', adminCookie, 'POST', reward, null))).status).toBe(403);
    const response = await POST(request('/api/rewards', adminCookie, 'POST', reward));
    expect(response.status).toBe(201); rewardId = (await response.json()).data._id;
    expect((await PUT(request('/api/rewards', cookie, 'PUT', { id: rewardId, costInCoins: 0 }))).status).toBe(403);
    expect((await DELETE(request(`/api/rewards?id=${rewardId}`, cookie, 'DELETE'))).status).toBe(403);
    const updated = await PUT(request('/api/rewards', adminCookie, 'PUT', { id: rewardId, costInCoins: 80 }));
    expect((await updated.json()).data.costInCoins).toBe(80);
  });
  it('lists only active rewards to authenticated users', async () => {
    expect((await GET(request('/api/rewards'))).status).toBe(401);
    const inactive = await Reward.create({ ...reward, title: 'Inactive', isActive: false });
    const json = await (await GET(request('/api/rewards?isActive=false', cookie))).json();
    expect(json.data.some((item: { _id: string }) => item._id === String(inactive._id))).toBe(false);
  });
  it('requires owner-derived input and a stable idempotency key', async () => {
    expect((await redeem(request('/api/rewards/redeem', cookie, 'POST', { rewardId }))).status).toBe(400);
    expect((await redeem(request('/api/rewards/redeem', cookie, 'POST', { rewardId, userId: id, idempotencyKey: 'dummy-reward-0001' }))).status).toBe(400);
    const body = { rewardId, idempotencyKey: 'dummy-reward-0001' };
    const response = await redeem(request('/api/rewards/redeem', cookie, 'POST', body));
    expect(response.status).toBe(200); const first = (await response.json()).data;
    expect(first.newBalance).toBe(120); expect(first.coinsDeducted).toBe(80);
    const again = await redeem(request('/api/rewards/redeem', cookie, 'POST', body));
    expect(again.status).toBe(200); const second = (await again.json()).data;
    expect(second.transactionId).toBe(first.transactionId); expect(second.receiptHash).toBe(first.receiptHash);
    expect((await User.findById(id).orFail()).totalEcoCoins).toBe(120);
    expect(await Transaction.countDocuments({ userId: id, type: 'redeem' })).toBe(1);
  });
  it('rejects insufficient funds and deactivates rather than deleting historical rewards', async () => {
    const expensive = await Reward.create({ ...reward, costInCoins: 500 });
    expect((await redeem(request('/api/rewards/redeem', cookie, 'POST', { rewardId: String(expensive._id), idempotencyKey: 'dummy-expensive-0001' }))).status).toBeGreaterThanOrEqual(400);
    expect((await User.findById(id).orFail()).totalEcoCoins).toBe(120);
    expect((await DELETE(request(`/api/rewards?id=${rewardId}`, adminCookie, 'DELETE'))).status).toBe(200);
    expect((await Reward.findById(rewardId).orFail()).isActive).toBe(false);
    expect((await GET(request(`/api/rewards?id=${rewardId}`, cookie))).status).toBe(404);
    expect(await Transaction.exists({ userId: id, rewardId })).not.toBeNull();
  });
});

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import connectDB, { disconnectDB } from '@/lib/mongodb';
import { GET, POST, PUT, DELETE } from '@/app/api/rewards/route';
import { POST as redeem } from '@/app/api/rewards/redeem/route';
import User from '@/models/User';
import Reward from '@/models/Reward';
import Transaction from '@/models/Transaction';
import { request, sessionCookie, dummyPassword } from './helpers';
describe('Catalog administration and owner redemption', () => {
  let cookie: string, adminCookie: string, id: string, rewardId: string, retirementCookie: string, auditorCookie: string;
  const reward = { title: 'Dummy trees', description: 'Dummy reward only', costInCoins: 75, category: 'environmental' as const };
  beforeAll(async () => {
    await connectDB();
    const user = await User.create({ name: 'Reward dummy', email: 'reward@example.test', password: dummyPassword, totalEcoCoins: 200 });
    const admin = await User.create({ name: 'Trusted dummy admin', email: 'reward-admin@example.test', password: dummyPassword, isAdmin: true });
    const retirement = await User.create({ name: 'Retirement only', email: 'reward-retirement@example.test', password: dummyPassword, roles: ['retirement_operator'], roleGrantSource: 'reviewed' });
    const auditor = await User.create({ name: 'Ledger only', email: 'reward-auditor@example.test', password: dummyPassword, roles: ['ledger_auditor'], roleGrantSource: 'reviewed' });
    id = String(user._id); cookie = await sessionCookie(id); adminCookie = await sessionCookie(String(admin._id));
    retirementCookie = await sessionCookie(String(retirement._id)); auditorCookie = await sessionCookie(String(auditor._id));
  });
  afterAll(async () => { await disconnectDB(); });
  it('gates catalog changes on trusted administrator role and Origin', async () => {
    expect((await POST(request('/api/rewards', retirementCookie, 'POST', reward))).status).toBe(403);
    expect((await PUT(request('/api/rewards', retirementCookie, 'PUT', { id: '000000000000000000000001', costInCoins: 3 }))).status).toBe(403);
    expect((await DELETE(request('/api/rewards?id=000000000000000000000001', retirementCookie, 'DELETE'))).status).toBe(403);
    expect((await POST(request('/api/rewards', auditorCookie, 'POST', reward))).status).toBe(403);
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
  it('keeps offers with unusable point costs out of the catalog and preserves historical rows', async () => {
    const offer = await Reward.create({ ...reward, costInCoins: 0 });
    const offerId = String(offer._id);
    for (const costInCoins of [0.5, Number.MAX_SAFE_INTEGER + 1, -1, true, '100', { _id: 25 }]) {
      expect((await POST(request('/api/rewards', adminCookie, 'POST', { ...reward, costInCoins }))).status).toBe(400);
      expect((await PUT(request('/api/rewards', adminCookie, 'PUT', { id: offerId, costInCoins }))).status).toBe(400);
    }
    expect((await GET(request(`/api/rewards?id=${offerId}`, cookie))).status).toBe(200);
    expect((await Reward.findById(offerId).orFail()).costInCoins).toBe(0);
    for (const costInCoins of [0.5, true, '100', { _id: 25 }]) {
      const { insertedId } = await Reward.collection.insertOne({ ...reward, isActive: true, costInCoins });
      const legacyId = String(insertedId);
      const catalog = await (await GET(request('/api/rewards', cookie))).json();
      const ids = catalog.data.map((item: { _id: string }) => item._id);
      expect(ids).toContain(offerId);
      expect(ids).not.toContain(legacyId);
      expect((await GET(request(`/api/rewards?id=${legacyId}`, cookie))).status).toBe(404);
      const intent = { rewardId: legacyId, idempotencyKey: `invalid-${legacyId}`, expectedOwnerId: id };
      expect((await redeem(request('/api/rewards/redeem', cookie, 'POST', intent))).status).toBe(400);
      expect((await Reward.collection.findOne({ _id: insertedId }))?.costInCoins).toEqual(costInCoins);
      expect(await Transaction.countDocuments({ rewardId: legacyId })).toBe(0);
    }
  });
  it('requires owner-derived input and a stable idempotency key', async () => {
    expect((await redeem(request('/api/rewards/redeem', cookie, 'POST', { rewardId }))).status).toBe(400);
    expect((await redeem(request('/api/rewards/redeem', cookie, 'POST', { rewardId, userId: id, idempotencyKey: 'dummy-reward-0001' }))).status).toBe(400);
    const body = { rewardId, idempotencyKey: 'dummy-reward-0001', expectedOwnerId: id };
    const response = await redeem(request('/api/rewards/redeem', cookie, 'POST', body));
    expect(response.status).toBe(200); const first = (await response.json()).data;
    expect(first.newBalance).toBe(120); expect(first.coinsDeducted).toBe(80);
    const again = await redeem(request('/api/rewards/redeem', cookie, 'POST', body));
    expect(again.status).toBe(200); const second = (await again.json()).data;
    expect(second.transactionId).toBe(first.transactionId); expect(second.receiptHash).toBe(first.receiptHash);
    expect((await User.findById(id).orFail()).totalEcoCoins).toBe(120);
    expect(await Transaction.countDocuments({ userId: id, type: 'redeem' })).toBe(1);
  });
  it('rejects stale-tab retries after an account switch without clearing the original settlement', async () => {
    const second = await User.create({ name: 'Second owner', email: 'second-reward@example.test', password: dummyPassword, totalEcoCoins: 200 });
    const secondCookie = await sessionCookie(String(second._id));
    const intent = { rewardId, idempotencyKey: 'dummy-reward-0001', expectedOwnerId: id };
    const switched = await redeem(request('/api/rewards/redeem', secondCookie, 'POST', intent));
    expect(switched.status).toBe(409);
    expect((await User.findById(second._id).orFail()).totalEcoCoins).toBe(200);
    expect(await Transaction.countDocuments({ userId: second._id })).toBe(0);
    const restored = await redeem(request('/api/rewards/redeem', cookie, 'POST', intent));
    expect(restored.status).toBe(200);
    expect((await restored.json()).data).toMatchObject({ idempotent: true, newBalance: 120 });
    expect(await Transaction.countDocuments({ userId: id, type: 'redeem' })).toBe(1);
  });
  it('checks the price shown to the owner before charging, but restores committed receipts first', async () => {
    const owner = await User.create({ name: 'Price check', email: 'price@example.test', password: dummyPassword, totalEcoCoins: 120 });
    const ownerCookie = await sessionCookie(String(owner._id));
    const offer = await Reward.create({ ...reward, costInCoins: 75 });
    const intent = { rewardId: String(offer._id), expectedOwnerId: String(owner._id), idempotencyKey: 'displayed-price-001' };
    const submit = (expectedCost: unknown) => redeem(request('/api/rewards/redeem', ownerCookie, 'POST', { ...intent, expectedCost }));
    for (const expectedCost of [0, 50, 100, null]) expect((await submit(expectedCost)).status).toBe(412);
    for (const malformed of [false, '75', -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) expect((await submit(malformed)).status).toBe(400);
    expect(await Transaction.countDocuments({ userId: owner._id })).toBe(0);
    expect((await User.findById(owner._id).orFail()).totalEcoCoins).toBe(120);
    await Reward.updateOne({ _id: offer._id }, { $set: { costInCoins: 0 } });
    expect((await submit(75)).status).toBe(412);
    const receipt = (await (await submit(0)).json()).data;
    expect(receipt).toMatchObject({ coinsDeducted: 0, newBalance: 120, idempotent: false });
    await Reward.updateOne({ _id: offer._id }, { $set: { costInCoins: 95, isActive: false } });
    for (const expectedCost of [0, 95, null, undefined]) {
      expect((await (await submit(expectedCost)).json()).data).toEqual({ ...receipt, idempotent: true });
    }
    expect(await Transaction.countDocuments({ userId: owner._id })).toBe(1);
  });
  it('rejects insufficient funds and deactivates rather than deleting historical rewards', async () => {
    const expensive = await Reward.create({ ...reward, costInCoins: 500 });
    expect((await redeem(request('/api/rewards/redeem', cookie, 'POST', { rewardId: String(expensive._id), idempotencyKey: 'dummy-expensive-0001', expectedOwnerId: id }))).status).toBe(400);
    expect((await User.findById(id).orFail()).totalEcoCoins).toBe(120);
    expect((await DELETE(request(`/api/rewards?id=${rewardId}`, adminCookie, 'DELETE'))).status).toBe(200);
    expect((await Reward.findById(rewardId).orFail()).isActive).toBe(false);
    expect((await GET(request(`/api/rewards?id=${rewardId}`, cookie))).status).toBe(404);
    expect(await Transaction.exists({ userId: id, rewardId })).not.toBeNull();
  });
});

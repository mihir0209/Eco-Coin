import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import connectDB, { disconnectDB } from '@/lib/mongodb';
import { GET, POST } from '@/app/api/transactions/route';
import User from '@/models/User';
import Transaction from '@/models/Transaction';
import { request, sessionCookie, dummyPassword } from './helpers';
describe('Owner transaction history', () => {
  let cookie: string, id: string, otherId: string;
  beforeAll(async () => {
    await connectDB();
    const user = await User.create({ name: 'Transaction dummy', email: 'transaction@example.test', password: dummyPassword });
    const other = await User.create({ name: 'Other dummy', email: 'transaction-other@example.test', password: dummyPassword });
    id = String(user._id); otherId = String(other._id); cookie = await sessionCookie(id);
    await Transaction.create({ userId: id, type: 'earn', amount: 250, description: 'Dummy settled transaction' });
    await Transaction.create({ userId: otherId, type: 'earn', amount: 999, description: 'Private other transaction' });
  });
  afterAll(async () => { await disconnectDB(); });
  it('cannot create financial entries through CRUD', async () => {
    expect((await POST(request('/api/transactions', cookie, 'POST', { userId: id, amount: 99999, type: 'earn' }))).status).toBe(405);
    expect(await Transaction.countDocuments({ userId: id })).toBe(1);
  });
  it('lists only session-owner history and filters type', async () => {
    expect((await GET(request('/api/transactions'))).status).toBe(401);
    expect((await GET(request(`/api/transactions?userId=${otherId}`, cookie))).status).toBe(403);
    const json = await (await GET(request('/api/transactions', cookie))).json();
    expect(json.data.map((row: { amount: number }) => row.amount)).toEqual([250]);
    expect((await (await GET(request('/api/transactions?type=redeem', cookie))).json()).data).toEqual([]);
  });
});

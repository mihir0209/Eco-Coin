import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import connectDB, { disconnectDB } from '@/lib/mongodb';
import { GET, POST } from '@/app/api/transactions/route';
import { GET as dashboard } from '@/app/api/dashboard/route';
import { dashboardSchema, transactionSchema } from '@/lib/types';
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
  it('pages through tied timestamps and preserves an older receipt across new inserts', async () => {
    const timestamp = new Date('2022-01-01T00:00:00Z');
    const receiptHash = 'a'.repeat(64);
    const receipt = await Transaction.create({ userId: id, type: 'redeem', amount: -5, description: 'Older receipt', timestamp, receiptHash, idempotencyKey: 'internal-retry-key', settlementResult: { private: true } });
    // Legacy rows may have the event timestamp but no Mongoose bookkeeping fields.
    await Transaction.collection.updateOne({ _id: receipt._id }, { $unset: { createdAt: 1, updatedAt: 1 } });
    await Transaction.insertMany(Array.from({ length: 21 }, (_, n) => ({ userId: id, type: 'earn', amount: 1, description: `Entry ${n}`, timestamp })));
    await Transaction.create({ userId: otherId, type: 'earn', amount: 999, description: 'Different owner', timestamp });
    const first = dashboardSchema.parse((await (await dashboard(request('/api/dashboard', cookie))).json()).data);
    expect(first.recentTransactions).toHaveLength(10);
    expect(first.hasOlderTransactions).toBe(true);
    const entries = [...first.recentTransactions];
    await Transaction.create({ userId: id, type: 'earn', amount: 2, description: 'Newer entry' });
    const next = async () => (await GET(request(`/api/transactions?before=${entries.at(-1)!._id}&limit=10&userId=${id}`, cookie))).json();
    entries.push(...(await next()).data);
    entries.push(...(await next()).data);
    expect((await next()).data).toEqual([]);
    expect(entries).toHaveLength(23);
    expect(new Set(entries.map(row => row._id)).size).toBe(23);
    expect(entries.every(row => row.userId === id)).toBe(true);
    expect(entries.at(-1)).toMatchObject({ _id: String(receipt._id), receiptHash });
    expect(transactionSchema.parse(entries.at(-1))).toMatchObject({ timestamp: timestamp.toISOString(), receiptHash });
    expect(entries.at(-1)).not.toHaveProperty('settlementResult');
    expect(entries.at(-1)).not.toHaveProperty('idempotencyKey');
    const other = await Transaction.findOne({ userId: otherId }).orFail();
    expect((await GET(request(`/api/transactions?before=${other._id}`, cookie))).status).toBe(404);
    for (const query of ['before=oops', 'limit=-1', 'limit=101', 'limit=1.5']) {
      expect((await GET(request(`/api/transactions?${query}`, cookie))).status).toBe(400);
    }
  });
});

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import connectDB, { disconnectDB } from '@/lib/mongodb';
import { z } from 'zod';
const execute = promisify(execFile);
let uri: string;
beforeAll(async () => {
  await connectDB();
  const hello = z.object({ setName: z.string() }).parse(await mongoose.connection.db!.admin().command({ hello: 1 }));
  uri = `mongodb://${mongoose.connection.host}:${mongoose.connection.port}/${mongoose.connection.name}?replicaSet=${hello.setName}`;
});
afterAll(disconnectDB);
function cli(file: string, args: string[] = [], database = uri) {
  return execute(process.execPath, [file, ...args], { env: { ...process.env, MONGODB_URI: database }, timeout: 10000 });
}
describe('Explicit operator commands against disposable records', () => {
  it('refuses absent URI instead of selecting a database', async () => {
    await expect(cli('scripts/migrate-indexes.js', [], '')).rejects.toMatchObject({ code: 1 });
    await expect(cli('scripts/provision-admin.js', ['nobody@example.test'], '')).rejects.toMatchObject({ code: 1 });
  });
  it('replaces only the global redemption index without deleting transactions', async () => {
    const transactions = mongoose.connection.db!.collection('transactions');
    await transactions.insertMany([{ userId: 'alice', type: 'redeem', idempotencyKey: 'first', amount: 2 }, { userId: 'bob', type: 'earn', amount: 3 }]);
    await transactions.createIndex({ idempotencyKey: 1 }, { unique: true, sparse: true });
    await transactions.createIndex({ timestamp: 1 }, { name: 'keep_timestamp' });
    await cli('scripts/migrate-indexes.js');
    const indexes = await transactions.indexes();
    expect(indexes.some(index => index.name === 'user_redemption_idempotency' && index.unique)).toBe(true);
    expect(indexes.some(index => index.name === 'idempotencyKey_1')).toBe(false);
    expect(indexes.some(index => index.name === 'keep_timestamp')).toBe(true);
    await transactions.insertOne({ userId: 'bob', type: 'redeem', idempotencyKey: 'first', amount: 2 });
    await expect(transactions.insertOne({ userId: 'alice', type: 'redeem', idempotencyKey: 'first', amount: 2 })).rejects.toMatchObject({ code: 11000 });
    expect(await transactions.countDocuments()).toBe(3);
    await cli('scripts/migrate-indexes.js');
    expect(await transactions.countDocuments()).toBe(3);
  });
  it('halts on duplicate user/redemption keys and preserves every record', async () => {
    const transactions = mongoose.connection.db!.collection('transactions');
    await transactions.dropIndex('user_redemption_idempotency');
    await transactions.insertOne({ userId: 'alice', type: 'redeem', idempotencyKey: 'first', amount: 9 });
    await expect(cli('scripts/migrate-indexes.js')).rejects.toMatchObject({ code: 1 });
    expect(await transactions.countDocuments()).toBe(4);
    expect((await transactions.indexes()).some(index => index.name === 'keep_timestamp')).toBe(true);
  });
  it('elevates only an existing normalized account, revokes sessions, and preserves balances/passwords', async () => {
    const db = mongoose.connection.db!;
    const record = { _id: new mongoose.Types.ObjectId(), email: 'operator@example.test', passwordHash: 'historical-hash', totalEcoCoins: 17, isAdmin: false };
    await db.collection('users').insertOne(record);
    await db.collection('sessions').insertOne({ userId: record._id, tokenHash: 'disposable' });
    await cli('scripts/provision-admin.js', ['OPERATOR@example.test']);
    expect(await db.collection('users').findOne({ _id: record._id })).toEqual({ ...record, isAdmin: true });
    expect(await db.collection('sessions').countDocuments({ userId: record._id })).toBe(0);
    await expect(cli('scripts/provision-admin.js', ['absent@example.test'])).rejects.toMatchObject({ code: 1 });
    expect(await db.collection('users').countDocuments()).toBe(1);
  });
});

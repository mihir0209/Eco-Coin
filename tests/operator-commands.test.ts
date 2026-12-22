import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import connectDB, { disconnectDB } from '@/lib/mongodb';
import { verifyPassword } from '@/lib/password';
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
  it.each([
    { file: 'scripts/migrate-indexes.js', args: [] },
    { file: 'scripts/provision-admin.js', args: ['nobody@example.test'] },
  ])('$file rejects absent or unnamed databases before selecting a default', async ({ file, args }) => {
    const host = uri.slice(0, uri.lastIndexOf('/'));
    for (const database of ['', host, `${host}/?authSource=admin`]) {
      await expect(cli(file, args, database)).rejects.toMatchObject({
        code: 1, stderr: expect.stringMatching(/^Set MONGODB_URI with one explicit database name in the path\s*$/),
      });
    }
  });
  it('refuses demo seeding without a named database even with explicit opt-in', async () => {
    const database = uri.slice(0, uri.lastIndexOf('/') + 1);
    await expect(execute(process.execPath, ['scripts/seed-db.js'], {
      env: { ...process.env, NODE_ENV: 'test', MONGODB_URI: database, ECOCOIN_DEMO_SEED: '1' }, timeout: 10000,
    })).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('explicit database name') });
  });
  it('replaces only the global redemption index without deleting transactions', async () => {
    const transactions = mongoose.connection.db!.collection('transactions');
    await transactions.insertMany([{ userId: 'alice', type: 'redeem', idempotencyKey: 'first', amount: 2 }, { userId: 'bob', type: 'earn', amount: 3 }]);
    await transactions.createIndex({ idempotencyKey: 1 }, { unique: true, sparse: true });
    await transactions.createIndex({ timestamp: 1 }, { name: 'keep_timestamp' });
    await cli('scripts/migrate-indexes.js');
    const indexes = await transactions.indexes();
    expect(indexes.some(index => index.name === 'user_redemption_idempotency' && index.unique)).toBe(true);
    expect(indexes.map(index => index.key)).toContainEqual({ userId: 1, timestamp: -1, _id: -1 });
    expect(await mongoose.connection.db!.collection('authattempts').indexes()).toContainEqual(expect.objectContaining({ key: { expiresAt: 1 }, expireAfterSeconds: 0 }));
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
    await db.collection('users').insertOne({ ...record, recoveryCodeHash: 'obsolete' });
    await db.collection('sessions').insertOne({ userId: record._id, tokenHash: 'disposable' });
    await cli('scripts/provision-admin.js', ['OPERATOR@example.test']);
    expect(await db.collection('users').findOne({ _id: record._id })).toEqual({ ...record, isAdmin: true, sessionVersion: 1 });
    expect(await db.collection('sessions').countDocuments({ userId: record._id })).toBe(0);
    await expect(cli('scripts/provision-admin.js', ['absent@example.test'])).rejects.toMatchObject({ code: 1 });
    expect(await db.collection('users').countDocuments()).toBe(1);
  });

  it('seeds a usable demo once and preserves an existing password, balance and claim on rerun', async () => {
    const db = mongoose.connection.db!;
    const email = 'demo@example.test', password = randomUUID();
    const seed = (demoPassword: string) => execute(process.execPath, ['scripts/seed-db.js'], {
      env: { ...process.env, NODE_ENV: 'test', MONGODB_URI: uri, ECOCOIN_DEMO_SEED: '1', DEMO_EMAIL: email, DEMO_PASSWORD: demoPassword }, timeout: 10000,
    });
    await seed(password);
    const users = db.collection('users'), codes = db.collection('devicecodes');
    const owner = await users.findOne({ email });
    expect(owner?.password).toBeUndefined();
    expect(await verifyPassword(password, owner?.passwordHash)).toBe(true);
    await users.updateOne({ email }, { $set: { totalEcoCoins: 100 } });
    await codes.updateOne({ code: 'DEMODEV1-0100' }, { $set: { isRegistered: true } });
    const claimed = await codes.findOne({ code: 'DEMODEV1-0100' });
    const offers = db.collection('rewards');
    const reward = { title: 'Demo redemption receipt' };
    expect(claimed).toMatchObject({ isRegistered: true, ecoCoinsValue: 100, updatedAt: expect.any(Date) });
    expect(await offers.findOne(reward)).toMatchObject({ isActive: true, costInCoins: 100, updatedAt: expect.any(Date) });
    await offers.updateOne(reward, { $set: { isActive: false, costInCoins: 50 } });
    const editedOffer = await offers.findOne(reward);
    await seed(randomUUID());
    expect(await users.findOne({ email })).toEqual({ ...owner, totalEcoCoins: 100 });
    expect(await codes.find({ code: 'DEMODEV1-0100' }).toArray()).toEqual([claimed]);
    expect(await offers.find(reward).toArray()).toEqual([editedOffer]);
  });
});

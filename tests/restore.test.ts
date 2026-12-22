import { execFile } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { differences, inventory } from '@/scripts/checkpoint';
import { startReplica } from '@/scripts/local-db';
import mongoose from 'mongoose';
import { expect, it } from 'vitest';
import connectDB, { disconnectDB } from '@/lib/mongodb';
import { verifyLedgerIntegrity } from '@/lib/audit_ledger';
import { disposeRetiredRecord, retiredCollection, retirementSnapshot, type DispositionInput } from '@/lib/retirement';
import { redeemReward, registerDevice } from '@/lib/settlement';
import { POST as rotate } from '@/app/api/devices/credentials/route';
import { POST as sync } from '@/app/api/sync/route';
import { GET as current } from '@/app/api/auth/session/route';
import { signOutEverywhere } from '@/lib/account';
import DeviceCode from '@/models/DeviceCode';
import Transaction from '@/models/Transaction';
import Reward from '@/models/Reward';
import User from '@/models/User';
import { request, dummyPassword, sessionCookie } from './api/helpers';
import { syncEnvelope, syncRequest } from './device-settlement-fixtures';

const execute = promisify(execFile);
const checkpoint = (uri: string, action: 'capture' | 'verify', path: string) =>
  execute(process.execPath, ['scripts/checkpoint.js', action, path], {
    env: { ...process.env, MONGODB_URI: uri, MONGODB_LOG_COMMAND: 'debug' }, timeout: 20000,
  });

it('detects BSON, collection and index changes independently and refuses invalid checkpoints', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ecocoin-checkpoint-'));
  const file = join(root, 'checkpoint.json');
  let replica: Awaited<ReturnType<typeof startReplica>> | undefined;
  let client: mongoose.mongo.MongoClient | undefined;
  try {
    replica = await startReplica(join(root, 'db'), 'ecocoin-checkpoint');
    const uri = replica.getUri('checkpoint_drill');
    client = await mongoose.mongo.MongoClient.connect(uri);
    const db = client.db();
    const records = db.collection('records');
    const key = { owner: 1, sequence: -1 } as const;
    const options = { name: 'ordered', unique: true, partialFilterExpression: { active: true } };
    await records.insertOne({ owner: 'private-owner', sequence: 3, active: true });
    await records.createIndex(key, options);
    const baseline = await inventory(db);
    const output = await checkpoint(uri, 'capture', file);
    expect(output.stdout + output.stderr).not.toMatch(/private-owner|mongodb:|checkpoint_drill|records/);
    expect(await inventory(db)).toEqual(baseline);

    await db.createCollection('extra');
    expect(differences(baseline, await inventory(db))).toEqual(['extra']);
    await db.collection('extra').drop();
    await records.updateOne({}, { $set: { sequence: new mongoose.mongo.Double(3) } });
    const retyped = await inventory(db);
    expect(retyped.collections[0]).toMatchObject({ count: 1, indexes: baseline.collections[0].indexes });
    expect(differences(baseline, retyped)).toEqual(['records']);
    await expect(checkpoint(uri, 'verify', file)).rejects.toMatchObject({
      code: 1, stdout: '', stderr: 'Restore mismatch. 1 collection differs.\n',
    });
    expect(await inventory(db)).toEqual(retyped);
    await records.updateOne({}, { $set: { sequence: 3 } });
    expect(await inventory(db)).toEqual(baseline);

    for (const [fields, settings] of [
      [{ sequence: -1, owner: 1 }, options],
      [key, { ...options, unique: false }],
      [key, { ...options, partialFilterExpression: { active: false } }],
    ] as const) {
      await records.dropIndex(options.name);
      await records.createIndex(fields, settings);
      const changed = await inventory(db);
      expect(changed.collections[0].documents).toBe(baseline.collections[0].documents);
      expect(differences(baseline, changed)).toEqual(['records']);
    }
    await db.createCollection('retained');
    const beforeDrop = await inventory(db);
    await records.drop();
    const remaining = await inventory(db);
    expect(differences(beforeDrop, remaining)).toEqual(['records']);
    const [row] = remaining.collections;
    for (const invalid of ['{', { ...remaining, version: 2 }, { version: 1, collections: [row, row] },
      { version: 1, collections: [{ ...row, documents: 'private-owner' }] }]) {
      await writeFile(file, typeof invalid === 'string' ? invalid : JSON.stringify(invalid));
      await expect(checkpoint(uri, 'verify', file)).rejects.toMatchObject({
        code: 1, stdout: '', stderr: expect.stringMatching(/^Checkpoint failed\.[^\n]+\n$/),
      });
    }
    expect(await inventory(db)).toEqual(remaining);
  } finally {
    await client?.close();
    if (!replica || await replica.stop()) await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}, 60000);

async function seedCheckpoint() {
  await connectDB();
  const owner = await User.create({ name: 'Restore owner', email: 'restore@example.test', password: dummyPassword });
  const operator = await User.create({ name: 'Restore operator', email: 'operator@example.test', password: dummyPassword, isAdmin: true });
  const userId = String(owner._id), adminId = String(operator._id);
  const cookie = await sessionCookie(userId);
  const code = await DeviceCode.create({ code: 'RESTORE1-0100', deviceType: 'tablet', brand: 'Restore', deviceModel: 'Tablet', ecoCoinsValue: 100 });
  const { device } = await registerDevice(code.code, userId);
  const deviceId = String(device._id);
  const rotation = await rotate(request('/api/devices/credentials', cookie, 'POST', { deviceId, password: dummyPassword }));
  expect(rotation.status).toBe(200);
  const { secretKey } = (await rotation.json()).data;
  const batch = syncEnvelope(deviceId, [{ type: 'recycle', payload: {}, timestamp: Date.now(), nonce: randomUUID() }]);
  const submit = () => sync(syncRequest(batch, secretKey));
  const response = await submit();
  expect(response.status).toBe(200);
  const originalBatch = await response.json();
  const reward = await Reward.create({ title: 'Test receipt', description: 'No delivery', costInCoins: 50 });
  const rewardId = String(reward._id), key = randomUUID();
  const receipt = await redeemReward(rewardId, userId, key);
  expect(receipt.newBalance).toBe(150);
  const order = { _id: new mongoose.Types.ObjectId(), status: 'partially_filled', side: 'buy', userId,
    escrowCoinsLocked: 100, unitsKwh: 10, filledKwh: 4, remainingKwh: 6 };
  const unresolved = { ...order, _id: new mongoose.Types.ObjectId(), escrowCoinsLocked: 101 };
  await retiredCollection('EnergyOrder').insertMany([order, unresolved]);
  const disposition: DispositionInput = { resource: 'EnergyOrder', recordId: String(order._id), snapshotHash: retirementSnapshot(order),
    reason: 'Disposable restore fixture', evidence: 'Test allocation of remaining escrow to its owner', payouts: [{ userId, amount: 60 }] };
  const settled = await disposeRetiredRecord(disposition, adminId);
  expect(settled.idempotent).toBe(false);
  expect(await verifyLedgerIntegrity()).toEqual({ valid: true, verifiedCount: 2 });
  // Keep the rotating counter well away from expiry during the two restores.
  await mongoose.connection.db!.collection('authattempts').updateMany({}, { $set: { expiresAt: new Date(Date.now() + 3600000) } });
  return async () => {
    expect(await User.findById(userId)).toMatchObject({ totalEcoCoins: 210, devicesOwned: 1, devicesRecycled: 1, co2Saved: 0.5 });
    expect(await retiredCollection('EnergyOrder').findOne({ _id: unresolved._id })).toEqual(unresolved);
    expect(await verifyLedgerIntegrity()).toEqual({ valid: true, verifiedCount: 2 });
    expect((await current(request('/api/auth/session', cookie))).status).toBe(200);
    expect(await (await submit()).json()).toEqual(originalBatch);
    const prior = await disposeRetiredRecord(disposition, adminId);
    expect(prior.idempotent).toBe(true);
    expect(prior.disposition.toObject()).toEqual(settled.disposition.toObject());
    const retry = await redeemReward(rewardId, userId, key);
    expect(retry).toEqual({ ...receipt, idempotent: true });
    const expected = createHmac('sha256', process.env.ATTESTATION_SECRET!).update(JSON.stringify([
      'eco-coin-redemption-v1', receipt.transactionId, userId, rewardId, 50, 150, receipt.settledAt, key,
    ])).digest('hex');
    expect(retry.receiptHash === expected).toBe(true);
    expect(await Transaction.countDocuments({ userId })).toBe(4);
    const next = await redeemReward(rewardId, userId, randomUUID());
    expect(next).toMatchObject({ idempotent: false, newBalance: 160 });
    expect(await Transaction.countDocuments({ userId })).toBe(5);
    await signOutEverywhere(owner);
    expect((await current(request('/api/auth/session', cookie))).status).toBe(401);
    expect(await verifyLedgerIntegrity()).toEqual({ valid: true, verifiedCount: 2 });
  };
}

it('rejects an incomplete cold copy and resumes a complete, isolated WiredTiger restore', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ecocoin-restore-'));
  const source = join(root, 'source');
  const path = join(root, 'baseline.json');
  const name = 'ecocoin-drill';
  let replica: Awaited<ReturnType<typeof startReplica>> | undefined;
  try {
    replica = await startReplica(source, name);
    process.env.MONGODB_URI = replica.getUri('restore_drill');
    const verify = await seedCheckpoint();
    const baseline = await inventory(mongoose.connection.db!);
    await checkpoint(process.env.MONGODB_URI, 'capture', path);
    const contents = await readFile(path, 'utf8');
    expect(JSON.parse(contents)).toEqual(baseline);
    expect(contents).not.toMatch(/restore@example|RESTORE1|receiptHash|tokenHash|mongodb:|administratorId/);
    await expect(checkpoint(process.env.MONGODB_URI, 'capture', path)).rejects.toMatchObject({ code: 1 });
    expect(await readFile(path, 'utf8')).toBe(contents);
    const { config } = await mongoose.connection.db!.admin().command({ replSetGetConfig: 1 });
    const port = mongoose.connection.port;
    await disconnectDB();
    expect(await replica.stop()).toBe(true);
    // A stopped, single-member set retains its local address. Only one copy may run at a time.
    for (const copy of ['incomplete', 'complete']) {
      const dbPath = join(root, copy);
      await cp(source, dbPath, { recursive: true, force: false, errorOnExist: true });
      replica = await startReplica(dbPath, name, port);
      expect(replica.dbPath).toBe(dbPath);
      const uri = replica.getUri('restore_drill');
      // Check first with the driver so Mongoose cannot recreate a missing index or audit head.
      const driver = await mongoose.mongo.MongoClient.connect(uri, { serverSelectionTimeoutMS: 5000 });
      try {
        const db = driver.db();
        const restored = await db.admin().command({ replSetGetConfig: 1 });
        expect(restored.config).toMatchObject({
          _id: config._id, version: config.version, members: config.members, settings: config.settings,
        });
        if (copy === 'incomplete') {
          await db.collection('auditheads').deleteMany({});
          await db.collection('energyorders').deleteOne({ escrowCoinsLocked: 101 });
          await db.collection('transactions').dropIndex('user_redemption_idempotency');
          await db.collection('users').updateOne({ isAdmin: false }, { $inc: { totalEcoCoins: 1 } });
          await expect(checkpoint(uri, 'verify', path)).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('4 collections differ') });
          expect((await db.collection('transactions').indexes()).some(index => index.name === 'user_redemption_idempotency')).toBe(false);
          expect(await db.collection('auditheads').countDocuments()).toBe(0);
        } else await checkpoint(uri, 'verify', path);
      } finally { await driver.close(); }
      if (copy === 'complete') {
        process.env.MONGODB_URI = uri;
        await connectDB();
        await verify();
        await disconnectDB();
      }
      expect(await replica.stop()).toBe(true);
    }
  } finally {
    process.env.MONGODB_URI = 'memory';
    try { await disconnectDB(); } finally {
      if (!replica || await replica.stop()) await rm(root, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}, 120000);

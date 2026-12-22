import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { type Db, Decimal128, Long, MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, expect, it } from 'vitest';

const execute = promisify(execFile);
let replica: MongoMemoryReplSet, client: MongoClient;
beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  client = await MongoClient.connect(replica.getUri('reconciliation'));
});
afterAll(async () => {
  try { await client?.close(); } finally { await replica?.stop(); }
});

function cli(uri: string, args: string[] = []) {
  return execute(process.execPath, ['scripts/reconcile.js', ...args], {
    env: { ...process.env, MONGODB_URI: uri, MONGODB_LOG_ALL: 'debug', MONGODB_LOG_PATH: 'stdout' }, timeout: 12000,
  });
}

async function inventory(db: Db) {
  const result = new Map();
  for (const { name } of await db.listCollections({}, { nameOnly: true }).toArray()) {
    const collection = db.collection(name);
    result.set(name, { indexes: await collection.indexes(), bson: await collection.find({}, { raw: true }).sort({ _id: 1 }).toArray() });
  }
  return result;
}

it('does not create collections or indexes on an empty replica database', async () => {
  const result = await cli(replica.getUri('empty'));
  expect(result.stderr).toBe('');
  expect(JSON.parse(result.stdout)).toMatchObject({ energyOrders: { journaled: 0 }, balances: { whole: 0 }, offers: { total: 0 } });
  expect(await inventory(client.db('empty'))).toEqual(new Map());
});

it('reports only counts, honoring prior journals before exact arithmetic and preserving raw BSON and indexes', async () => {
  const db = client.db(), owner = new ObjectId(), missing = new ObjectId();
  const order = (fields: Record<string, unknown> = {}) => ({
    _id: new ObjectId(), side: 'buy', status: 'partially_filled', userId: owner,
    escrowCoinsLocked: 100, unitsKwh: 10, remainingKwh: 6, filledKwh: 4, ...fields,
  });
  const exact = order(), rounded = order({ escrowCoinsLocked: 101, userId: missing });
  const closed = order({ status: 'filled', escrowCoinsLocked: null });
  await db.collection('energyorders').insertMany([
    rounded, closed, exact, // 60.6 paid as 60 historically, a closed journal, and an outstanding exact 60.
    order({ userId: owner.toHexString(), unitsKwh: 0.3, remainingKwh: 0.1, filledKwh: 0.2, escrowCoinsLocked: 90 }),
    order({ userId: missing, status: 'open' }), order({ remainingKwh: 0, filledKwh: 10 }),
    order({ userId: missing.toHexString(), escrowCoinsLocked: 101 }), order({ escrowCoinsLocked: 1 }), order({ escrowCoinsLocked: 100.0001 }),
    order({ userId: missing, filledKwh: 3 }), order({ escrowCoinsLocked: 100.00001 }), order({ remainingKwh: '6' }),
    order({ userId: 'A'.repeat(24) }), order({ userId: { private: 'invalid owner' } }), order({ escrowCoinsLocked: Decimal128.fromString('100') }),
    order({ side: 'sell' }), order({ status: 'filled' }), order({ status: 'cancelled' }), order({ side: 'BUY' }),
  ]);
  await db.collection('retirementdispositions').insertMany([
    { resource: 'EnergyOrder', recordId: rounded._id, payouts: [{ amount: 60 }], evidence: 'private evidence' },
    { resource: 'EnergyOrder', recordId: closed._id }, { resource: 'StakePosition', recordId: exact._id },
    { resource: 'EnergyOrder', recordId: exact._id.toHexString() }, { resource: ['EnergyOrder'], recordId: exact._id },
  ]);
  await db.collection('users').insertMany([
    { _id: owner, email: 'private@example.test', totalEcoCoins: 17.125 }, { name: 'Missing balance' },
    ...[0, Number.MAX_SAFE_INTEGER, null, true, '100', NaN, Infinity, -Infinity, -0.5, Long.MAX_VALUE, Number.MAX_SAFE_INTEGER + 1]
      .map(totalEcoCoins => ({ totalEcoCoins })),
  ]);
  await db.collection('users').createIndex({ email: 1 }, { name: 'keep_index' });
  await db.collection('rewards').insertMany([
    ...[0, '100', true, NaN, 1.5, Number.MAX_SAFE_INTEGER + 1].map(costInCoins => ({ isActive: true, costInCoins })),
    ...[Number.MAX_SAFE_INTEGER, -1, Decimal128.fromString('100')].map(costInCoins => ({ isActive: false, costInCoins })),
    { isActive: false }, { isActive: 'true', costInCoins: null }, { costInCoins: Infinity },
  ]);
  const before = await inventory(db);
  const { stdout, stderr } = await cli(replica.getUri(db.databaseName));
  expect(stderr).toBe('');
  expect(JSON.parse(stdout)).toEqual({
    energyOrders: {
      journaled: 2, otherUnjournaled: 4, unresolvedBuys: { whole: 3, zero: 1, fractional: 3, malformed: 6 }, buysMissingBeneficiary: 3,
    },
    balances: { whole: 2, fractional: 1, missing: 1, nonnumeric: 3, nonfinite: 3, negative: 1, unsafe: 2 },
    offers: { total: 12, invalidActive: 5, invalidInactive: 3, invalidUnknownActivity: 2 },
  });
  expect(await inventory(db)).toEqual(before);
});

it('rejects inputs and suppresses URI details, raw read errors and partial reports on both streams', async () => {
  for (const uri of ['', 'mongodb://private:fixture@127.0.0.1/?authSource=admin']) {
    await expect(cli(uri)).rejects.toMatchObject({ code: 1, stdout: '', stderr: 'Set MONGODB_URI with one explicit database name in the path\n' });
  }
  const db = client.db('failed'), uri = replica.getUri(db.databaseName);
  await expect(cli(uri, ['private-argument'])).rejects.toMatchObject({ code: 1, stdout: '', stderr: 'Usage: node scripts/reconcile.js\n' });
  // The last read fails with a MongoDB error containing a document value.
  await db.collection('broken').insertOne({ raw: 'private@example.test' });
  await db.createCollection('rewards', { viewOn: 'broken', pipeline: [{ $project: { costInCoins: { $toDouble: '$raw' } } }] });
  await expect(cli(uri)).rejects.toMatchObject({
    code: 1, stdout: '', stderr: 'Reconciliation failed; check replica set snapshot support and read access.\n',
  });
});

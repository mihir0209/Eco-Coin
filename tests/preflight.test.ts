import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { MongoMemoryReplSet, MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

const execute = promisify(execFile);
let replica: MongoMemoryReplSet, client: mongoose.mongo.MongoClient, db: mongoose.mongo.Db, uri: string;
beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  client = await mongoose.mongo.MongoClient.connect(replica.getUri('preflight'));
});
beforeEach(() => {
  db = client.db(randomUUID());
  uri = replica.getUri(db.databaseName);
});
afterAll(async () => {
  try { await client?.close(); } finally { await replica?.stop(); }
});

function cli(script: string, overrides: Record<string, string | undefined> = {}) {
  return execute(process.execPath, [`scripts/${script}.js`], {
    timeout: 10000, env: {
      SystemRoot: process.env.SystemRoot, NODE_ENV: 'production', MONGODB_URI: uri,
      ECOCOIN_ORIGIN: 'https://evaluation.example.test:8443', ATTESTATION_SECRET: 'é'.repeat(16), ...overrides,
    },
  });
}

async function inventory() {
  const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map(c => c.name).sort();
  return Promise.all(names.map(async name => {
    const collection = db.collection(name);
    return JSON.stringify([name, await collection.indexes(), await collection.find().sort({ _id: 1 }).toArray()]);
  }));
}

async function check(failure?: string, overrides: Record<string, string | undefined> = {}) {
  const before = await inventory();
  const result = cli('preflight', { MONGODB_LOG_ALL: 'debug', ...overrides });
  if (failure) await expect(result).rejects.toMatchObject({ code: 1, stdout: '', stderr: `${failure}\n` });
  else await expect(result).resolves.toEqual({
    stdout: 'Preflight passed. Verified HTTPS origin, signing key length and transaction read. Index scope is db:migrate only (redemption, history and expiry).\n', stderr: '',
  });
  expect(await inventory()).toEqual(before);
}

const transactionsError = 'Could not verify the db:migrate indexes on transactions.';
const expiryError = 'Could not verify the db:migrate indexes on authattempts.';

it('leaves an empty database empty, then reads in a real, aborted transaction after migration', async () => {
  await check(transactionsError);
  await db.collection('transactions').insertOne({ type: 'redeem', userId: 'owner', idempotencyKey: randomUUID() });
  await cli('migrate-indexes');
  const aborted = async () => (await db.admin().serverStatus()).transactions.totalAborted;
  const before = await aborted();
  await check();
  expect(await aborted()).toBe(before + 1);
  await db.collection('authattempts').dropIndex('expiresAt_1');
  await check(expiryError);
});

it('checks key order, uniqueness and exact filters independently of index names', async () => {
  await cli('migrate-indexes');
  const transactions = db.collection('transactions');
  const name = 'user_redemption_idempotency';
  const key = { userId: 1, idempotencyKey: 1 } as const;
  const partialFilterExpression = { idempotencyKey: { $type: 'string' }, type: 'redeem' };
  for (const spec of [
    { key: { idempotencyKey: 1, userId: 1 }, unique: true, partialFilterExpression },
    { key, partialFilterExpression },
    { key, unique: true, partialFilterExpression: { ...partialFilterExpression, status: 'settled' } },
  ] as const) {
    await transactions.dropIndex(name);
    await transactions.createIndexes([{ name, ...spec }]);
    await check(transactionsError);
  }
  await transactions.dropIndex(name);
  await transactions.createIndex(key, { name: 'another_name', unique: true, partialFilterExpression });
  await check();
  await transactions.dropIndex('another_name');
  await transactions.createIndex(key, { name, unique: true, partialFilterExpression, collation: { locale: 'en', strength: 2 } });
  await check(transactionsError);
  await transactions.dropIndex(name);
  await transactions.createIndex(key, { name, unique: true, partialFilterExpression });
  const history = 'userId_1_timestamp_-1__id_-1';
  await transactions.dropIndex(history);
  await transactions.createIndex({ userId: 1, _id: -1, timestamp: -1 }, { name: history });
  await check(transactionsError);
});

it('requires a full, nonunique expiry index with a zero TTL', async () => {
  await cli('migrate-indexes');
  const attempts = db.collection('authattempts');
  for (const options of [{ expireAfterSeconds: 10 }, { expireAfterSeconds: 0, unique: true },
    { expireAfterSeconds: 0, partialFilterExpression: { count: 1 } }]) {
    await attempts.dropIndex('expiresAt_1');
    await attempts.createIndex({ expiresAt: 1 }, options);
    await check(expiryError);
  }
});

it.each([1, -1] as const)('detects obsolete uniqueness in direction %i and leaves removal to migration', async direction => {
  await cli('migrate-indexes');
  const transactions = db.collection('transactions');
  await transactions.createIndex({ idempotencyKey: direction }, { unique: true, sparse: true, name: 'old_global' });
  await transactions.createIndex({ idempotencyKey: direction }, { name: 'keep_nonunique' });
  await check('Obsolete global unique idempotency index found. Check db:migrate.');
  await cli('migrate-indexes');
  expect((await transactions.indexes()).map(i => i.name)).toContain('keep_nonunique');
  await check();
});

it('rejects a standalone with all migration indexes present', async () => {
  const standalone = await MongoMemoryServer.create();
  try {
    uri = standalone.getUri('preflight');
    const driver = await mongoose.mongo.MongoClient.connect(uri);
    try {
      db = driver.db();
      await cli('migrate-indexes');
      await check('A writable MongoDB replica set or mongos is required.');
    } finally { await driver.close(); }
  } finally { await standalone.stop(); }
});

it('rejects invalid configuration with bounded diagnostics, including driver errors', async () => {
  for (const ECOCOIN_ORIGIN of [undefined, 'http://127.0.0.1:8080', 'https://example.test/', 'https://EXAMPLE.test', 'https://example.test:443', 'invalid']) {
    await check('Set ECOCOIN_ORIGIN to the exact HTTPS origin.', { ECOCOIN_ORIGIN });
  }
  for (const ATTESTATION_SECRET of [undefined, ' '.repeat(32), 'a'.repeat(31)]) {
    await check('Set ATTESTATION_SECRET to a nonblank signing key of at least 32 bytes.', { ATTESTATION_SECRET });
  }
  for (const MONGODB_URI of [undefined, 'memory', uri.replace(db.databaseName, '')]) {
    await check('Set MONGODB_URI with one explicit database name in the path', { MONGODB_URI });
  }
  await check('Preflight failed. Check MongoDB connectivity and transaction read support.', { MONGODB_URI: `${uri}&privateMarker=1` });
});

'use strict';
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { createHmac, randomUUID } = require('node:crypto');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { promisify } = require('node:util');
const { MongoClient } = require('mongoose').mongo;
const { startReplica } = require('./local-db');
const { childEnvironment, freePort, httpClient, withSmoke } = require('./smoke-production');
const execute = promisify(execFile);

async function replicaConfig(uri) {
  const client = await MongoClient.connect(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    const { config } = await client.db('admin').command({ replSetGetConfig: 1 });
    const { _id, settings, members, version } = config;
    assert(settings.replicaSetId);
    return { _id, settings, members, version };
  } finally { await client.close(); }
}

async function restartSmoke({ withServers, signingKey, signal }) {
  const email = `${randomUUID()}@example.test`, password = randomUUID(), replacement = randomUUID();
  const code = 'DEMODEV1-0100';
  const port = await freePort();
  const dir = await mkdtemp(join(tmpdir(), 'ecocoin-restart-'));
  const dbPath = join(dir, 'db');
  let originalConfig;

  async function run(seedPassword, exercise) {
    signal.throwIfAborted();
    const replica = await startReplica(dbPath, 'ecocoin-restart', port);
    try {
      assert.equal(replica.dbPath, dbPath);
      const uri = replica.getUri('restart_smoke');
      // Check the saved member before the seed CLI or Next can write anything.
      const config = await replicaConfig(uri);
      if (originalConfig) assert.deepEqual(config, originalConfig);
      else originalConfig = config;
      await execute(process.execPath, [require.resolve('./seed-db')], {
        cwd: dir, timeout: 15000, windowsHide: true, signal,
        env: { ...childEnvironment, NODE_ENV: 'test', MONGODB_URI: uri, ECOCOIN_DEMO_SEED: '1', DEMO_EMAIL: email, DEMO_PASSWORD: seedPassword },
      });
      return await withServers(uri, async start => {
        const request = httpClient(await start(), signal);
        const { data: owner, cookie } = await request('/api/auth/login', { method: 'POST', body: { email, password } });
        assert(cookie);
        return exercise(request, owner, cookie);
      });
    } finally { assert(await replica.stop()); }
  }

  try {
    const { deviceId, intent, receipt } = await run(password, async (request, owner, cookie) => {
      assert.equal(owner.totalEcoCoins, 0);
      const claim = await request('/api/devices/register', { method: 'POST', cookie, body: { code, expectedOwnerId: owner._id } });
      assert.equal(claim.data.newBalance, 100);
      const deviceId = claim.data.device._id;
      const recycled = await request('/api/devices/recycle', { method: 'POST', cookie, body: { deviceId } });
      assert.equal(recycled.data.newBalance, 200);
      const offers = await request('/api/rewards', { cookie });
      const offer = offers.data.find(item => item.title === 'Demo redemption receipt');
      assert.equal(offer?.costInCoins, 100);
      const intent = { rewardId: offer._id, expectedOwnerId: owner._id, idempotencyKey: randomUUID() };
      const { data: receipt } = await request('/api/rewards/redeem', { method: 'POST', cookie, body: intent });
      assert.equal(receipt.idempotent, false);
      assert.equal(receipt.reward._id, offer._id);
      assert.equal(receipt.coinsDeducted, 100);
      assert.equal(receipt.newBalance, 100);
      return { deviceId, intent, receipt };
    });

    await run(replacement, async (request, owner, cookie) => {
      assert.equal(owner._id, intent.expectedOwnerId);
      assert.equal(owner.totalEcoCoins, 100);
      await request('/api/auth/login', { method: 'POST', body: { email, password: replacement }, expected: 401 });
      await request('/api/devices/register', { method: 'POST', cookie, body: { code, expectedOwnerId: owner._id }, expected: 409 });
      const retry = await request('/api/rewards/redeem', { method: 'POST', cookie, body: intent });
      assert.deepEqual(retry.data, { ...receipt, idempotent: true });
      const expected = createHmac('sha256', signingKey).update(JSON.stringify([
        'eco-coin-redemption-v1', receipt.transactionId, owner._id, intent.rewardId, 100, 100, receipt.settledAt, intent.idempotencyKey,
      ])).digest('hex');
      assert(retry.data.receiptHash === expected);
      const { data } = await request('/api/dashboard', { cookie });
      assert.equal(data.earnings.allTime, 200);
      assert.equal(data.user.totalEcoCoins, 100);
      assert.equal(data.devices.length, 0);
      assert.deepEqual(data.recycledDevices.map(device => device._id), [deviceId]);
      assert.equal(data.hasOlderTransactions, false);
      assert.deepEqual(data.recentTransactions.map(entry => entry.type).sort(), ['earn', 'recycle', 'redeem']);
      const debit = data.recentTransactions.find(entry => entry.type === 'redeem');
      assert.equal(debit._id, receipt.transactionId);
      assert.equal(debit.amount, -100);
      assert(debit.receiptHash === expected);
    });
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 3 }); }
}

if (require.main === module) {
  // mongod and its cleanup helper inherit this CLI's environment. Preserve startReplica's production guard.
  process.env = { ...childEnvironment, NODE_ENV: process.env.NODE_ENV === 'production' ? 'production' : 'test' };
  withSmoke(restartSmoke).then(() => {
    console.log('Demo restart passed. The original login, claim and signed receipt survived reseeding with 200 earned, 100 remaining and three transactions.');
  }).catch(error => {
    const line = error.stack?.match(/smoke-restart\.js:(\d+)/)?.[1];
    console.error(`Demo restart failed (${error.name}, line ${line ?? 'unknown'}). Check the build, local environment files, MongoDB binary and demo flow.`);
    process.exitCode = 1;
  });
}

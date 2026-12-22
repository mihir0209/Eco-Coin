'use strict';
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { existsSync } = require('node:fs');
const { createServer } = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const mongoose = require('mongoose');

// Only OS runtime paths reach child processes; never inherit application configuration.
const childEnvironment = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR'].filter(key => process.env[key]).map(key => [key, process.env[key]]));

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function stop(child, exited) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  let timer;
  try {
    await Promise.race([exited, new Promise(resolve => { timer = setTimeout(resolve, 3000); })]);
  } finally { clearTimeout(timer); }
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL');
    await exited;
  }
}

async function withSmoke(exercise) {
  const root = path.resolve(__dirname, '..');
  // Next loads these files itself. Refuse rather than expose a local operator configuration.
  for (const file of ['.env', '.env.local', '.env.production', '.env.production.local']) {
    if (existsSync(path.join(root, file))) throw new Error(`Move ${file} out of this checkout before the disposable smoke check`);
  }
  assert(existsSync(path.join(root, '.next', 'BUILD_ID')), 'Run npm run build first');
  const signingKey = randomBytes(32).toString('hex');
  const controller = new AbortController();
  const signal = controller.signal;

  // Each group of Next processes must exit before its database can be stopped.
  async function withServers(uri, run) {
    const children = [];
    const terminate = () => { for (const { child } of children) child.kill('SIGTERM'); };
    async function start(externalOrigin) {
      signal.throwIfAborted();
      const port = await freePort();
      const origin = `http://127.0.0.1:${port}`;
      const child = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
        cwd: root,
        env: { ...childEnvironment, NODE_ENV: 'production', ECOCOIN_ORIGIN: externalOrigin ?? origin, MONGODB_URI: uri, ATTESTATION_SECRET: signingKey, NEXT_TELEMETRY_DISABLED: '1' },
        stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
      });
      const exited = once(child, 'exit');
      void exited.catch(() => undefined);
      children.push({ child, exited });
      let startup = '';
      child.stdout.on('data', chunk => { startup = (startup + chunk.toString()).slice(-2048); });
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        signal.throwIfAborted();
        if (child.exitCode !== null || child.signalCode !== null) throw new Error('Production server exited before readiness');
        try {
          const response = await fetch(`${origin}/login`, { signal: AbortSignal.timeout(1500) });
          await response.body?.cancel();
          if (response.ok && /Ready in/.test(startup) && child.exitCode === null) return origin;
        } catch { /* A starting server may not accept connections yet. */ }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      throw new Error('Production server did not become ready');
    }
    signal.addEventListener('abort', terminate, { once: true });
    try { return await run(start); }
    finally {
      signal.removeEventListener('abort', terminate);
      await Promise.all(children.map(({ child, exited }) => stop(child, exited)));
    }
  }

  const interrupt = () => controller.abort(new Error('Smoke interrupted or timed out'));
  const overall = setTimeout(interrupt, 120000);
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  try {
    await exercise({ withServers, signingKey, signal });
    signal.throwIfAborted();
  } finally {
    clearTimeout(overall);
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
  }
}

function withProduction(exercise) {
  return withSmoke(async ({ withServers, signal }) => {
    const repl = new MongoMemoryReplSet({ instanceOpts: [{ launchTimeout: 10000 }], replSet: { count: 1, ip: '127.0.0.1', storageEngine: 'wiredTiger', spawn: { env: childEnvironment } } });
    let database;
    try {
      await repl.start();
      signal.throwIfAborted();
      const uri = repl.getUri(`smoke_${randomBytes(8).toString('hex')}`);
      database = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 5000 }).asPromise();
      const db = database.db;
      // Establish production constraints before admitting HTTP writes, without importing app modules.
      await db.collection('users').createIndex({ email: 1 }, { unique: true });
      await db.collection('devicecodes').createIndex({ code: 1 }, { unique: true });
      await db.collection('transactions').createIndex({ userId: 1, idempotencyKey: 1 }, {
        name: 'user_redemption_idempotency', unique: true,
        partialFilterExpression: { type: 'redeem', idempotencyKey: { $type: 'string' } },
      });
      const code = 'SMOKE001-0100';
      await db.collection('devicecodes').insertOne({ code, deviceType: 'laptop', brand: 'Disposable', deviceModel: 'Smoke', ecoCoinsValue: 100, isRegistered: false });
      const rewardId = new mongoose.Types.ObjectId();
      await db.collection('rewards').insertOne({ _id: rewardId, title: 'Evaluation receipt only', description: 'No external fulfillment', costInCoins: 50, category: 'other', isActive: true, createdAt: new Date(), updatedAt: new Date() });
      await withServers(uri, start => exercise({ db, start, code, rewardId, signal }));
    } finally {
      try { if (database) await database.close(); } finally { await repl.stop(); }
    }
  });
}

function httpClient(origin, signal) {
  return async function request(route, { method = 'GET', body, cookie, expected = 200, requestOrigin = origin } = {}) {
    signal.throwIfAborted();
    const response = await fetch(`${origin}${route}`, {
      method, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json', ...(requestOrigin ? { Origin: requestOrigin } : {}) }), ...(cookie ? { Cookie: cookie } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    assert.equal(response.status, expected, `${method} ${route} status`);
    const json = await response.json();
    assert.equal(json.success, expected < 400, `${method} ${route} success`);
    return { data: json.data, cookie: response.headers.get('set-cookie')?.split(';')[0], setCookie: response.headers.get('set-cookie') };
  };
}

async function httpSmoke({ db, start, code, rewardId, signal }) {
    const request = httpClient(await start(), signal);
    function privateFields(data) {
      for (const field of ['password', 'passwordHash', 'secretKey', 'tokenHash', 'recoveryCodeHash', 'sessionVersion', 'isAdmin']) assert.equal(data[field], undefined, `Public response leaks ${field}`);
    }
    const password = randomBytes(24).toString('hex');
    const email = `smoke-${randomUUID()}@example.test`;
    const account = await request('/api/auth/register', { method: 'POST', body: { name: 'Disposable owner', email, password }, expected: 201 });
    assert(account.cookie);
    assert.match(account.setCookie, /HttpOnly/i);
    assert.match(account.setCookie, /Secure/i);
    assert.match(account.setCookie, /SameSite=Strict/i);
    privateFields(account.data);
    const cookie = account.cookie;
    await request('/api/auth/session', { expected: 401 });
    await request('/api/auth/session', { cookie });
    await request('/api/auth/login', { method: 'POST', body: { email, password: 'wrong-password' }, expected: 401 });
    await request('/api/devices/register', { method: 'POST', cookie, body: { code }, requestOrigin: 'https://foreign.example.test', expected: 403 });
    await request('/api/devices/register', { method: 'POST', cookie, body: { code }, requestOrigin: null, expected: 403 });
    const claim = await request('/api/devices/register', { method: 'POST', cookie, body: { code, expectedOwnerId: account.data._id } });
    privateFields(claim.data.device);
    assert.equal(claim.data.newBalance, 100);
    const deviceId = String(claim.data.device._id);
    await request('/api/devices/register', { method: 'POST', cookie, body: { code }, expected: 409 });
    const other = await request('/api/auth/register', { method: 'POST', body: { name: 'Other owner', email: `other-${email}`, password }, expected: 201 });
    await request(`/api/devices?id=${deviceId}`, { cookie: other.cookie, expected: 404 });
    await request('/api/devices', { method: 'PUT', cookie: other.cookie, body: { id: deviceId, name: 'Unauthorized rename' }, expected: 404 });
    await request('/api/devices/recycle', { method: 'POST', cookie: other.cookie, body: { deviceId }, expected: 404 });
    const recycled = await request('/api/devices/recycle', { method: 'POST', cookie, body: { deviceId } });
    assert.equal(recycled.data.newBalance, 200);
    await request('/api/devices/recycle', { method: 'POST', cookie, body: { deviceId }, expected: 409 });
    const intent = { rewardId: String(rewardId), idempotencyKey: randomUUID(), expectedOwnerId: account.data._id };
    const redemption = await request('/api/rewards/redeem', { method: 'POST', cookie, body: intent });
    assert.equal(redemption.data.newBalance, 150);
    assert.equal(redemption.data.coinsDeducted, 50);
    assert.match(redemption.data.receiptHash, /^[a-f0-9]{64}$/);
    await request('/api/rewards/redeem', { method: 'POST', cookie: other.cookie, body: intent, expected: 409 });
    const retry = await request('/api/rewards/redeem', { method: 'POST', cookie, body: intent });
    assert.deepEqual(retry.data, { ...redemption.data, idempotent: true });
    const dashboard = await request('/api/dashboard', { cookie });
    assert.equal(dashboard.data.user.totalEcoCoins, 150);
    assert.equal(dashboard.data.recycledDevices.length, 1);
    assert.equal(dashboard.data.devices.length, 0);
    const ownerId = new mongoose.Types.ObjectId(account.data._id);
    assert.equal(await db.collection('transactions').countDocuments({ userId: ownerId }), 3);
    assert.equal(await db.collection('transactions').countDocuments({ userId: ownerId, type: 'redeem' }), 1);
    assert.equal(await db.collection('transactions').countDocuments({ userId: ownerId, type: 'earn' }), 1);
    assert.equal(await db.collection('transactions').countDocuments({ userId: ownerId, type: 'recycle' }), 1);
    assert.equal(await db.collection('devices').countDocuments({ userId: ownerId }), 1);
    const stranger = await db.collection('users').findOne({ _id: new mongoose.Types.ObjectId(other.data._id) });
    assert.equal(stranger.totalEcoCoins, 0);
    assert.equal(await db.collection('transactions').countDocuments({ userId: stranger._id }), 0);
    await request('/api/auth/logout', { method: 'POST', cookie, body: {} });
    await request('/api/auth/session', { cookie, expected: 401 });
    const login = await request('/api/auth/login', { method: 'POST', body: { email, password } });
    assert(login.cookie);
    await request('/api/auth/session', { cookie: login.cookie });
    console.log('Production HTTP smoke passed for sessions, origin checks, code claims, owner isolation, recycling, redemption retries and logout.');
}

module.exports = { withProduction, childEnvironment, withSmoke, freePort, httpClient };
if (require.main === module) {
  withProduction(httpSmoke).catch(() => {
    console.error('Production HTTP smoke failed. Check the build, local environment files, MongoDB binary and HTTP invariants.');
    process.exitCode = 1;
  });
}

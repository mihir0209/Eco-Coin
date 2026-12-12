#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { MongoMemoryReplSet, MongoMemoryServer } = require('mongodb-memory-server');

async function startLocalDB() {
  if (process.env.NODE_ENV === 'production') throw new Error('Local database runner is for development only');
  const dbPath = path.resolve(process.env.LOCAL_DB_PATH || './data/db');
  const port = Number(process.env.MONGODB_PORT || 27017);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid local database port');
  fs.mkdirSync(dbPath, { recursive: true });
  // One persistent member; fail on bind/start errors rather than select another port or database.
  const server = new MongoMemoryReplSet({
    replSet: { count: 1, name: 'ecocoin-local', storageEngine: 'wiredTiger', ip: '127.0.0.1' },
  });
  // Preconfigure the member so replica-set startup uses start(true): never choose another port.
  server.servers.push(new MongoMemoryServer({ instance: {
    port, dbPath, ip: '127.0.0.1', replSet: 'ecocoin-local', storageEngine: 'wiredTiger',
  } }));
  await server.start();
  console.log(`Local development replica set ready on loopback port ${port}. No records were seeded.`);
  console.log(`Set MONGODB_URI=mongodb://127.0.0.1:${port}/ecocoin?replicaSet=ecocoin-local`);
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    // Never clean persistent storage when shutting down.
    await server.stop({ doCleanup: false });
  };
  process.once('SIGINT', () => { void shutdown().catch(() => { process.exitCode = 1; }); });
  process.once('SIGTERM', () => { void shutdown().catch(() => { process.exitCode = 1; }); });
  return server;
}

if (require.main === module) {
  startLocalDB().catch(() => {
    console.error('Local replica set could not start. Check the configured port, data path and MongoDB binary availability. No fallback was attempted.');
    process.exitCode = 1;
  });
}
module.exports = startLocalDB;

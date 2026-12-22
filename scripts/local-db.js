#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { MongoClient } = require('mongoose').mongo;

/** @param {string} dbPath @param {string} name @param {number} [port] */
async function startReplica(dbPath, name, port) {
  if (process.env.NODE_ENV === 'production') throw new Error('Local database runner is for development only');
  fs.mkdirSync(dbPath, { recursive: true });
  // MongoMemoryReplSet forces a reconfiguration on restart, even for an unchanged member.
  const server = new MongoMemoryServer({ instance: {
    port, dbPath, ip: '127.0.0.1', replSet: name, storageEngine: 'wiredTiger',
  } });
  await server.start(true); // Never substitute a different port when one was supplied.
  const stop = () => server.stop({ doCleanup: false });
  try {
    const host = `127.0.0.1:${server.instanceInfo.port}`;
    const getUri = database => `${server.getUri(database)}?replicaSet=${name}`;
    const direct = await MongoClient.connect(server.getUri('admin'), { directConnection: true, serverSelectionTimeoutMS: 5000 });
    try {
      const admin = direct.db();
      const { config } = await admin.command({ replSetGetConfig: 1 });
      if (config._id !== name || config.members.length !== 1 || config.members[0].host !== host) {
        throw new Error('Use the original replica set name and loopback port for this data directory');
      }
    } catch (error) {
      if (error.codeName !== 'NotYetInitialized') throw error;
      await direct.db().command({ replSetInitiate: { _id: name, members: [{ _id: 0, host }] } });
    } finally { await direct.close(); }
    // A normal replica-set connection waits for a writable primary, including after recovery.
    const primary = await MongoClient.connect(getUri('admin'), { serverSelectionTimeoutMS: 30000 });
    await primary.close();
    return { getUri, stop, dbPath: server.instanceInfo.dbPath };
  } catch (error) {
    await stop();
    throw error;
  }
}

async function startLocalDB() {
  const dbPath = path.resolve(process.env.LOCAL_DB_PATH || './data/db');
  const port = Number(process.env.MONGODB_PORT || 27017);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid local database port');
  const server = await startReplica(dbPath, 'ecocoin-local', port);
  console.log(`Local development replica set ready on loopback port ${port}. No records were seeded.`);
  console.log(`Set MONGODB_URI=${server.getUri('ecocoin')}`);
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    await server.stop();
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
module.exports.startReplica = startReplica;

'use strict';
const { isDeepStrictEqual } = require('node:util');
const { DatabaseUriError, requireNamedDatabase } = require('./mongodb-uri');
const { migrationIndexes, isGlobalIdempotencyIndex } = require('./indexes');
class CommandError extends Error {}

function matchesIndex(index, expected) {
  // Key order determines the sort supported by a compound index. Filter field order is immaterial.
  return isDeepStrictEqual(Object.entries(index.key), Object.entries(expected.key))
    && isDeepStrictEqual(index.partialFilterExpression, expected.partialFilterExpression)
    && (index.unique ?? false) === (expected.unique ?? false)
    && index.expireAfterSeconds === expected.expireAfterSeconds
    && (!index.collation || index.collation.locale === 'simple')
    && !index.hidden && !index.sparse;
}

async function checkIndexes(db) {
  for (const [name, expected] of Object.entries(migrationIndexes)) {
    const indexes = await db.collection(name).indexes().catch(() => []);
    if (!expected.every(spec => indexes.some(index => matchesIndex(index, spec)))) {
      throw new CommandError(`Could not verify the db:migrate indexes on ${name}.`);
    }
    if (name === 'transactions' && indexes.some(isGlobalIdempotencyIndex)) {
      throw new CommandError('Obsolete global unique idempotency index found. Check db:migrate.');
    }
  }
}

async function main() {
  const uri = requireNamedDatabase(process.env.MONGODB_URI);
  const origin = process.env.ECOCOIN_ORIGIN;
  const url = origin && URL.canParse(origin) ? new URL(origin) : null;
  if (url?.protocol !== 'https:' || origin !== url.origin) {
    throw new CommandError('Set ECOCOIN_ORIGIN to the exact HTTPS origin.');
  }
  const key = process.env.ATTESTATION_SECRET;
  if (!key?.trim() || Buffer.byteLength(key) < 32) {
    throw new CommandError('Set ATTESTATION_SECRET to a nonblank signing key of at least 32 bytes.');
  }

  const { MongoClient } = require('mongoose').mongo;
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 5000, socketTimeoutMS: 5000,
    mongodbLogPath: { write() {} }, // Driver logging can expose hostnames and command results.
  });
  try {
    await client.connect();
    const db = client.db();
    const hello = await db.admin().command({ hello: 1 });
    if (!hello.isWritablePrimary || (!hello.setName && hello.msg !== 'isdbgrid')) {
      throw new CommandError('A writable MongoDB replica set or mongos is required.');
    }
    await client.withSession(async session => {
      session.startTransaction();
      try {
        await db.collection('transactions').findOne({}, { session, projection: { _id: 1 } });
      } finally { await session.abortTransaction(); }
    });
    await checkIndexes(db);
  } finally { await client.close(); }
  console.log('Preflight passed. Verified HTTPS origin, signing key length and transaction read. Index scope is db:migrate only (redemption, history and expiry).');
}

main().catch(error => {
  console.error(error instanceof CommandError || error instanceof DatabaseUriError
    ? error.message : 'Preflight failed. Check MongoDB connectivity and transaction read support.');
  process.exitCode = 1;
});

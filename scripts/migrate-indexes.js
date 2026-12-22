'use strict';
const mongoose = require('mongoose');
const { DatabaseUriError, requireNamedDatabase } = require('./mongodb-uri');
const { redemptionFilter, migrationIndexes, isGlobalIdempotencyIndex } = require('./indexes');
class CommandError extends Error {}

async function main() {
  const uri = requireNamedDatabase(process.env.MONGODB_URI);
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    const db = mongoose.connection.db;
    const collection = db.collection('transactions');
    // Explicitly create an empty collection if absent. Never sync/drop unrelated indexes or records.
    const exists = await db.listCollections({ name: 'transactions' }, { nameOnly: true }).hasNext();
    if (!exists) await db.createCollection('transactions');
    const duplicate = await collection.aggregate([
      { $match: redemptionFilter },
      { $group: { _id: { userId: '$userId', key: '$idempotencyKey' }, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } }, { $limit: 1 },
    ]).hasNext();
    if (duplicate) throw new CommandError('Duplicate user/redemption keys require explicit reconciliation; migration made no record changes');
    for (const [name, indexes] of Object.entries(migrationIndexes)) {
      await db.collection(name).createIndexes(indexes);
    }
    for (const index of await collection.indexes()) {
      if (isGlobalIdempotencyIndex(index)) await collection.dropIndex(index.name);
    }
    console.log('Redemption, history and expiry indexes ready. All transactions and unrelated indexes preserved.');
  } finally { await mongoose.disconnect(); }
}
main().catch(error => {
  console.error(error instanceof CommandError || error instanceof DatabaseUriError
    ? error.message : 'Index migration failed; check explicit database configuration and index definitions.');
  process.exitCode = 1;
});

'use strict';
const mongoose = require('mongoose');
class CommandError extends Error {}

async function main() {
  const uri = process.env.MONGODB_URI;
  if (!uri || !/^mongodb(?:\+srv)?:\/\//.test(uri)) throw new CommandError('Set an explicit MONGODB_URI; this migration never starts or seeds another database');
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    const db = mongoose.connection.db;
    const collection = db.collection('transactions');
    // Explicitly create an empty collection if absent. Never sync/drop unrelated indexes or records.
    const exists = await db.listCollections({ name: 'transactions' }, { nameOnly: true }).hasNext();
    if (!exists) await db.createCollection('transactions');
    const duplicate = await collection.aggregate([
      { $match: { type: 'redeem', idempotencyKey: { $type: 'string' } } },
      { $group: { _id: { userId: '$userId', key: '$idempotencyKey' }, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } }, { $limit: 1 },
    ]).hasNext();
    if (duplicate) throw new CommandError('Duplicate user/redemption keys require explicit reconciliation; migration made no record changes');
    await collection.createIndex({ userId: 1, idempotencyKey: 1 }, {
      name: 'user_redemption_idempotency', unique: true,
      partialFilterExpression: { type: 'redeem', idempotencyKey: { $type: 'string' } },
    });
    for (const index of await collection.indexes()) {
      if (index.unique && Object.keys(index.key).length === 1 && index.key.idempotencyKey === 1) await collection.dropIndex(index.name);
    }
    console.log('Redemption index migrated; all transactions and unrelated indexes preserved.');
  } finally { await mongoose.disconnect(); }
}
main().catch(error => { console.error(error instanceof CommandError ? error.message : 'Index migration failed; check explicit database configuration and index definitions.'); process.exitCode = 1; });

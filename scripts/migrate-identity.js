'use strict';
const mongoose = require('mongoose');
const crypto = require('node:crypto');
const { DatabaseUriError, requireNamedDatabase } = require('./mongodb-uri');

const migrationId = 'identity-access-state-v1';
class CommandError extends Error {}

async function main() {
  const uri = requireNamedDatabase(process.env.MONGODB_URI);
  if (process.argv.length !== 2) throw new CommandError('Run: npm run db:migrate:identity');
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    const db = mongoose.connection.db;
    const users = db.collection('users');
    const prior = await db.collection('schema_migrations').findOne({ _id: migrationId });
    if (prior) {
      console.log('Identity migration already completed. No user records changed.');
      return;
    }
    const legacyAdmins = await users.find({ isAdmin: true, roleMigrationVersion: { $ne: 1 } }, {
      projection: { _id: 1, sessionVersion: 1 },
    }).toArray();
    for (const user of legacyAdmins) {
      await mongoose.connection.transaction(async (session) => {
        const result = await users.updateOne({ _id: user._id, roleMigrationVersion: { $ne: 1 } }, {
          $set: {
            roles: ['catalog_operator', 'retirement_operator', 'ledger_auditor'],
            roleGrantSource: 'legacy_private_evaluation',
            roleMigrationVersion: 1,
          },
          $inc: { sessionVersion: 1 },
          $unset: { recoveryCodeHash: 1 },
        }, { session });
        if (result.modifiedCount !== 1) return;
        await db.collection('sessions').deleteMany({ userId: user._id }, { session });
        await db.collection('accessroleaudits').insertOne({
          targetUserId: user._id,
          actorType: 'system',
          actorUserId: null,
          action: 'legacy_migrated',
          source: 'legacy_private_evaluation',
          note: 'One-time legacy isAdmin migration; role access remains private-evaluation-only until reviewed.',
          requestId: crypto.randomUUID(),
          occurredAt: new Date(),
        }, { session });
      });
    }
    await users.updateMany({ accessState: { $exists: false } }, {
      $set: { accessState: 'registered_unverified', emailVerifiedAt: null, roleMigrationVersion: 1 },
    });
    await db.collection('invitations').createIndex({ tokenHash: 1 }, { unique: true, name: 'invitation_token_hash_unique' });
    await db.collection('invitations').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'invitation_expiry' });
    await db.collection('emailverifications').createIndex({ tokenHash: 1 }, { unique: true, name: 'email_verification_token_hash_unique' });
    await db.collection('emailverifications').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'email_verification_expiry' });
    await db.collection('accessroleaudits').createIndex({ requestId: 1 }, { unique: true, name: 'access_role_request_unique' });
    try {
      await db.collection('schema_migrations').insertOne({ _id: migrationId, completedAt: new Date(), migratedLegacyOperators: legacyAdmins.length });
      console.log(`Identity migration completed. Legacy private operators migrated: ${legacyAdmins.length}. Balances and ledger records were untouched.`);
    } catch (error) {
      if (error && error.code === 11000) console.log('Identity migration completed concurrently. No additional user records changed.');
      else throw error;
    }
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof CommandError || error instanceof DatabaseUriError
    ? error.message
    : 'Identity migration failed; check explicit database configuration.');
  process.exitCode = 1;
});

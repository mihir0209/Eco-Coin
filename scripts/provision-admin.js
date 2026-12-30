'use strict';
const mongoose = require('mongoose');
const { DatabaseUriError, requireNamedDatabase } = require('./mongodb-uri');
class CommandError extends Error {}

async function main() {
  const uri = requireNamedDatabase(process.env.MONGODB_URI);
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email || process.argv.length !== 3) throw new CommandError('Run npm run admin:provision -- existing-user@example.com');
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    const db = mongoose.connection.db;
    const user = await db.collection('users').findOne({ email });
    if (!user) throw new CommandError('Existing account not found; register the account first');
    await mongoose.connection.transaction(async session => {
      const result = await db.collection('users').updateOne({ _id: user._id, email }, {
        $set: { isAdmin: true }, $inc: { sessionVersion: 1 }, $unset: { recoveryCodeHash: 1 },
      }, { session });
      if (result.matchedCount !== 1) throw new CommandError('Account changed during provisioning');
      await db.collection('sessions').deleteMany({ userId: user._id }, { session });
    });
    console.log('Legacy private-evaluation administrator provisioned. This does not grant public roles; use reviewed role provisioning for explicit public access.');
  } finally { await mongoose.disconnect(); }
}
main().catch(error => {
  console.error(error instanceof CommandError || error instanceof DatabaseUriError
    ? error.message : 'Administrator provisioning failed; check explicit database configuration.');
  process.exitCode = 1;
});

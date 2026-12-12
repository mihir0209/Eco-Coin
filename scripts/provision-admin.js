'use strict';
const mongoose = require('mongoose');
class CommandError extends Error {}

async function main() {
  const uri = process.env.MONGODB_URI;
  const email = process.argv[2]?.trim().toLowerCase();
  if (!uri || !/^mongodb(?:\+srv)?:\/\//.test(uri) || !email || process.argv.length !== 3) throw new CommandError('Set an explicit MONGODB_URI and run npm run admin:provision -- existing-user@example.com');
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    const db = mongoose.connection.db;
    const user = await db.collection('users').findOne({ email });
    if (!user) throw new CommandError('Existing account not found; register the account first');
    // Revoke old sessions before privilege elevation; roles are loaded from DB on every request.
    await db.collection('sessions').deleteMany({ userId: user._id });
    await db.collection('users').updateOne({ _id: user._id }, { $set: { isAdmin: true } });
    console.log('Administrator provisioned; sign in again. No password or balance was changed.');
  } finally { await mongoose.disconnect(); }
}
main().catch(error => { console.error(error instanceof CommandError ? error.message : 'Administrator provisioning failed; check explicit database configuration.'); process.exitCode = 1; });

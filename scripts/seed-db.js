const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');
const { hashPassword } = require('../lib/password.ts');
const { DatabaseUriError, requireNamedDatabase } = require('./mongodb-uri');

// Use insert-only writes. Mongoose's timestamped upserts also touch existing records.
async function seedFixtures(db, email, password) {
  const now = new Date();
  const insertMissing = (collection, key, fields) => db.collection(collection).updateOne(key, {
    $setOnInsert: { ...fields, createdAt: now, updatedAt: now },
  }, { upsert: true });
  await db.collection('users').createIndex({ email: 1 }, { unique: true });
  await db.collection('devicecodes').createIndex({ code: 1 }, { unique: true });
  await insertMissing('users', { email }, {
    name: 'Demo User', passwordHash: await hashPassword(password), isAdmin: false, sessionVersion: 0,
    avatar: '', totalEcoCoins: 0, devicesOwned: 0, devicesRecycled: 0, co2Saved: 0,
  });
  await insertMissing('rewards', { title: 'Demo redemption receipt' }, {
    description: 'Demo only: records a points redemption, with no cash value, discount, donation or external fulfillment.',
    costInCoins: 100, category: 'other', isActive: true,
  });
  await insertMissing('devicecodes', { code: 'DEMODEV1-0100' }, {
    deviceType: 'smartphone', brand: 'Demo', deviceModel: 'Sample device', ecoCoinsValue: 100, isRegistered: false,
  });
}

async function seedDatabase() {
  require('dotenv').config({ path: fs.existsSync(path.resolve('.env.local')) ? '.env.local' : '.env' });
  if (process.env.NODE_ENV === 'production' || process.env.ECOCOIN_DEMO_SEED !== '1') {
    throw new Error('Demo seeding requires ECOCOIN_DEMO_SEED=1 in nonproduction');
  }
  const uri = requireNamedDatabase(process.env.MONGODB_URI?.trim());
  const email = process.env.DEMO_EMAIL?.trim().toLowerCase();
  const password = process.env.DEMO_PASSWORD;
  if (!email || email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password || password.length < 12 || password.length > 1024) {
    throw new Error('Invalid demo credentials');
  }
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('Replica set required');
    await seedFixtures(mongoose.connection.db, email, password);
    console.log('Demo fixtures added where absent. Existing records and passwords were not changed.');
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  seedDatabase().catch(error => {
    console.error(error instanceof DatabaseUriError ? error.message
      : 'Demo seed failed. Check explicit opt-in, demo credentials and replica-set connection configuration.');
    process.exitCode = 1;
  });
}
module.exports = seedDatabase;

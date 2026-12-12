const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');
const seedData = require('./seed-db-fn');

async function seedDatabase() {
  require('dotenv').config({ path: fs.existsSync(path.resolve('.env.local')) ? '.env.local' : '.env' });
  if (process.env.NODE_ENV === 'production' || process.env.ECOCOIN_DEMO_SEED !== '1') {
    throw new Error('Demo seeding requires ECOCOIN_DEMO_SEED=1 in nonproduction');
  }
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri || uri === 'memory') throw new Error('Set MONGODB_URI to an explicit persistent development replica set');
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('Replica set required');
    await seedData(mongoose, { demo: true, email: process.env.DEMO_EMAIL, password: process.env.DEMO_PASSWORD });
    console.log('Demo fixtures added where absent. Existing records and passwords were not changed.');
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  seedDatabase().catch(() => {
    console.error('Demo seed failed. Check explicit opt-in, demo credentials and replica-set connection configuration.');
    process.exitCode = 1;
  });
}
module.exports = seedDatabase;

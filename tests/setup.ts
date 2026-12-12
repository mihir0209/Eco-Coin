// Tests never inherit a configured database URI or seed the application database.
process.env.MONGODB_URI = 'memory';
Object.assign(process.env, { NODE_ENV: 'test' });
process.env.MONGOMS_RUNTIME_DOWNLOAD = 'true';
process.env.ATTESTATION_SECRET = 'unit-test-only-receipt-signing-key-not-for-production';

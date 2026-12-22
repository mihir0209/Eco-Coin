'use strict';
const { createHash } = require('node:crypto');
const { readFile, writeFile } = require('node:fs/promises');
const { isDeepStrictEqual } = require('node:util');
const { MongoClient } = require('mongoose').mongo;
const { z } = require('zod');
const { requireNamedDatabase } = require('./mongodb-uri');

const digest = z.string().regex(/^[0-9a-f]{64}$/);
const checkpoint = z.strictObject({
  version: z.literal(1),
  collections: z.array(z.strictObject({ name: z.string().min(1), count: z.int().nonnegative(), documents: digest, indexes: digest })).min(1),
});

// Metadata commands cannot use a snapshot session. Require a stable catalog across the data scan.
async function catalog(db) {
  const entries = await db.listCollections({}, { nameOnly: true }).toArray();
  const indexes = new Map();
  for (const { name, type } of entries) {
    if (type !== 'collection') throw new Error('Expected ordinary collections');
    const definitions = await db.collection(name).listIndexes({ raw: true }).toArray();
    const hash = createHash('sha256');
    // Sort whole definitions. Sorting fields inside a compound key changes its meaning.
    for (const definition of definitions.sort(Buffer.compare)) hash.update(definition);
    indexes.set(name, hash.digest('hex'));
  }
  return indexes;
}

async function inventory(db) {
  const indexes = await catalog(db);
  const collections = [];
  await db.client.withSession({ snapshot: true }, async session => {
    for (const name of [...indexes.keys()].sort()) {
      const hash = createHash('sha256');
      let count = 0;
      const cursor = db.collection(name).find({}, { raw: true, session }).sort({ _id: 1 });
      for await (const row of cursor) {
        if (!Buffer.isBuffer(row)) throw new Error('Expected raw BSON');
        hash.update(row);
        count++;
      }
      collections.push({ name, count, documents: hash.digest('hex'), indexes: indexes.get(name) });
    }
  });
  if (!isDeepStrictEqual(indexes, await catalog(db))) throw new Error('Catalog changed during scan');
  return checkpoint.parse({ version: 1, collections });
}

function differences(expected, actual) {
  const byName = rows => new Map(rows.map(row => [row.name, row]));
  const before = byName(expected.collections), after = byName(actual.collections);
  if (before.size !== expected.collections.length) throw new Error('Duplicate collection in checkpoint');
  const names = new Set([...before.keys(), ...after.keys()]);
  return [...names].filter(name => !isDeepStrictEqual(before.get(name), after.get(name))).sort();
}

async function main([action, file, ...extra]) {
  if (!['capture', 'verify'].includes(action) || !file || extra.length) {
    console.error('Usage: npm run db:checkpoint -- <capture|verify> <file>');
    process.exitCode = 1;
    return;
  }
  const uri = requireNamedDatabase(process.env.MONGODB_URI);
  const expected = action === 'verify' && checkpoint.parse(JSON.parse(await readFile(file, 'utf8')));
  const client = await MongoClient.connect(uri, { serverSelectionTimeoutMS: 5000, mongodbLogPath: { write() {} } });
  let current;
  try { current = await inventory(client.db()); } finally { await client.close(); }
  if (!expected) {
    await writeFile(file, JSON.stringify(current, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    console.log(`Captured ${current.collections.length} collections. Store the checkpoint separately from the backup.`);
    return;
  }
  const changed = differences(expected, current);
  if (changed.length) {
    console.error(`Restore mismatch. ${changed.length} ${changed.length === 1 ? 'collection differs' : 'collections differ'}.`);
    process.exitCode = 1;
  } else console.log(`Matched documents and indexes for ${current.collections.length} collections.`);
}

module.exports = { inventory, differences };
if (require.main === module) main(process.argv.slice(2)).catch(() => {
  console.error('Checkpoint failed. Check the named database, snapshot access, stable collections and checkpoint file. Capture needs a new file.');
  process.exitCode = 1;
});

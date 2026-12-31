'use strict';

const { DatabaseUriError, requireNamedDatabase } = require('./mongodb-uri');

const reinstatementIndex = {
  key: { compensatesTransactionId: 1 },
  unique: true,
  partialFilterExpression: {
    type: 'adjustment', source: 'evidence_dispute', compensationKind: 'reinstatement',
    compensatesTransactionId: { $type: 'objectId' },
  },
  name: 'evidence_dispute_offset_reinstatement_once',
};

async function repairRejectedEvidenceOffsets(client, db, { apply = false } = {}) {
  const evidenceCollection = db.collection('recyclingevidences');
  const transactions = db.collection('transactions');
  const summary = {
    rejectedEvidenceScanned: 0,
    issuedEvidenceFound: 0,
    offsetTransactionsFound: 0,
    missingReinstatements: 0,
    reinstatementsCreated: 0,
  };

  if (apply) {
    await transactions.createIndex(reinstatementIndex.key, {
      unique: reinstatementIndex.unique,
      partialFilterExpression: reinstatementIndex.partialFilterExpression,
      name: reinstatementIndex.name,
    });
  }

  for await (const { _id: evidenceId } of evidenceCollection.find({ source: 'partner', status: 'rejected' }, { projection: { _id: 1 } })) {
    summary.rejectedEvidenceScanned++;
    const session = client.startSession();
    try {
      const result = await session.withTransaction(async () => {
        const evidence = await evidenceCollection.findOne({ _id: evidenceId, source: 'partner', status: 'rejected' }, { session });
        if (!evidence) return { issued: false, offsets: 0, missing: 0, created: 0 };

        const issued = await transactions.findOne({ evidenceId, source: 'partner_evidence', type: 'earn' }, { session });
        if (!issued) return { issued: false, offsets: 0, missing: 0, created: 0 };

        const reversal = await transactions.findOne({
          type: 'adjustment', source: 'evidence_dispute', evidenceId,
          compensationKind: 'reversal', compensatesTransactionId: issued._id,
        }, { session });
        if (!reversal) return { issued: true, offsets: 0, missing: 0, created: 0 };
        if (String(issued.userId) !== String(evidence.ownerId) || String(reversal.userId) !== String(issued.userId) || reversal.amount !== -issued.amount) {
          throw new Error('A rejected evidence reversal does not match its owner or issuance amount');
        }

        const offsets = await transactions.find({
          type: 'adjustment', source: 'evidence_dispute', evidenceId,
          compensationKind: 'offset', compensatesTransactionId: issued._id,
        }, { session }).toArray();
        const offsetTotal = offsets.reduce((total, offset) => {
          if (String(offset.userId) !== String(issued.userId) || !Number.isSafeInteger(offset.amount) || offset.amount >= 0) {
            throw new Error('A linked debt offset has an invalid owner or amount');
          }
          return total + Math.abs(offset.amount);
        }, 0);
        if (!Number.isSafeInteger(issued.amount) || issued.amount <= 0 || offsetTotal > issued.amount) {
          throw new Error('A rejected evidence offset total exceeds or conflicts with its issuance');
        }
        let missing = 0;
        let created = 0;

        for (const offset of offsets) {
          const prior = await transactions.findOne({
            type: 'adjustment', source: 'evidence_dispute', compensationKind: 'reinstatement', compensatesTransactionId: offset._id,
          }, { session });
          if (prior) {
            if (String(prior.userId) !== String(issued.userId) || String(prior.evidenceId) !== String(evidenceId) || prior.amount !== Math.abs(offset.amount)) {
              throw new Error('An existing debt-offset reinstatement does not match its original adjustment');
            }
            continue;
          }
          missing++;
          if (!apply) continue;

          const now = new Date();
          await transactions.insertOne({
            userId: issued.userId,
            type: 'adjustment',
            amount: Math.abs(offset.amount),
            description: 'Partner evidence debt offset reinstatement',
            source: 'evidence_dispute',
            evidenceId,
            compensatesTransactionId: offset._id,
            compensationKind: 'reinstatement',
            compensationReason: 'Backfill for rejected partner evidence with a prior debt offset',
            status: 'settled',
            timestamp: now,
            createdAt: now,
            updatedAt: now,
          }, { session });
          created++;
        }
        return { issued: true, offsets: offsets.length, missing, created };
      }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });

      if (!result) throw new Error('The evidence-offset repair transaction did not return a result');
      if (result.issued) summary.issuedEvidenceFound++;
      summary.offsetTransactionsFound += result.offsets;
      summary.missingReinstatements += result.missing;
      summary.reinstatementsCreated += result.created;
    } finally {
      await session.endSession();
    }
  }

  return summary;
}

async function main(args) {
  if (args.some(argument => argument !== '--apply') || args.filter(argument => argument === '--apply').length > 1) {
    throw new Error('Usage: node scripts/reinstate-evidence-offsets.js [--apply]');
  }
  const { MongoClient } = require('mongodb');
  const client = new MongoClient(requireNamedDatabase(process.env.MONGODB_URI));
  await client.connect();
  try {
    const summary = await repairRejectedEvidenceOffsets(client, client.db(), { apply: args.includes('--apply') });
    console.log(`${args.includes('--apply') ? 'Applied' : 'Dry run'}: ${JSON.stringify(summary)}`);
  } finally {
    await client.close();
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error instanceof DatabaseUriError || (error instanceof Error && (error.message.startsWith('Usage:') || error.message.startsWith('A rejected evidence reversal') || error.message.startsWith('A linked debt offset') || error.message.startsWith('A rejected evidence offset') || error.message.startsWith('An existing debt-offset reinstatement')))
      ? error.message : 'Evidence-offset repair failed; check database access and index state');
    process.exitCode = 1;
  });
}

module.exports = { repairRejectedEvidenceOffsets };

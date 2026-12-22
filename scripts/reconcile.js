'use strict';
const { Long, MongoClient, ObjectId } = require('mongodb');
const { DatabaseUriError, requireNamedDatabase } = require('./mongodb-uri');
const { assessEnergyOrder, legacyOwner, OPEN_ORDER_STATUSES } = require('../lib/retirement-math.ts');
const { isRewardCost } = require('../lib/reward-cost.ts');

function balanceKind(value) {
  if (value === undefined) return 'missing';
  // The driver leaves out-of-range BSON int64s unpromoted. Do not round them to doubles.
  if (value instanceof Long && value._bsontype === 'Long') return value.isNegative() ? 'negative' : 'unsafe';
  if (typeof value !== 'number') return 'nonnumeric';
  if (!Number.isFinite(value)) return 'nonfinite';
  if (value < 0) return 'negative';
  if (value > Number.MAX_SAFE_INTEGER) return 'unsafe';
  return Number.isInteger(value) ? 'whole' : 'fractional';
}

async function report(db, session) {
  const rows = (name, projection, filter = {}) => db.collection(name).find(filter, { session, projection });
  const journaled = new Set();
  for await (const row of rows('retirementdispositions', { _id: 0, resource: 1, recordId: 1 }, { resource: 'EnergyOrder' })) {
    if (row.resource === 'EnergyOrder' && row.recordId instanceof ObjectId) journaled.add(row.recordId.toHexString());
  }

  const energyOrders = {
    journaled: 0, otherUnjournaled: 0, unresolvedBuys: { whole: 0, zero: 0, fractional: 0, malformed: 0 },
    buysMissingBeneficiary: 0,
  };
  const buyers = new Map();
  const fields = { side: 1, status: 1, userId: 1, escrowCoinsLocked: 1, unitsKwh: 1, remainingKwh: 1, filledKwh: 1 };
  for await (const order of rows('energyorders', fields)) {
    // An immutable journal takes precedence even if today's refund checks would fail.
    if (order._id instanceof ObjectId && journaled.has(order._id.toHexString())) {
      energyOrders.journaled++;
    } else if (order.side !== 'buy' || !OPEN_ORDER_STATUSES.includes(order.status)) {
      energyOrders.otherUnjournaled++;
    } else {
      const kind = order._id instanceof ObjectId ? assessEnergyOrder(order).kind : 'malformed';
      energyOrders.unresolvedBuys[kind]++;
      // Count absent accounts per order, independently of the arithmetic result.
      const owner = legacyOwner.safeParse(order.userId);
      if (owner.success) buyers.set(owner.data, (buyers.get(owner.data) ?? 0) + 1);
    }
  }

  const balances = { whole: 0, fractional: 0, missing: 0, nonnumeric: 0, nonfinite: 0, negative: 0, unsafe: 0 };
  for await (const user of rows('users', { totalEcoCoins: 1 })) {
    balances[balanceKind(user.totalEcoCoins)]++;
    if (user._id instanceof ObjectId) buyers.delete(user._id.toHexString());
  }
  for (const count of buyers.values()) energyOrders.buysMissingBeneficiary += count;

  const offers = { total: 0, invalidActive: 0, invalidInactive: 0, invalidUnknownActivity: 0 };
  for await (const offer of rows('rewards', { _id: 0, isActive: 1, costInCoins: 1 })) {
    offers.total++;
    if (isRewardCost(offer.costInCoins)) continue;
    if (offer.isActive === true) offers.invalidActive++;
    else if (offer.isActive === false) offers.invalidInactive++;
    else offers.invalidUnknownActivity++;
  }
  return { energyOrders, balances, offers };
}

async function main() {
  if (process.argv.length !== 2) {
    console.error('Usage: node scripts/reconcile.js');
    process.exitCode = 1;
    return;
  }
  const uri = requireNamedDatabase(process.env.MONGODB_URI);
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 5000, readConcernLevel: 'snapshot', retryWrites: false,
    mongodbLogPath: { write() {} }, // Driver diagnostics can include raw documents and connection details.
  });
  let counts;
  try {
    counts = await client.withSession({ snapshot: true }, session => report(client.db(), session));
  } finally { await client.close(); }
  console.log(JSON.stringify(counts));
}

main().catch(error => {
  console.error(error instanceof DatabaseUriError ? error.message : 'Reconciliation failed; check replica set snapshot support and read access.');
  process.exitCode = 1;
});

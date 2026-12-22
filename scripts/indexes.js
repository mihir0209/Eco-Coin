'use strict';

const redemptionFilter = { type: 'redeem', idempotencyKey: { $type: 'string' } };
const migrationIndexes = {
  transactions: [
    {
      key: { userId: 1, idempotencyKey: 1 }, name: 'user_redemption_idempotency',
      unique: true, partialFilterExpression: redemptionFilter,
    },
    { key: { userId: 1, timestamp: -1, _id: -1 } },
  ],
  authattempts: [{ key: { expiresAt: 1 }, expireAfterSeconds: 0 }],
};

function isGlobalIdempotencyIndex({ key, unique }) {
  return unique === true && Object.keys(key).length === 1 && [1, -1].includes(key.idempotencyKey);
}

module.exports = { redemptionFilter, migrationIndexes, isGlobalIdempotencyIndex };

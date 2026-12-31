'use strict';

const redemptionFilter = { type: 'redeem', idempotencyKey: { $type: 'string' } };
const migrationIndexes = {
  transactions: [
    {
      key: { userId: 1, idempotencyKey: 1 }, name: 'user_redemption_idempotency',
      unique: true, partialFilterExpression: redemptionFilter,
    },
    { key: { userId: 1, timestamp: -1, _id: -1 } },
    { key: { compensatesTransactionId: 1 }, unique: true, partialFilterExpression: { type: 'refund', compensatesTransactionId: { $type: 'objectId' } }, name: 'compensation_once' },
    { key: { compensatesTransactionId: 1 }, unique: true, partialFilterExpression: { type: 'adjustment', source: 'evidence_dispute', compensationKind: 'reversal', compensatesTransactionId: { $type: 'objectId' } }, name: 'evidence_dispute_reversal_once' },
    { key: { compensatesTransactionId: 1 }, unique: true, partialFilterExpression: { type: 'adjustment', source: 'evidence_dispute', compensationKind: 'reinstatement', compensatesTransactionId: { $type: 'objectId' } }, name: 'evidence_dispute_offset_reinstatement_once' },
  ],
  authattempts: [{ key: { expiresAt: 1 }, expireAfterSeconds: 0 }],
  recyclingevidences: [
    { key: { source: 1, externalReference: 1 }, unique: true, partialFilterExpression: { source: 'partner', externalReference: { $type: 'string' } }, name: 'recycling_evidence_external_unique' },
    { key: { ownerId: 1, deviceId: 1, idempotencyKey: 1 }, unique: true, partialFilterExpression: { source: 'owner', idempotencyKey: { $type: 'string' } }, name: 'owner_report_idempotency_unique' },
  ],
  fulfillments: [
    { key: { transactionId: 1 }, unique: true, name: 'fulfillment_transaction_unique' },
    { key: { callbackNonce: 1 }, unique: true, partialFilterExpression: { callbackNonce: { $type: 'string' } }, name: 'fulfillment_callback_nonce_unique' },
    { key: { rewardId: 1 } }, { key: { ownerId: 1 } }, { key: { fulfillerPartnerId: 1 } }, { key: { status: 1 } },
  ],
  partners: [{ key: { status: 1 }, unique: true, partialFilterExpression: { status: 'approved' }, name: 'one_approved_pilot_partner' }],
  offerfundings: [{ key: { rewardId: 1 }, unique: true, name: 'offer_funding_per_reward' }, { key: { partnerId: 1, reference: 1 }, unique: true, name: 'offer_funding_per_reference' }],
  mfachallenges: [
    { key: { challenge: 1 }, unique: true, name: 'mfa_challenge_unique' },
    { key: { expiresAt: 1 }, expireAfterSeconds: 0 },
  ],
  mfaenrollmentgrants: [
    { key: { tokenHash: 1 }, unique: true, name: 'mfa_enrollment_grant_unique' },
    { key: { expiresAt: 1 }, expireAfterSeconds: 0 },
    { key: { userId: 1, consumedAt: 1, expiresAt: 1 } },
  ],
  mfaenrollmentrequests: [{ key: { targetUserId: 1, status: 1 } }, { key: { expiresAt: 1 }, expireAfterSeconds: 0 }],
  emergencyaccessrequests: [{ key: { expiresAt: 1 }, expireAfterSeconds: 0 }, { key: { targetUserId: 1, status: 1 } }],
  privacyrequests: [{ key: { userId: 1, type: 1, status: 1 } }],
  evidencedecisions: [{ key: { evidenceId: 1, occurredAt: 1 } }],
  operationalaudits: [{ key: { requestId: 1 }, unique: true, name: 'operational_audit_request_unique' }, { key: { actorUserId: 1 } }],
};

function isGlobalIdempotencyIndex({ key, unique }) {
  return unique === true && Object.keys(key).length === 1 && [1, -1].includes(key.idempotencyKey);
}

module.exports = { redemptionFilter, migrationIndexes, isGlobalIdempotencyIndex };

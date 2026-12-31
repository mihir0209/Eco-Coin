import mongoose from 'mongoose';
import { ApiError, objectId } from '@/lib/http';
import Device from '@/models/Device';
import Notification from '@/models/Notification';
import Partner from '@/models/Partner';
import RecyclingEvidence from '@/models/RecyclingEvidence';
import Transaction from '@/models/Transaction';
import User from '@/models/User';
import EvidenceDecision from '@/models/EvidenceDecision';
import { recordOperationalAudit } from '@/lib/operational-audit';
import { publicValueIssuanceEnabled, ownerAccountQuery, accessMode, pilotRecyclerId, publicPointOwnerQuery } from '@/lib/access-policy';

export const EVIDENCE_POLICY_VERSION = 'partner-evidence-v1';
const MAX_EVIDENCE_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const evidenceMetadata = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ApiError(400, 'Evidence metadata must be an object');
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > 3) throw new ApiError(400, 'Evidence metadata is too large');
  const result: Record<string, unknown> = {};
  const allowedKeys = new Set(['materialType', 'weightGrams', 'handoffMethod']);
  for (const [key, item] of entries) {
    if (!allowedKeys.has(key)) throw new ApiError(400, 'Evidence metadata contains an unsupported field');
    if (key === 'materialType' && (typeof item !== 'string' || !['electronics', 'battery', 'mixed', 'other'].includes(item))) throw new ApiError(400, 'Evidence material type is invalid');
    if (key === 'handoffMethod' && (typeof item !== 'string' || !['dropoff', 'pickup', 'mail', 'other'].includes(item))) throw new ApiError(400, 'Evidence handoff method is invalid');
    if (key === 'weightGrams' && (typeof item !== 'number' || !Number.isSafeInteger(item) || item <= 0 || item > 100_000_000)) throw new ApiError(400, 'Evidence weight is invalid');
    result[key] = item;
  }
  return result;
};

export async function createOwnerReport(input: { deviceId: string; ownerId: string; idempotencyKey: string }) {
  const deviceId = objectId(input.deviceId);
  const ownerId = objectId(input.ownerId);
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(input.idempotencyKey)) throw new ApiError(400, 'A valid idempotency key is required');
  return mongoose.connection.transaction(async session => {
    const existing = await RecyclingEvidence.findOne({ ownerId, deviceId, source: 'owner', idempotencyKey: input.idempotencyKey }).session(session);
    if (existing) {
      const device = await Device.findById(deviceId).session(session);
      if (!device) throw new ApiError(404, 'Device not found');
      return { evidence: existing, device, idempotent: true };
    }
    const device = await Device.findOneAndUpdate({ _id: deviceId, userId: ownerId, isRecycled: false }, { $set: { isRecycled: true, recycledAt: new Date() } }, { returnDocument: 'after', session });
    if (!device) {
      const owned = await Device.exists({ _id: deviceId, userId: ownerId }).session(session);
      throw new ApiError(owned ? 409 : 404, owned ? 'Device has already been reported as recycled' : 'Device not found');
    }
    const [evidence] = await RecyclingEvidence.create([{
      deviceId, ownerId, source: 'owner', status: 'owner_reported', idempotencyKey: input.idempotencyKey, policyVersion: EVIDENCE_POLICY_VERSION,
      evidenceMetadata: { idempotencyKey: input.idempotencyKey },
    }], { session });
    await Device.updateOne({ _id: deviceId, userId: ownerId, recyclingEvidenceId: null }, { $set: { recyclingEvidenceId: evidence._id } }, { session });
    const ownerQuery = accessMode() === 'public_pilot'
      ? { ...ownerAccountQuery(), accessState: 'verified', emailVerifiedAt: { $type: 'date' } }
      : ownerAccountQuery();
    const owner = await User.updateOne({ _id: ownerId, ...ownerQuery }, { $inc: { devicesRecycled: 1, co2Saved: 0.5 } }, { session });
    if (owner.modifiedCount !== 1) throw new ApiError(403, 'Account is not eligible to report recycling');
    await Notification.updateMany({ deviceId, userId: ownerId, isRead: false }, { $set: { isRead: true } }, { session });
    return { evidence, device, idempotent: false };
  });
}

export async function submitPartnerEvidence(input: {
  partnerId: string; deviceId: string; externalReference: string; metadata: unknown;
}) {
  const partnerId = objectId(input.partnerId);
  const deviceId = objectId(input.deviceId);
  const externalReference = input.externalReference.trim();
  if (!/^[A-Za-z0-9._:-]{8,160}$/.test(externalReference)) throw new ApiError(400, 'Invalid external reference');
  if (accessMode() === 'public_pilot' && (!publicValueIssuanceEnabled() || pilotRecyclerId() !== String(partnerId))) {
    throw new ApiError(403, 'Only the approved pilot recycler can submit public evidence');
  }
  const partner = await Partner.findOne({ _id: partnerId, status: 'approved' });
  if (!partner) throw new ApiError(403, 'Approved partner required');
  const device = await Device.findById(deviceId);
  if (!device) throw new ApiError(404, 'Device not found');
  try {
    const evidence = await RecyclingEvidence.create({
      deviceId, ownerId: device.userId, source: 'partner', status: 'under_review', partnerId,
      externalReference, evidenceMetadata: evidenceMetadata(input.metadata), policyVersion: EVIDENCE_POLICY_VERSION,
    });
    return { evidence, idempotent: false };
  } catch (error) {
    if (!(error instanceof mongoose.mongo.MongoServerError) || error.code !== 11000) throw error;
    const existing = await RecyclingEvidence.findOne({ source: 'partner', externalReference });
    if (existing && String(existing.partnerId) === partnerId && String(existing.deviceId) === deviceId) return { evidence: existing, idempotent: true };
    throw new ApiError(409, 'External reference has already been used');
  }
}

export async function reviewPartnerEvidence(input: { evidenceId: string; reviewerId: string; status: 'partner_confirmed' | 'rejected' | 'disputed'; reason: string }) {
  if (!['partner_confirmed', 'rejected', 'disputed'].includes(input.status)) throw new ApiError(400, 'Invalid evidence decision');
  const reviewerId = objectId(input.reviewerId);
  return mongoose.connection.transaction(async session => {
    const evidence = await RecyclingEvidence.findOneAndUpdate({ _id: objectId(input.evidenceId), source: 'partner', status: 'under_review' }, {
      $set: { status: input.status, reviewedAt: new Date(), reviewedBy: reviewerId, reviewReason: input.reason.trim().slice(0, 1000) },
    }, { returnDocument: 'after', session });
    if (!evidence) throw new ApiError(409, 'Evidence is no longer awaiting review');
    await EvidenceDecision.create([{ evidenceId: evidence._id, fromStatus: 'under_review', toStatus: input.status, reviewerId, reason: input.reason.trim().slice(0, 1000) }], { session });
    return evidence;
  });
}

export async function resolveEvidenceDispute(input: { evidenceId: string; reviewerId: string; status: 'partner_confirmed' | 'rejected'; reason: string }) {
  const reviewerId = objectId(input.reviewerId);
  return mongoose.connection.transaction(async session => {
    const evidence = await RecyclingEvidence.findOneAndUpdate({ _id: objectId(input.evidenceId), source: 'partner', status: 'disputed' }, {
      $set: { status: input.status, reviewedAt: new Date(), reviewedBy: reviewerId, reviewReason: input.reason.trim().slice(0, 1000) },
    }, { returnDocument: 'after', session });
    if (!evidence) throw new ApiError(409, 'Evidence dispute is no longer open');
    await EvidenceDecision.create([{ evidenceId: evidence._id, fromStatus: 'disputed', toStatus: input.status, reviewerId, reason: input.reason.trim().slice(0, 1000) }], { session });
    if (input.status === 'rejected') {
      const issued = await Transaction.findOne({ evidenceId: evidence._id, source: 'partner_evidence', type: 'earn' }).session(session);
      let debt = 0;
      if (issued) {
        const offsets = await Transaction.find({ type: 'adjustment', source: 'evidence_dispute', compensatesTransactionId: issued._id, compensationKind: 'offset' }).session(session);
        const owner = await User.findById(evidence.ownerId).session(session);
        if (!owner) throw new ApiError(404, 'Evidence owner not found');
        const reversal = await Transaction.findOne({ type: 'adjustment', source: 'evidence_dispute', evidenceId: evidence._id, compensatesTransactionId: issued._id, compensationKind: 'reversal' }).session(session);
        if (!reversal) {
          const offsetTotal = offsets.reduce((sum, adjustment) => {
            if (!Number.isSafeInteger(adjustment.amount) || adjustment.amount >= 0) throw new ApiError(409, 'A debt offset is invalid');
            return sum + Math.abs(adjustment.amount);
          }, 0);
          if (!Number.isSafeInteger(issued.amount) || issued.amount <= 0 || offsetTotal > issued.amount) throw new ApiError(409, 'Debt offsets exceed the disputed issuance');
          const spendableReversal = Math.min(owner.publicEcoCoins ?? 0, issued.amount - offsetTotal);
          debt = issued.amount - spendableReversal;
          await User.updateOne({ _id: owner._id }, {
            $inc: { publicEcoCoins: -spendableReversal, ...(debt > 0 ? { publicPointsDebt: debt } : {}) },
            $set: { publicValueFrozen: true },
          }, { session });
          await Transaction.create([{
            userId: owner._id, type: 'adjustment', amount: -issued.amount,
            description: 'Partner evidence dispute reversal', source: 'evidence_dispute', evidenceId: evidence._id,
            compensatesTransactionId: issued._id, compensationKind: 'reversal', compensationReason: input.reason.trim().slice(0, 980), status: 'settled',
          }], { session });
        }
        for (const offset of offsets) {
          const reinstatement = await Transaction.findOne({
            type: 'adjustment', source: 'evidence_dispute', compensationKind: 'reinstatement', compensatesTransactionId: offset._id,
          }).session(session);
          if (reinstatement && (String(reinstatement.userId) !== String(owner._id) || String(reinstatement.evidenceId) !== String(evidence._id) || reinstatement.amount !== Math.abs(offset.amount))) {
            throw new ApiError(409, 'A debt-offset reinstatement does not match its original adjustment');
          }
          if (!reinstatement) {
            await Transaction.create([{
              userId: owner._id, type: 'adjustment', amount: Math.abs(offset.amount),
              description: 'Partner evidence debt offset reinstatement', source: 'evidence_dispute', evidenceId: evidence._id,
              compensatesTransactionId: offset._id, compensationKind: 'reinstatement', compensationReason: input.reason.trim().slice(0, 980), status: 'settled',
            }], { session });
          }
        }
        const unlinked = await Device.updateOne({ _id: evidence.deviceId, userId: evidence.ownerId, publicValueEvidenceId: evidence._id }, { $set: { publicValueEvidenceId: null } }, { session });
        if (unlinked.modifiedCount !== 1) throw new ApiError(409, 'Public evidence link changed during dispute resolution');
        if (evidence.partnerId) {
          const restoredBudget = await Partner.updateOne({ _id: evidence.partnerId, pointsIssued: { $gte: issued.amount } }, { $inc: { pointsIssued: -issued.amount } }, { session });
          if (restoredBudget.modifiedCount !== 1) throw new ApiError(409, 'Partner point budget changed during dispute resolution');
        }
      }
      const otherDispute = await RecyclingEvidence.exists({ ownerId: evidence.ownerId, status: 'disputed', _id: { $ne: evidence._id } }).session(session);
      if (debt === 0 && !otherDispute) await User.updateOne({ _id: evidence.ownerId, publicPointsDebt: { $in: [0, null] } }, { $set: { publicValueFrozen: false } }, { session });
    }
    if (input.status === 'partner_confirmed') {
      const otherDispute = await RecyclingEvidence.exists({ ownerId: evidence.ownerId, status: 'disputed', _id: { $ne: evidence._id } }).session(session);
      if (!otherDispute) {
        await User.updateOne({ _id: evidence.ownerId, publicPointsDebt: { $in: [0, null] } }, { $set: { publicValueFrozen: false } }, { session });
      }
    }
    return evidence;
  });
}

export async function openEvidenceDispute(input: { evidenceId: string; actorType: 'owner' | 'partner'; actorId: string; reason: string }) {
  const evidenceId = objectId(input.evidenceId);
  const actorId = objectId(input.actorId);
  const reason = input.reason.trim();
  if (reason.length < 8 || reason.length > 1000) throw new ApiError(400, 'Dispute reason must be 8 to 1000 characters');
  return mongoose.connection.transaction(async session => {
    const ownership = input.actorType === 'owner' ? { ownerId: actorId } : { partnerId: actorId };
    const evidence = await RecyclingEvidence.findOne({ _id: evidenceId, ...ownership, source: 'partner', status: { $in: ['under_review', 'partner_confirmed'] } }).session(session);
    if (!evidence) throw new ApiError(404, 'Disputable partner evidence was not found');
    const fromStatus = evidence.status as 'under_review' | 'partner_confirmed';
    const updated = await RecyclingEvidence.updateOne({ _id: evidenceId, ...ownership, source: 'partner', status: fromStatus }, {
      $set: { disputedFromStatus: fromStatus, status: 'disputed', disputeReason: reason, disputedAt: new Date(), disputedByType: input.actorType, disputedById: String(actorId) },
    }, { session });
    if (updated.modifiedCount !== 1) throw new ApiError(409, 'Evidence changed during dispute opening');
    await EvidenceDecision.create([{ evidenceId, fromStatus, toStatus: 'disputed', actorType: input.actorType, actorId: String(actorId), reason }], { session });
    if (fromStatus === 'partner_confirmed') await User.updateOne({ _id: evidence.ownerId }, { $set: { publicValueFrozen: true } }, { session });
    return evidence;
  });
}

export async function issuePartnerPoints(input: { evidenceId: string; reviewerId: string; amount: number }) {
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0 || input.amount > 9999) throw new ApiError(400, 'Invalid issuance amount');
  const evidenceId = objectId(input.evidenceId);
  const reviewerId = objectId(input.reviewerId);
  return mongoose.connection.transaction(async (session) => {
    const prior = await Transaction.findOne({ evidenceId, source: 'partner_evidence', type: 'earn' }).session(session);
    if (prior) {
      if (prior.amount !== input.amount) throw new ApiError(409, 'Points were already issued with a different amount');
      const currentEvidence = await RecyclingEvidence.findOne({ _id: evidenceId, source: 'partner' }).select('status').session(session);
      if (!currentEvidence || currentEvidence.status !== 'partner_confirmed') throw new ApiError(409, 'Partner evidence issuance is disputed or rejected');
      const reversal = await Transaction.exists({ type: 'adjustment', source: 'evidence_dispute', compensationKind: 'reversal', compensatesTransactionId: prior._id }).session(session);
      if (reversal) throw new ApiError(409, 'Partner evidence issuance was reversed after review');
      return prior;
    }
    if (!publicValueIssuanceEnabled()) throw new ApiError(403, 'Public value issuance is not enabled');
    if (accessMode() === 'public_pilot' && await RecyclingEvidence.findOne({ _id: evidenceId }).select('partnerId').session(session).then(record => !record || pilotRecyclerId() !== String(record.partnerId))) {
      throw new ApiError(403, 'Evidence was not submitted by the approved pilot recycler');
    }
    const evidence = await RecyclingEvidence.findOneAndUpdate({
      _id: evidenceId, source: 'partner', status: 'partner_confirmed', settlementPolicyVersion: null,
      policyVersion: EVIDENCE_POLICY_VERSION, submittedAt: { $gte: new Date(Date.now() - MAX_EVIDENCE_AGE_MS) },
    }, { $set: { settlementPolicyVersion: EVIDENCE_POLICY_VERSION, pointBudget: input.amount } }, { returnDocument: 'after', session });
    if (!evidence) {
      throw new ApiError(409, 'Only current, confirmed partner evidence can issue points');
    }
    const partner = evidence.partnerId && await Partner.findOneAndUpdate({ _id: evidence.partnerId, status: 'approved', $expr: { $gte: [{ $subtract: ['$pointBudget', '$pointsIssued'] }, input.amount] } }, { $inc: { pointsIssued: input.amount } }, { returnDocument: 'after', session });
    if (!partner) throw new ApiError(409, 'Partner point budget is unavailable');
    const ownerReport = await RecyclingEvidence.exists({ deviceId: evidence.deviceId, ownerId: evidence.ownerId, source: 'owner', status: 'owner_reported' }).session(session);
    if (!ownerReport) throw new ApiError(409, 'Owner self-report is required before public issuance');
    const linkedDevice = await Device.updateOne({ _id: evidence.deviceId, userId: evidence.ownerId, publicValueEvidenceId: null }, { $set: { publicValueEvidenceId: evidence._id } }, { session });
    if (linkedDevice.modifiedCount !== 1) throw new ApiError(409, 'Device already has public point issuance');
    const priorBalance = await User.findOne({ _id: evidence.ownerId, ...publicPointOwnerQuery() }).session(session);
    if (!priorBalance) throw new ApiError(403, 'Owner is not eligible for issuance');
    const offset = Math.min(priorBalance.publicPointsDebt ?? 0, input.amount);
    const nextDebt = (priorBalance.publicPointsDebt ?? 0) - offset;
    const remainingDispute = await RecyclingEvidence.exists({ ownerId: evidence.ownerId, status: 'disputed', _id: { $ne: evidence._id } }).session(session);
    const debt = priorBalance.publicPointsDebt ?? 0;
    const debtFilter = debt === 0 ? { $or: [{ publicPointsDebt: 0 }, { publicPointsDebt: { $exists: false } }] } : { publicPointsDebt: debt };
    const user = await User.findOneAndUpdate({
      _id: evidence.ownerId, ...publicPointOwnerQuery(), ...debtFilter,
      $expr: { $lte: [{ $ifNull: ['$publicEcoCoins', 0] }, Number.MAX_SAFE_INTEGER - (input.amount - offset)] },
    }, {
        $inc: { publicEcoCoins: input.amount - offset, ...(offset > 0 ? { publicPointsDebt: -offset } : {}) },
      $set: { publicValueFrozen: nextDebt > 0 || !!remainingDispute },
    }, { returnDocument: 'after', session });
    if (!user) throw new ApiError(403, 'Owner is not eligible for issuance');
    const transaction = await Transaction.create([{
      userId: evidence.ownerId, type: 'earn', amount: input.amount,
      description: 'Partner-confirmed recycling issuance', source: 'partner_evidence', evidenceId,
      settlementPolicyVersion: EVIDENCE_POLICY_VERSION,
    }], { session });
    if (offset > 0) {
      await Transaction.create([{
        userId: evidence.ownerId, type: 'adjustment', amount: -offset,
        description: 'Offset of disputed public points', evidenceId, source: 'evidence_dispute', status: 'settled',
        compensatesTransactionId: transaction[0]._id,
        compensationKind: 'offset', compensationReason: 'Partner-confirmed points applied to outstanding disputed-point debt',
      }], { session });
    }
    await recordOperationalAudit({ actorUserId: reviewerId, action: 'partner_points_issued', targetType: 'RecyclingEvidence', targetId: String(evidence._id), metadata: { transactionId: String(transaction[0]._id), amount: input.amount, policyVersion: EVIDENCE_POLICY_VERSION } }, session);
    return transaction[0];
  });
}

import mongoose from 'mongoose';
import { ApiError, objectId } from '@/lib/http';
import Reward from '@/models/Reward';
import OfferFunding from '@/models/OfferFunding';
import Partner from '@/models/Partner';
import { accessMode, pilotFulfillerId } from '@/lib/access-policy';
import { fundedFulfillmentEnabled } from '@/lib/access-policy';
import { recordOperationalAudit } from '@/lib/operational-audit';

function boundedText(value: string, label: string, max: number) {
  const clean = value.trim();
  if (!clean || clean.length > max) throw new ApiError(400, `${label} is invalid`);
  return clean;
}

export async function reserveOfferFunding(input: {
  rewardId: string; partnerId: string; kind: 'cash' | 'inventory'; reservedAmount: number;
  reservedValue: number; reference: string; funderName: string; expiresAt: Date; actorId: string;
}) {
  if (accessMode() === 'public_pilot' && !fundedFulfillmentEnabled()) throw new ApiError(403, 'Public offer funding is not enabled');
  if (!Number.isSafeInteger(input.reservedAmount) || input.reservedAmount <= 0) throw new ApiError(400, 'Reserved offer capacity must be a positive whole number');
  if (!Number.isSafeInteger(input.reservedValue) || input.reservedValue < 0
      || (input.kind === 'cash' && input.reservedValue < 1)
      || (input.kind === 'inventory' && input.reservedValue !== 0)) {
    throw new ApiError(400, 'Cash funding requires reserved value; inventory funding reserves units only');
  }
  if (input.kind === 'cash') throw new ApiError(400, 'Cash reservations are unavailable until the public points-to-currency conversion is approved');
  if (!(input.expiresAt instanceof Date) || !Number.isFinite(input.expiresAt.getTime()) || input.expiresAt.getTime() <= Date.now()) throw new ApiError(400, 'Funding expiry must be in the future');
  const rewardId = objectId(input.rewardId);
  const partnerId = objectId(input.partnerId);
  const actorId = objectId(input.actorId);
  if (accessMode() === 'public_pilot' && pilotFulfillerId() !== String(partnerId)) throw new ApiError(403, 'Only the approved pilot fulfiller can reserve public offer capacity');
  const reference = boundedText(input.reference, 'Funding reference', 160);
  const funderName = boundedText(input.funderName, 'Funder name', 200);
  return mongoose.connection.transaction(async session => {
    const partner = await Partner.findOneAndUpdate({
      _id: partnerId, status: 'approved',
      $expr: { $lte: [{ $add: [{ $ifNull: ['$reservedOfferUnits', 0] }, { $ifNull: ['$outstandingFulfillmentUnits', 0] }, { $ifNull: ['$fulfilledOfferUnits', 0] }, input.reservedAmount] }, { $ifNull: ['$fulfillmentCapacity', 0] }] },
    }, { $inc: { reservedOfferUnits: input.reservedAmount } }, { returnDocument: 'after', session });
    if (!partner) throw new ApiError(409, 'Approved pilot fulfiller capacity is unavailable');
    const reward = await Reward.findOne({ _id: rewardId, lifecycleState: 'draft', fundingId: null }).session(session);
    if (!reward) throw new ApiError(409, 'Offer is not available for a funding reservation');
    if (accessMode() === 'public_pilot' && input.reservedAmount > 1) throw new ApiError(409, 'The initial public pilot is limited to one redemption per offer');
    const [funding] = await OfferFunding.create([{
      rewardId, partnerId, kind: input.kind, reservedValue: input.reservedValue, reservedAmount: input.reservedAmount, reference, funderName,
      expiresAt: input.expiresAt, createdBy: actorId,
    }], { session });
    const updated = await Reward.updateOne({ _id: rewardId, lifecycleState: 'draft', fundingId: null }, {
      $set: { lifecycleState: 'funded', fundingId: funding._id, fulfillerPartnerId: partnerId, fulfillerName: partner.name, isActive: false },
    }, { session });
    if (updated.modifiedCount !== 1) throw new ApiError(409, 'Offer changed during funding reservation');
    await recordOperationalAudit({ actorUserId: actorId, action: 'offer_funding_reserved', targetType: 'Reward', targetId: String(rewardId), metadata: { fundingId: String(funding._id), partnerId: String(partnerId), reservedAmount: input.reservedAmount, kind: input.kind, reference } }, session);
    return funding;
  });
}

export async function activateFundedOffer(input: {
  rewardId: string; actorId: string; eligibilityTerms: string; supportRoute: string; refundPolicyVersion: string; expiresAt: Date;
}) {
  if (accessMode() === 'public_pilot' && !fundedFulfillmentEnabled()) throw new ApiError(403, 'Public offers cannot be activated before launch approval');
  const rewardId = objectId(input.rewardId);
  const actorId = objectId(input.actorId);
  if (!(input.expiresAt instanceof Date) || !Number.isFinite(input.expiresAt.getTime()) || input.expiresAt.getTime() <= Date.now()) throw new ApiError(400, 'Offer expiry must be in the future');
  const eligibilityTerms = boundedText(input.eligibilityTerms, 'Eligibility terms', 2000);
  const supportRoute = boundedText(input.supportRoute, 'Support route', 500);
  const refundPolicyVersion = boundedText(input.refundPolicyVersion, 'Refund policy version', 80);
  return mongoose.connection.transaction(async session => {
    const reward = await Reward.findOne({ _id: rewardId, lifecycleState: 'funded' }).session(session);
    if (!reward || !reward.fundingId) throw new ApiError(409, 'A funded offer reservation is required');
    const funding = await OfferFunding.findOne({ _id: reward.fundingId, status: 'reserved', expiresAt: { $gt: new Date() } }).session(session);
    if (!funding || input.expiresAt > funding.expiresAt) throw new ApiError(409, 'Offer expiry must not exceed its active funding reservation');
    if (accessMode() === 'public_pilot' && (pilotFulfillerId() !== String(funding.partnerId) || String(reward.fulfillerPartnerId) !== String(funding.partnerId))) {
      throw new ApiError(409, 'Offer is not funded by the approved pilot fulfiller');
    }
    const updated = await Reward.findOneAndUpdate({ _id: rewardId, lifecycleState: 'funded', fundingId: funding._id }, {
      $set: { lifecycleState: 'active', isActive: true, eligibilityTerms, supportRoute, refundPolicyVersion, expiresAt: input.expiresAt },
    }, { returnDocument: 'after', session });
    if (!updated) throw new ApiError(409, 'Offer changed during activation');
    await recordOperationalAudit({ actorUserId: String(actorId), action: 'offer_activated', targetType: 'Reward', targetId: String(rewardId), metadata: { fundingId: String(funding._id) } }, session);
    return updated;
  });
}

export async function cancelFundedOffer(input: { rewardId: string; actorId: string; reason: string }) {
  const rewardId = objectId(input.rewardId);
  const actorId = objectId(input.actorId);
  const reason = boundedText(input.reason, 'Cancellation reason', 1000);
  return mongoose.connection.transaction(async session => {
    const reward = await Reward.findOneAndUpdate({ _id: rewardId, lifecycleState: { $in: ['draft', 'funded', 'active'] } }, {
      $set: { lifecycleState: 'cancelled', isActive: false },
    }, { returnDocument: 'after', session });
    if (!reward) throw new ApiError(409, 'Offer cannot be cancelled after settlement begins');
    if (reward.fundingId) {
      const funding = await OfferFunding.findOneAndUpdate({ _id: reward.fundingId, status: 'reserved' }, { $set: { status: 'cancelled', cancelledAt: new Date() } }, { returnDocument: 'after', session });
      if (funding) {
        const unredeemed = funding.reservedAmount - funding.consumedAmount;
        const released = await Partner.updateOne({ _id: funding.partnerId, reservedOfferUnits: { $gte: unredeemed } }, { $inc: { reservedOfferUnits: -unredeemed } }, { session });
        if (released.modifiedCount !== 1) throw new ApiError(409, 'Partner capacity changed during offer cancellation');
      }
    }
    await recordOperationalAudit({ actorUserId: String(actorId), action: 'offer_cancelled', targetType: 'Reward', targetId: String(rewardId), metadata: { reason } }, session);
    return reward;
  });
}

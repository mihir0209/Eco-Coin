import { NextResponse } from 'next/server';
import { requirePartner } from '@/lib/partner-auth';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import Fulfillment from '@/models/Fulfillment';
import OfferFunding from '@/models/OfferFunding';
import { fundedFulfillmentOperationsEnabled } from '@/lib/access-policy';
import { ApiError, apiRoute, objectId, parseBody, text } from '@/lib/http';
import { recordOperationalAudit } from '@/lib/operational-audit';
import Transaction from '@/models/Transaction';
import Reward from '@/models/Reward';
import Partner from '@/models/Partner';
import { apiError } from '@/lib/http';

export const POST = apiRoute('/api/partner/fulfillment', async request => {
  if (!fundedFulfillmentOperationsEnabled()) throw new ApiError(403, 'Funded fulfillment callbacks are not enabled');
  const partner = await requirePartner(request, { allowSuspended: true });
  const body = await parseBody(request);
  const transactionId = objectId(body.transactionId);
  const status = String(body.status);
  if (!['fulfilled', 'failed'].includes(status)) throw new ApiError(400, 'Invalid fulfillment status');
  const callbackNonce = text(body.callbackNonce, 'Callback nonce', 160);
  const deliveryReference = status === 'fulfilled' ? text(body.deliveryReference, 'Delivery reference', 200) : null;
  const failureReason = status === 'failed' ? text(body.failureReason, 'Failure reason', 1000) : null;
  const payloadHash = crypto.createHash('sha256').update(JSON.stringify([String(partner._id), transactionId, status, deliveryReference, failureReason])).digest('hex');
  try {
    const updated = await mongoose.connection.transaction(async session => {
    const existingNonce = await Fulfillment.findOne({ callbackNonce }).select('+callbackPayloadHash').session(session);
    if (existingNonce) {
      if (String(existingNonce.transactionId) !== transactionId || String(existingNonce.fulfillerPartnerId) !== String(partner._id) || existingNonce.callbackPayloadHash !== payloadHash) throw new ApiError(409, 'Callback nonce has already been used');
      return { record: existingNonce, idempotent: true };
    }
    const record = await Fulfillment.findOne({ transactionId, fulfillerPartnerId: partner._id }).session(session);
    if (!record) throw new ApiError(404, 'Fulfillment record not found');
    if (record.status !== 'redeemed') throw new ApiError(409, 'Fulfillment is already terminal');
    const next = await Fulfillment.findOneAndUpdate({ _id: record._id, status: 'redeemed' }, {
      $set: { status, callbackNonce, callbackPayloadHash: payloadHash, deliveryReference, failureReason, fulfilledAt: status === 'fulfilled' ? new Date() : null },
      $push: { history: { status, at: new Date(), reference: deliveryReference, note: failureReason } },
    }, { returnDocument: 'after', session });
    if (!next) throw new ApiError(409, 'Fulfillment changed during callback');
    const transaction = await Transaction.findById(transactionId).session(session);
    if (!transaction?.rewardId) throw new ApiError(409, 'Fulfillment reward is unavailable');
    const reward = await Reward.findById(transaction.rewardId).session(session);
    if (!reward?.fundingId) throw new ApiError(409, 'Fulfillment funding is unavailable');
    if (status === 'fulfilled') {
      const funding = await OfferFunding.findOneAndUpdate({ _id: reward.fundingId, outstandingAmount: { $gt: 0 } }, { $inc: { outstandingAmount: -1 } }, { returnDocument: 'after', session });
      if (!funding) throw new ApiError(409, 'Outstanding fulfillment capacity is unavailable');
      const capacity = await Partner.updateOne({ _id: partner._id, outstandingFulfillmentUnits: { $gt: 0 } }, { $inc: { outstandingFulfillmentUnits: -1, fulfilledOfferUnits: 1 } }, { session });
      if (capacity.modifiedCount !== 1) throw new ApiError(409, 'Partner fulfillment capacity is unavailable');
    }
    await recordOperationalAudit({ actorUserId: null, action: `partner_fulfillment_${status}`, targetType: 'Fulfillment', targetId: String(record._id), metadata: { partnerId: String(partner._id), transactionId, callbackNonce, payloadHash } }, session);
    return { record: next, idempotent: false };
    });
    const record = updated.record;
    return NextResponse.json({ success: true, data: { transactionId, status: record.status, deliveryReference: record.deliveryReference }, idempotent: updated.idempotent });
  } catch (error) {
    if (error instanceof mongoose.mongo.MongoServerError && error.code === 11000 && error.keyPattern?.callbackNonce) {
      const replay = await Fulfillment.findOne({ callbackNonce }).select('+callbackPayloadHash');
      if (replay && String(replay.transactionId) === transactionId && String(replay.fulfillerPartnerId) === String(partner._id) && replay.callbackPayloadHash === payloadHash) {
        return NextResponse.json({ success: true, data: { transactionId, status: replay.status, deliveryReference: replay.deliveryReference }, idempotent: true });
      }
      return apiError(new ApiError(409, 'Callback nonce has already been used'));
    }
    return apiError(error);
  }
});

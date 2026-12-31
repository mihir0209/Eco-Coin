import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { requireRole } from '@/lib/auth';
import Fulfillment from '@/models/Fulfillment';
import Transaction from '@/models/Transaction';
import { recordOperationalAudit } from '@/lib/operational-audit';
import User from '@/models/User';
import { ApiError, apiRoute, assertSameOrigin, objectId, onlyFields, parseBody, text } from '@/lib/http';
import { fundedFulfillmentOperationsEnabled } from '@/lib/access-policy';
import OfferFunding from '@/models/OfferFunding';
import Reward from '@/models/Reward';

export const POST = apiRoute('/api/admin/fulfillment/refund', async request => {
  assertSameOrigin(request);
  const operator = await requireRole(request, 'catalog_operator');
  if (!fundedFulfillmentOperationsEnabled()) throw new ApiError(403, 'Funded fulfillment is not enabled');
  const body = await parseBody(request);
  onlyFields(body, ['fulfillmentId', 'reason']);
  const fulfillmentId = objectId(body.fulfillmentId);
  const reason = text(body.reason, 'Refund reason', 1000);
  const current = await Fulfillment.findById(fulfillmentId);
  const cutoff = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
  if (current?.status === 'redeemed') {
    if (current.createdAt > cutoff) throw new ApiError(409, 'Fulfillment has not reached the 14-day timeout review window');
    const timeout = await Fulfillment.findOneAndUpdate({ _id: fulfillmentId, status: 'redeemed', createdAt: { $lte: cutoff } }, {
      $set: { status: 'refund_pending' }, $push: { history: { status: 'refund_pending', at: new Date(), note: 'Automatic delivery timeout reached; operator refund review required' } },
    }, { returnDocument: 'after' });
    if (timeout) throw new ApiError(409, 'Delivery timeout recorded. Review the timeout and submit the refund decision again.');
  }
  const result = await mongoose.connection.transaction(async session => {
    const fulfillment = await Fulfillment.findOne({ _id: fulfillmentId, status: { $in: ['failed', 'refund_pending', 'refunded'] } }).session(session);
    if (!fulfillment) throw new ApiError(409, 'Only failed fulfillment can be refunded');
    const alreadyRefunded = await Transaction.findOne({ type: 'refund', compensatesTransactionId: fulfillment.transactionId }).session(session);
    if (fulfillment.status === 'refunded' && alreadyRefunded) return alreadyRefunded;
    const debit = await Transaction.findOne({ _id: fulfillment.transactionId, type: 'redeem', status: 'settled' }).session(session);
    if (!debit) throw new ApiError(404, 'Original redemption not found');
    const existing = alreadyRefunded || await Transaction.findOne({ type: 'refund', compensatesTransactionId: debit._id }).session(session);
    if (existing) {
      const finalized = await Fulfillment.updateOne({ _id: fulfillment._id, status: { $in: ['failed', 'refund_pending'] } }, { $set: { status: 'refunded' }, $push: { history: { status: 'refunded', at: new Date(), note: reason } } }, { session });
      if (finalized.modifiedCount !== 1 && fulfillment.status !== 'refunded') throw new ApiError(409, 'Fulfillment refund state changed during retry');
      return existing;
    }
    const account = await User.findById(debit.userId).session(session);
    if (!account) throw new ApiError(404, 'Account not found');
    const balanceField = debit.source === 'funded_offer' ? 'publicEcoCoins' : 'totalEcoCoins';
    const receiptSecret = process.env.ATTESTATION_SECRET;
    if (!receiptSecret || Buffer.byteLength(receiptSecret) < 32) throw new ApiError(503, 'Refund signing is not configured');
    const user = await User.findOneAndUpdate({ _id: debit.userId, [balanceField]: { $lte: Number.MAX_SAFE_INTEGER - Math.abs(debit.amount) } }, { $inc: { [balanceField]: Math.abs(debit.amount) } }, { returnDocument: 'after', session });
    if (!user) throw new ApiError(404, 'Account not found');
    const refund = await Transaction.create([{
      userId: debit.userId, type: 'refund', amount: Math.abs(debit.amount), description: `Refund: ${reason}`, rewardId: debit.rewardId,
      status: 'settled', source: 'fulfillment_refund', compensatesTransactionId: debit._id, compensationReason: reason,
      receiptHash: crypto.createHmac('sha256', receiptSecret).update(`${debit._id}|${debit.userId}|${Math.abs(debit.amount)}|${debit.rewardId}|${account.sessionVersion}`).digest('hex'),
    }], { session });
    const finalized = await Fulfillment.updateOne({ _id: fulfillment._id, status: fulfillment.status }, { $set: { status: 'refunded' }, $push: { history: { status: 'refunded', at: new Date(), note: reason } } }, { session });
    if (finalized.modifiedCount !== 1) throw new ApiError(409, 'Fulfillment changed during refund');
    const reward = await Reward.findById(debit.rewardId).session(session);
    if (reward?.fundingId) {
      if (!fulfillment.fulfilledAt) {
        const funding = await OfferFunding.findOneAndUpdate({ _id: reward.fundingId, outstandingAmount: { $gt: 0 } }, { $inc: { outstandingAmount: -1 } }, { returnDocument: 'after', session });
        if (!funding) throw new ApiError(409, 'Offer funding capacity changed during refund');
        const Partner = await import('@/models/Partner').then(module => module.default);
        const capacity = await Partner.updateOne({ _id: funding.partnerId, outstandingFulfillmentUnits: { $gt: 0 } }, { $inc: { outstandingFulfillmentUnits: -1 } }, { session });
        if (capacity.modifiedCount !== 1) throw new ApiError(409, 'Partner capacity changed during refund');
      }
    }
    await recordOperationalAudit({ actorUserId: String(operator._id), action: 'fulfillment_refund_issued', targetType: 'Fulfillment', targetId: String(fulfillment._id), metadata: { debitTransactionId: String(debit._id), refundTransactionId: String(refund[0]._id), reason } }, session);
    return refund[0];
  });
  return NextResponse.json({ success: true, data: { transactionId: String(result._id), status: result.status, amount: result.amount, receiptHash: result.receiptHash } }, { headers: { 'Cache-Control': 'no-store' } });
});

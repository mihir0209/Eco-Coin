import mongoose from 'mongoose';
import { ApiError, objectId } from '@/lib/http';
import Fulfillment from '@/models/Fulfillment';
import { recordOperationalAudit } from '@/lib/operational-audit';

export async function openFulfillmentDispute(input: { fulfillmentId: string; ownerId: string; reason: string }) {
  const fulfillmentId = objectId(input.fulfillmentId);
  const ownerId = objectId(input.ownerId);
  const reason = input.reason.trim();
  if (reason.length < 8 || reason.length > 1000) throw new ApiError(400, 'Dispute reason must be 8 to 1000 characters');
  return mongoose.connection.transaction(async session => {
    const fulfillment = await Fulfillment.findOneAndUpdate({ _id: fulfillmentId, ownerId, status: 'fulfilled' }, {
      $set: { status: 'disputed', disputedAt: new Date(), disputeReason: reason, disputedByUserId: ownerId },
      $push: { history: { status: 'disputed', at: new Date(), note: reason } },
    }, { returnDocument: 'after', session });
    if (!fulfillment) throw new ApiError(404, 'Fulfilled owner record was not found');
    await recordOperationalAudit({ actorUserId: String(ownerId), action: 'fulfillment_dispute_opened', targetType: 'Fulfillment', targetId: String(fulfillment._id), metadata: { transactionId: String(fulfillment.transactionId), reason } }, session);
    return fulfillment;
  });
}

export async function resolveFulfillmentDispute(input: { fulfillmentId: string; operatorId: string; resolution: 'upheld' | 'refund'; reason: string }) {
  const fulfillmentId = objectId(input.fulfillmentId);
  const operatorId = objectId(input.operatorId);
  const reason = input.reason.trim();
  if (!reason || reason.length > 1000) throw new ApiError(400, 'Resolution reason is invalid');
  return mongoose.connection.transaction(async session => {
    const status = input.resolution === 'refund' ? 'refund_pending' : 'fulfilled';
    const fulfillment = await Fulfillment.findOneAndUpdate({ _id: fulfillmentId, status: 'disputed' }, {
      $set: { status, disputeResolution: input.resolution, disputeResolvedAt: new Date(), failureReason: input.resolution === 'refund' ? reason : null },
      $push: { history: { status, at: new Date(), note: reason } },
    }, { returnDocument: 'after', session });
    if (!fulfillment) throw new ApiError(409, 'Fulfillment dispute is no longer open');
    await recordOperationalAudit({ actorUserId: String(operatorId), action: `fulfillment_dispute_${input.resolution}`, targetType: 'Fulfillment', targetId: String(fulfillment._id), metadata: { transactionId: String(fulfillment.transactionId), ownerId: String(fulfillment.ownerId), reason } }, session);
    return fulfillment;
  });
}

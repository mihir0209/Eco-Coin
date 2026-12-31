import Transaction, { type ITransaction } from '@/models/Transaction';
import { ApiError, objectId } from '@/lib/http';
import type { QueryFilter, Types } from 'mongoose';
import { accessMode } from '@/lib/access-policy';

export async function transactionPage(userId: Types.ObjectId, limit: number, before?: string | null, type?: string | null) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new ApiError(400, 'Choose between 1 and 100 entries');
  const filter: QueryFilter<ITransaction> = { userId };
  if (accessMode() === 'public_pilot') filter.source = { $in: ['partner_evidence', 'funded_offer', 'fulfillment_refund', 'evidence_dispute'] };
  if (type === 'earn' || type === 'redeem' || type === 'recycle' || (accessMode() === 'public_pilot' && type === 'adjustment')) filter.type = type;
  else if (type) return { entries: [], hasMore: false };
  if (before != null) {
    // Resolve the cursor under the same owner and filter, including ties within one millisecond.
    const anchor = await Transaction.findOne({ ...filter, _id: objectId(before) }).select('timestamp').lean();
    if (!anchor) throw new ApiError(404, 'History entry unavailable. Reload to refresh your history.');
    filter.$or = [{ timestamp: { $lt: anchor.timestamp } }, { timestamp: anchor.timestamp, _id: { $lt: anchor._id } }];
  }
  const rows = await Transaction.find(filter)
    .select('userId type amount description deviceId rewardId timestamp status receiptHash source createdAt updatedAt')
    .sort({ timestamp: -1, _id: -1 }).limit(limit + 1);
  return { entries: rows.slice(0, limit), hasMore: rows.length > limit };
}

import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { resolveFulfillmentDispute } from '@/lib/fulfillment-disputes';
import { fundedFulfillmentOperationsEnabled } from '@/lib/access-policy';
import { ApiError, apiRoute, assertSameOrigin, objectId, onlyFields, parseBody, text } from '@/lib/http';
import Fulfillment from '@/models/Fulfillment';

export const POST = apiRoute('/api/admin/fulfillment/dispute', async request => {
  assertSameOrigin(request);
  const operator = await requireRole(request, 'catalog_operator');
  if (!fundedFulfillmentOperationsEnabled()) throw new ApiError(403, 'Fulfillment disputes are unavailable');
  const body = await parseBody(request);
  onlyFields(body, ['fulfillmentId', 'resolution', 'reason']);
  if (body.resolution !== 'upheld' && body.resolution !== 'refund') throw new ApiError(400, 'Invalid fulfillment dispute resolution');
  const fulfillment = await resolveFulfillmentDispute({ fulfillmentId: objectId(body.fulfillmentId), operatorId: String(operator._id), resolution: body.resolution, reason: text(body.reason, 'Resolution reason', 1000) });
  return NextResponse.json({ success: true, data: { fulfillmentId: String(fulfillment._id), status: fulfillment.status, disputeResolution: fulfillment.disputeResolution } }, { headers: { 'Cache-Control': 'no-store' } });
});

export const GET = apiRoute('/api/admin/fulfillment/dispute', async request => {
  await requireRole(request, 'catalog_operator');
  const records = await Fulfillment.find({ status: { $in: ['disputed', 'refund_pending'] } })
    .select('_id transactionId rewardId fulfillerName status deliveryReference disputeReason disputedAt createdAt supportRoute refundPolicyVersion')
    .sort({ disputedAt: 1, createdAt: 1 }).limit(100).lean();
  return NextResponse.json({ success: true, data: records }, { headers: { 'Cache-Control': 'no-store' } });
});

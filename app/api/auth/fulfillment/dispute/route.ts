import { NextResponse } from 'next/server';
import { assertExpectedOwner, requireOwner } from '@/lib/auth';
import { fundedFulfillmentOperationsEnabled } from '@/lib/access-policy';
import { openFulfillmentDispute } from '@/lib/fulfillment-disputes';
import { ApiError, apiRoute, assertSameOrigin, objectId, onlyFields, parseBody, text } from '@/lib/http';

export const POST = apiRoute('/api/auth/fulfillment/dispute', async request => {
  assertSameOrigin(request);
  const owner = await requireOwner(request);
  if (!fundedFulfillmentOperationsEnabled()) throw new ApiError(403, 'Fulfillment disputes are unavailable');
  const body = await parseBody(request);
  onlyFields(body, ['fulfillmentId', 'expectedOwnerId', 'reason']);
  assertExpectedOwner(owner, body.expectedOwnerId);
  const fulfillment = await openFulfillmentDispute({ fulfillmentId: objectId(body.fulfillmentId), ownerId: String(owner._id), reason: text(body.reason, 'Dispute reason', 1000) });
  return NextResponse.json({ success: true, data: { fulfillmentId: String(fulfillment._id), status: fulfillment.status, disputedAt: fulfillment.disputedAt } }, { headers: { 'Cache-Control': 'no-store' } });
});

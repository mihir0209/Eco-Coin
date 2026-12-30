import { NextResponse } from 'next/server';
import { requireValueFlowOwner, assertExpectedOwner } from '@/lib/auth';
import { redeemReward } from '@/lib/settlement';
import { ApiError, apiRoute, assertSameOrigin, objectId, parseBody, onlyFields } from '@/lib/http';
export const POST = apiRoute('/api/rewards/redeem', async request => {
  assertSameOrigin(request);
  const user = await requireValueFlowOwner(request);
  const body = await parseBody(request);
  onlyFields(body, ['rewardId', 'idempotencyKey', 'expectedOwnerId', 'expectedCost']);
  assertExpectedOwner(user, body.expectedOwnerId);
  if (typeof body.idempotencyKey !== 'string') throw new ApiError(400, 'Valid idempotency key required');
  const result = await redeemReward(objectId(body.rewardId), String(user._id), body.idempotencyKey, body.expectedCost);
  return NextResponse.json({ success: true, data: result });
});

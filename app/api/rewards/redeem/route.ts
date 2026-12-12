import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { redeemReward } from '@/lib/settlement';
import { ApiError, apiError, assertSameOrigin, objectId, parseBody, onlyFields } from '@/lib/http';
export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const user = await requireUser(request);
    const body = await parseBody(request);
    onlyFields(body, ['rewardId', 'idempotencyKey']);
    if (typeof body.idempotencyKey !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(body.idempotencyKey)) throw new ApiError(400, 'Valid idempotency key required');
    const result = await redeemReward(objectId(body.rewardId), String(user._id), body.idempotencyKey);
    return NextResponse.json({ success: true, data: result });
  } catch (error) { return apiError(error); }
}

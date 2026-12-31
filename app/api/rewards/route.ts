import { NextRequest, NextResponse } from 'next/server';
import Reward, { isRewardCost } from '@/models/Reward';
import { requireUser, requireRole } from '@/lib/auth';
import { accessMode, fundedFulfillmentEnabled, rolesForUser, pilotFulfillerId } from '@/lib/access-policy';
import { ApiError, apiRoute, assertSameOrigin, objectId, parseBody, onlyFields } from '@/lib/http';

export const GET = apiRoute('/api/rewards', async request => {
  const user = await requireUser(request);
  const catalogOperator = rolesForUser(user).includes('catalog_operator');
  if (catalogOperator) await requireRole(request, 'catalog_operator');
  if (accessMode() === 'public_pilot' && !catalogOperator && !fundedFulfillmentEnabled()) {
    return NextResponse.json({ success: true, data: [] }, { headers: { 'Cache-Control': 'no-store' } });
  }
  const id = request.nextUrl.searchParams.get('id');
  if (id) {
    const reward = await Reward.findOne({ _id: objectId(id), isActive: true, ...(fundedFulfillmentEnabled() ? { lifecycleState: 'active', fundingId: { $ne: null }, fulfillerPartnerId: pilotFulfillerId(), expiresAt: { $gt: new Date() } } : {}) });
    if (!reward || !isRewardCost(reward.costInCoins)) throw new ApiError(404, 'Reward not found');
    return NextResponse.json({ success: true, data: reward });
  }
  const includeInactive = request.nextUrl.searchParams.get('includeInactive') === 'true';
  if (includeInactive && !rolesForUser(user).includes('catalog_operator')) {
    throw new ApiError(403, 'Catalog operator required');
  }
  const query: Record<string, unknown> = includeInactive ? {} : fundedFulfillmentEnabled()
    ? { isActive: true, lifecycleState: 'active', fundingId: { $ne: null }, fulfillerPartnerId: pilotFulfillerId(), expiresAt: { $gt: new Date() } }
    : { isActive: true };
  const offers = await Reward.find(query).sort({ isActive: -1, costInCoins: 1 });
  return NextResponse.json({ success: true, data: offers.filter(offer => isRewardCost(offer.costInCoins)) }, { headers: { 'Cache-Control': 'no-store' } });
});

const fields = ['title', 'description', 'costInCoins', 'category', 'isActive', 'imageUrl'];
async function readOffer(request: NextRequest, allowed: string[]) {
  const body = await parseBody(request);
  onlyFields(body, allowed);
  // Use the same public error for create and update, before model validation.
  if ('costInCoins' in body && !isRewardCost(body.costInCoins)) throw new ApiError(400, 'Use a nonnegative whole number of points');
  return body;
}

export const POST = apiRoute('/api/rewards', async request => {
  assertSameOrigin(request);
  const operator = await requireRole(request, 'catalog_operator');
  const body = await readOffer(request, fields);
  if (accessMode() === 'public_pilot') {
    if (!fundedFulfillmentEnabled()) throw new ApiError(403, 'Public offer drafting is not enabled');
    const reward = await Reward.create({ ...body, isActive: false, lifecycleState: 'draft', createdBy: operator._id });
    return NextResponse.json({ success: true, data: reward }, { status: 201 });
  }
  const reward = await Reward.create(body);
  return NextResponse.json({ success: true, data: reward }, { status: 201 });
});

export const PUT = apiRoute('/api/rewards', async request => {
  assertSameOrigin(request);
  if (accessMode() === 'public_pilot') throw new ApiError(403, 'Public catalog actions are unavailable until funded fulfillment is implemented');
  await requireRole(request, 'catalog_operator');
  const { id, ...update } = await readOffer(request, ['id', ...fields]);
  const reward = await Reward.findByIdAndUpdate(objectId(id), { $set: update }, { returnDocument: 'after', runValidators: true });
  if (!reward) throw new ApiError(404, 'Reward not found');
  return NextResponse.json({ success: true, data: reward });
});

export const DELETE = apiRoute('/api/rewards', async request => {
  assertSameOrigin(request);
  if (accessMode() === 'public_pilot') throw new ApiError(403, 'Public catalog actions are unavailable until funded fulfillment is implemented');
  await requireRole(request, 'catalog_operator');
  const reward = await Reward.findByIdAndUpdate(objectId(request.nextUrl.searchParams.get('id')), { $set: { isActive: false } }, { returnDocument: 'after' });
  if (!reward) throw new ApiError(404, 'Reward not found');
  return NextResponse.json({ success: true, data: {} });
});

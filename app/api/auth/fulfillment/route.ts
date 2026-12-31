import { NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth';
import Fulfillment from '@/models/Fulfillment';
import { ApiError, apiRoute, objectId } from '@/lib/http';

export const GET = apiRoute('/api/auth/fulfillment', async request => {
  const owner = await requireOwner(request);
  const id = request.nextUrl.searchParams.get('id');
  if (!id) throw new ApiError(400, 'Fulfillment ID is required');
  const recordId = objectId(id);
  const fulfillment = await Fulfillment.findOne({ ownerId: owner._id, $or: [{ _id: recordId }, { transactionId: recordId }] }).select('_id transactionId rewardId status fulfillerName deliveryReference supportRoute failureReason disputeReason createdAt fulfilledAt');
  if (!fulfillment) throw new ApiError(404, 'Fulfillment record not found');
  return NextResponse.json({ success: true, data: fulfillment }, { headers: { 'Cache-Control': 'no-store' } });
});

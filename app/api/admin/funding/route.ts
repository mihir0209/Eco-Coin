import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { activateFundedOffer, cancelFundedOffer, reserveOfferFunding } from '@/lib/funding';
import { ApiError, apiRoute, assertSameOrigin, objectId, onlyFields, parseBody, text } from '@/lib/http';

export const POST = apiRoute('/api/admin/funding', async request => {
  assertSameOrigin(request);
  const operator = await requireRole(request, 'catalog_operator');
  const body = await parseBody(request);
  if (body.action === 'reserve') {
    onlyFields(body, ['action', 'rewardId', 'partnerId', 'kind', 'reservedAmount', 'reservedValue', 'reference', 'funderName', 'expiresAt']);
    if (body.kind !== 'cash' && body.kind !== 'inventory') throw new ApiError(400, 'Invalid funding kind');
    const result = await reserveOfferFunding({
      rewardId: objectId(body.rewardId), partnerId: objectId(body.partnerId), kind: body.kind,
      reservedAmount: Number(body.reservedAmount), reservedValue: Number(body.reservedValue ?? 0), reference: text(body.reference, 'Funding reference', 160), funderName: text(body.funderName, 'Funder name', 200),
      expiresAt: new Date(text(body.expiresAt, 'Funding expiry', 80)), actorId: String(operator._id),
    });
    return NextResponse.json({ success: true, data: result }, { status: 201 });
  }
  if (body.action === 'activate') {
    onlyFields(body, ['action', 'rewardId', 'eligibilityTerms', 'supportRoute', 'refundPolicyVersion', 'expiresAt']);
    const result = await activateFundedOffer({ rewardId: objectId(body.rewardId), actorId: String(operator._id), eligibilityTerms: text(body.eligibilityTerms, 'Eligibility terms', 2000), supportRoute: text(body.supportRoute, 'Support route', 500), refundPolicyVersion: text(body.refundPolicyVersion, 'Refund policy version', 80), expiresAt: new Date(text(body.expiresAt, 'Offer expiry', 80)) });
    return NextResponse.json({ success: true, data: result });
  }
  if (body.action === 'cancel') {
    onlyFields(body, ['action', 'rewardId', 'reason']);
    return NextResponse.json({ success: true, data: await cancelFundedOffer({ rewardId: objectId(body.rewardId), actorId: String(operator._id), reason: text(body.reason, 'Cancellation reason', 1000) }) });
  }
  throw new ApiError(400, 'Unknown funding action');
});

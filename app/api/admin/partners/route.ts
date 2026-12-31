import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { requireAccessAdministrator } from '@/lib/auth';
import Partner from '@/models/Partner';
import { hashCredential } from '@/lib/partner-auth';
import { ApiError, apiRoute, assertSameOrigin, objectId, onlyFields, parseBody, text } from '@/lib/http';
import { recordOperationalAudit } from '@/lib/operational-audit';

export const POST = apiRoute('/api/admin/partners', async request => {
  assertSameOrigin(request);
  const administrator = await requireAccessAdministrator(request);
  const body = await parseBody(request);
  if (body.action === 'rotate-credential') {
    onlyFields(body, ['action', 'partnerId']);
    const credential = crypto.randomBytes(32).toString('base64url');
    const partner = await Partner.findOneAndUpdate({ _id: objectId(body.partnerId), status: 'approved' }, {
      $set: { credentialHash: hashCredential(credential) }, $inc: { credentialVersion: 1 },
    }, { returnDocument: 'after' });
    if (!partner) throw new ApiError(404, 'Approved partner not found');
    await recordOperationalAudit({ actorUserId: String(administrator._id), action: 'partner_credential_rotated', targetType: 'Partner', targetId: String(partner._id), metadata: { credentialVersion: partner.credentialVersion } });
    return NextResponse.json({ success: true, data: { partnerId: String(partner._id), credentialVersion: partner.credentialVersion, credential } }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (body.action === 'suspend' || body.action === 'revoke') {
    onlyFields(body, ['action', 'partnerId', 'reason']);
    const reason = text(body.reason, 'Reason', 1000);
    const status = body.action === 'suspend' ? 'suspended' : 'revoked';
    const partner = await Partner.findOneAndUpdate({ _id: objectId(body.partnerId), status: 'approved' }, { $set: { status } }, { returnDocument: 'after' });
    if (!partner) throw new ApiError(404, 'Approved partner not found');
    await recordOperationalAudit({ actorUserId: String(administrator._id), action: `partner_${status}`, targetType: 'Partner', targetId: String(partner._id), metadata: { reason } });
    return NextResponse.json({ success: true, data: { partnerId: String(partner._id), status: partner.status } });
  }
  onlyFields(body, ['name', 'contact', 'pointBudget', 'fulfillmentCapacity']);
  const pointBudget = Number(body.pointBudget ?? 0);
  const fulfillmentCapacity = Number(body.fulfillmentCapacity ?? 0);
  if (!Number.isSafeInteger(pointBudget) || pointBudget < 0 || !Number.isSafeInteger(fulfillmentCapacity) || fulfillmentCapacity < 0) throw new ApiError(400, 'Partner budgets must be nonnegative whole numbers');
  if (await Partner.exists({ status: 'approved' })) throw new ApiError(409, 'An approved pilot partner already exists');
  const credential = crypto.randomBytes(32).toString('base64url');
  const partner = await Partner.create({ name: text(body.name, 'Partner name', 200), contact: body.contact ? text(body.contact, 'Contact', 320) : null, pointBudget, fulfillmentCapacity, credentialHash: hashCredential(credential), status: 'approved', approvedAt: new Date(), approvedBy: administrator._id });
  await recordOperationalAudit({ actorUserId: String(administrator._id), action: 'pilot_partner_approved', targetType: 'Partner', targetId: String(partner._id), metadata: { name: partner.name, pointBudget, fulfillmentCapacity } });
  return NextResponse.json({ success: true, data: { partnerId: String(partner._id), name: partner.name, credential } }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
});

import { NextResponse } from 'next/server';
import { requirePartner } from '@/lib/partner-auth';
import { submitPartnerEvidence } from '@/lib/evidence';
import { ApiError, apiRoute, objectId, parseBody, text } from '@/lib/http';
import { accessMode, publicLaunchApproved } from '@/lib/access-policy';

export const POST = apiRoute('/api/partner/evidence', async request => {
  if (accessMode() === 'public_pilot' && !publicLaunchApproved()) throw new ApiError(403, 'Public partner evidence is not enabled');
  const partner = await requirePartner(request);
  const body = await parseBody(request, 32 * 1024);
  const result = await submitPartnerEvidence({
    partnerId: String(partner._id), deviceId: objectId(body.deviceId),
    externalReference: text(body.externalReference, 'External reference', 160), metadata: body.metadata,
  });
  return NextResponse.json({ success: true, data: { evidenceId: String(result.evidence._id), status: result.evidence.status, idempotent: result.idempotent } }, { status: result.idempotent ? 200 : 201, headers: { 'Cache-Control': 'no-store' } });
});

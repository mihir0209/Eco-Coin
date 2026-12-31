import { NextResponse } from 'next/server';
import { requirePartner } from '@/lib/partner-auth';
import { openEvidenceDispute } from '@/lib/evidence';
import { apiRoute, assertSameOrigin, objectId, onlyFields, parseBody, text } from '@/lib/http';

export const POST = apiRoute('/api/partner/evidence/dispute', async request => {
  assertSameOrigin(request);
  const partner = await requirePartner(request);
  const body = await parseBody(request);
  onlyFields(body, ['evidenceId', 'reason']);
  const evidence = await openEvidenceDispute({ evidenceId: objectId(body.evidenceId), actorType: 'partner', actorId: String(partner._id), reason: text(body.reason, 'Dispute reason', 1000) });
  return NextResponse.json({ success: true, data: { evidenceId: String(evidence._id), status: evidence.status, disputedAt: evidence.disputedAt } }, { headers: { 'Cache-Control': 'no-store' } });
});

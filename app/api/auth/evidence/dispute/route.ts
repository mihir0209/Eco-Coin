import { NextResponse } from 'next/server';
import { requireOwner, assertExpectedOwner } from '@/lib/auth';
import { openEvidenceDispute } from '@/lib/evidence';
import { apiRoute, assertSameOrigin, objectId, onlyFields, parseBody, text } from '@/lib/http';

export const POST = apiRoute('/api/auth/evidence/dispute', async request => {
  assertSameOrigin(request);
  const owner = await requireOwner(request);
  const body = await parseBody(request);
  onlyFields(body, ['evidenceId', 'expectedOwnerId', 'reason']);
  assertExpectedOwner(owner, body.expectedOwnerId);
  const evidence = await openEvidenceDispute({ evidenceId: objectId(body.evidenceId), actorType: 'owner', actorId: String(owner._id), reason: text(body.reason, 'Dispute reason', 1000) });
  return NextResponse.json({ success: true, data: { evidenceId: String(evidence._id), status: evidence.status, disputedAt: evidence.disputedAt } }, { headers: { 'Cache-Control': 'no-store' } });
});

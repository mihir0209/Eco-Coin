import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { issuePartnerPoints, resolveEvidenceDispute, reviewPartnerEvidence } from '@/lib/evidence';
import RecyclingEvidence from '@/models/RecyclingEvidence';
import { ApiError, apiRoute, assertSameOrigin, objectId, onlyFields, parseBody, text } from '@/lib/http';

const evidenceStatuses = ['owner_reported', 'under_review', 'partner_confirmed', 'rejected', 'disputed'] as const;

export const GET = apiRoute('/api/admin/evidence', async request => {
  await requireRole(request, 'retirement_operator');
  const statusInput = request.nextUrl.searchParams.get('status');
  const status = evidenceStatuses.find(item => item === statusInput);
  if (statusInput && !status) throw new ApiError(400, 'Invalid evidence status');
  const query = status ? { status } : {};
  const records = await RecyclingEvidence.find({ ...query, source: 'partner' }).sort({ createdAt: -1 }).limit(100).lean();
  return NextResponse.json({ success: true, data: records.map(item => ({
    evidenceId: String(item._id), source: item.source, status: item.status,
    partnerId: item.partnerId ? String(item.partnerId) : null, externalReference: item.externalReference,
    metadata: item.evidenceMetadata, policyVersion: item.policyVersion, submittedAt: item.submittedAt,
    reviewedAt: item.reviewedAt, reviewReason: item.reviewReason, disputedAt: item.disputedAt,
    disputeReason: item.disputeReason, disputedByType: item.disputedByType,
  })) }, { headers: { 'Cache-Control': 'no-store' } });
});

export const POST = apiRoute('/api/admin/evidence', async request => {
  assertSameOrigin(request);
  const reviewer = await requireRole(request, 'retirement_operator');
  const body = await parseBody(request);
  onlyFields(body, ['action', 'evidenceId', 'status', 'reason', 'amount']);
  const evidenceId = objectId(body.evidenceId);
  if (body.action === 'review') {
    if (!['partner_confirmed', 'rejected', 'disputed'].includes(String(body.status))) throw new ApiError(400, 'Invalid evidence status');
    const evidence = await reviewPartnerEvidence({ evidenceId, reviewerId: String(reviewer._id), status: body.status as 'partner_confirmed' | 'rejected' | 'disputed', reason: text(body.reason, 'Reason', 1000) });
    return NextResponse.json({ success: true, data: { evidenceId: String(evidence._id), status: evidence.status, reviewedAt: evidence.reviewedAt } });
  }
  if (body.action === 'issue') {
    if (typeof body.amount !== 'number') throw new ApiError(400, 'Issuance amount is required');
    const transaction = await issuePartnerPoints({ evidenceId, reviewerId: String(reviewer._id), amount: body.amount });
    return NextResponse.json({ success: true, data: { transactionId: String(transaction._id), status: transaction.status, amount: transaction.amount } });
  }
  if (body.action === 'resolve-dispute') {
    if (body.status !== 'partner_confirmed' && body.status !== 'rejected') throw new ApiError(400, 'Invalid dispute resolution');
    const evidence = await resolveEvidenceDispute({ evidenceId, reviewerId: String(reviewer._id), status: body.status, reason: text(body.reason, 'Reason', 1000) });
    return NextResponse.json({ success: true, data: { evidenceId: String(evidence._id), status: evidence.status, reviewedAt: evidence.reviewedAt } });
  }
  throw new ApiError(400, 'Unknown evidence action');
});

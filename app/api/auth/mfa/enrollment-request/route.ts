import { NextResponse } from 'next/server';
import { requirePendingMfaUser } from '@/lib/auth';
import MfaEnrollmentRequest from '@/models/MfaEnrollmentRequest';
import WebAuthnCredential from '@/models/WebAuthnCredential';
import MfaEnrollmentGrant from '@/models/MfaEnrollmentGrant';
import { recordOperationalAudit } from '@/lib/operational-audit';
import { ApiError, apiRoute, assertSameOrigin, onlyFields, parseBody, text } from '@/lib/http';

export const POST = apiRoute('/api/auth/mfa/enrollment-request', async request => {
  assertSameOrigin(request);
  const target = await requirePendingMfaUser(request);
  const body = await parseBody(request);
  onlyFields(body, ['reason']);
  const reason = text(body.reason, 'Reason', 1000);
  if (await WebAuthnCredential.exists({ userId: target._id, revokedAt: null })) throw new ApiError(409, 'MFA recovery must be requested through an access administrator');
  if (await MfaEnrollmentGrant.exists({ userId: target._id, consumedAt: null, expiresAt: { $gt: new Date() } })) throw new ApiError(409, 'A valid MFA enrollment grant is already available');
  const existing = await MfaEnrollmentRequest.findOne({ targetUserId: target._id, kind: 'initial', status: 'pending', expiresAt: { $gt: new Date() } });
  if (existing) return NextResponse.json({ success: true, data: { requestId: String(existing._id), status: existing.status, expiresAt: existing.expiresAt } }, { headers: { 'Cache-Control': 'no-store' } });
  const [enrollment] = await MfaEnrollmentRequest.create([{
    targetUserId: target._id, kind: 'initial', firstApproverId: target._id,
    reason, status: 'pending', expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  }]);
  await recordOperationalAudit({ actorUserId: String(target._id), action: 'mfa_initial_enrollment_requested', targetType: 'MfaEnrollmentRequest', targetId: String(enrollment._id), metadata: { reason } });
  return NextResponse.json({ success: true, data: { requestId: String(enrollment._id), status: enrollment.status, expiresAt: enrollment.expiresAt } }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
});

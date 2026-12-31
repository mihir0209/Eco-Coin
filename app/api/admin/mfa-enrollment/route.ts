import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { NextResponse } from 'next/server';
import { requireAccessAdministrator } from '@/lib/auth';
import { rolesForUser } from '@/lib/access-policy';
import MfaEnrollmentRequest from '@/models/MfaEnrollmentRequest';
import MfaEnrollmentGrant from '@/models/MfaEnrollmentGrant';
import WebAuthnCredential from '@/models/WebAuthnCredential';
import Session from '@/models/Session';
import MfaChallenge from '@/models/MfaChallenge';
import User from '@/models/User';
import { recordOperationalAudit } from '@/lib/operational-audit';
import { ApiError, apiRoute, assertSameOrigin, objectId, onlyFields, parseBody, text } from '@/lib/http';

export const POST = apiRoute('/api/admin/mfa-enrollment', async request => {
  assertSameOrigin(request);
  const approver = await requireAccessAdministrator(request);
  const body = await parseBody(request);
  onlyFields(body, ['action', 'requestId', 'targetUserId', 'kind', 'reason']);

  if (body.action === 'request') {
    if (body.kind !== 'initial' && body.kind !== 'recovery') throw new ApiError(400, 'Invalid MFA request kind');
    if (body.kind === 'initial' && String(body.targetUserId) === String(approver._id)) throw new ApiError(400, 'Initial enrollment requests must be opened from the operator pending session');
    const targetUserId = objectId(body.targetUserId);
    const reason = text(body.reason, 'Reason', 1000);
    if (body.kind === 'recovery' && String(targetUserId) === String(approver._id)) throw new ApiError(400, 'A different access administrator must open a recovery request');
    const target = await User.findById(targetUserId);
    if (!target || target.roleGrantSource !== 'reviewed' || !rolesForUser(target).length || target.accessState !== 'verified' || !(target.emailVerifiedAt instanceof Date)) {
      throw new ApiError(400, 'MFA requests require a verified, reviewed operator account');
    }
    const hasCredential = await WebAuthnCredential.exists({ userId: targetUserId, revokedAt: null });
    if ((body.kind === 'initial' && hasCredential) || (body.kind === 'recovery' && !hasCredential)) throw new ApiError(409, 'MFA credential state does not match this request');
    const [record] = await MfaEnrollmentRequest.create([{
      targetUserId, kind: body.kind, firstApproverId: approver._id, reason, expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    }]);
    await recordOperationalAudit({ actorUserId: String(approver._id), action: 'mfa_enrollment_requested', targetType: 'MfaEnrollmentRequest', targetId: String(record._id), metadata: { targetUserId: String(targetUserId), kind: body.kind, reason } });
    return NextResponse.json({ success: true, data: { requestId: String(record._id), status: record.status, expiresAt: record.expiresAt } }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  }

  if (body.action === 'approve') {
    const requestId = objectId(body.requestId);
    const result = await mongoose.connection.transaction(async session => {
      const enrollment = await MfaEnrollmentRequest.findOne({ _id: requestId, status: 'pending', expiresAt: { $gt: new Date() }, firstApproverId: { $ne: approver._id } }).session(session);
      if (!enrollment) throw new ApiError(409, 'MFA request is expired or requires a distinct approver');
      if (String(enrollment.targetUserId) === String(approver._id)) throw new ApiError(409, 'Target operator cannot approve their own MFA enrollment');
      const target = await User.findOne({ _id: enrollment.targetUserId, roleGrantSource: 'reviewed', accessState: 'verified', emailVerifiedAt: { $type: 'date' }, roles: { $in: ['catalog_operator', 'retirement_operator', 'ledger_auditor', 'access_administrator'] } }).session(session);
      if (!target) throw new ApiError(409, 'Operator account changed during MFA approval');
      if (String(target._id) === String(approver._id) || (enrollment.kind === 'recovery' && String(target._id) === String(enrollment.firstApproverId))) throw new ApiError(409, 'Target operator and independent recovery approvers must be different people');
      const credentials = await WebAuthnCredential.find({ userId: target._id, revokedAt: null }).session(session);
      if ((enrollment.kind === 'initial' && credentials.length !== 0) || (enrollment.kind === 'recovery' && credentials.length === 0)) throw new ApiError(409, 'MFA credential state changed during approval');
      if (enrollment.kind === 'recovery') {
        await WebAuthnCredential.updateMany({ userId: target._id, revokedAt: null }, { $set: { revokedAt: new Date() } }, { session });
        await Session.deleteMany({ userId: target._id }, { session });
        await MfaChallenge.deleteMany({ userId: target._id }, { session });
        await User.updateOne({ _id: target._id }, { $inc: { sessionVersion: 1 } }, { session });
      }
      const token = crypto.randomBytes(32).toString('hex');
      const [grant] = await MfaEnrollmentGrant.create([{
        userId: target._id, tokenHash: crypto.createHash('sha256').update(token).digest('hex'), createdBy: approver._id,
        reason: enrollment.reason, expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      }], { session });
      const updated = await MfaEnrollmentRequest.updateOne({ _id: enrollment._id, status: 'pending' }, { $set: { status: 'approved', secondApproverId: approver._id, approvedAt: new Date() } }, { session });
      if (updated.modifiedCount !== 1) throw new ApiError(409, 'MFA request changed during approval');
      await recordOperationalAudit({ actorUserId: String(approver._id), action: enrollment.kind === 'recovery' ? 'mfa_recovery_approved' : 'mfa_enrollment_approved', targetType: 'User', targetId: String(target._id), metadata: { requestId: String(enrollment._id), grantId: String(grant._id), firstApproverId: String(enrollment.firstApproverId), secondApproverId: String(approver._id) } }, session);
      return { userId: String(target._id), expiresAt: grant.expiresAt, token };
    });
    return NextResponse.json({ success: true, data: result, message: 'Copy the one-time enrollment grant now; it will not be shown again.' }, { headers: { 'Cache-Control': 'no-store' } });
  }
  throw new ApiError(400, 'Unknown MFA enrollment action');
});

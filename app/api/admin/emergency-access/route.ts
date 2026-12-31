import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { requireAccessAdministrator, requireRole } from '@/lib/auth';
import EmergencyAccessRequest from '@/models/EmergencyAccessRequest';
import Session from '@/models/Session';
import User from '@/models/User';
import { OPERATOR_ROLES } from '@/lib/access-policy';
import { recordOperationalAudit } from '@/lib/operational-audit';
import { ApiError, apiRoute, assertSameOrigin, objectId, onlyFields, parseBody, text } from '@/lib/http';

const emergencyRoles = ['catalog_operator', 'retirement_operator', 'ledger_auditor'] as const;

export const POST = apiRoute('/api/admin/emergency-access', async request => {
  assertSameOrigin(request);
  const approver = await requireAccessAdministrator(request);
  const body = await parseBody(request);
  onlyFields(body, ['action', 'requestId', 'targetUserId', 'role', 'reason']);
  if (body.action === 'request') {
    const requestedRole = emergencyRoles.find(role => role === body.role);
    if (!requestedRole) throw new ApiError(400, 'Invalid emergency role');
    const target = await User.findById(objectId(body.targetUserId));
    if (!target || target.accessState !== 'verified' || !(target.emailVerifiedAt instanceof Date)
        || target.isAdmin || target.roles?.some(role => OPERATOR_ROLES.includes(role as typeof OPERATOR_ROLES[number]))) {
      throw new ApiError(400, 'Emergency target must be a verified non-operator account');
    }
    const [record] = await EmergencyAccessRequest.create([{ targetUserId: target._id, requestedRole, firstApproverId: approver._id, reason: text(body.reason, 'Reason', 1000), expiresAt: new Date(Date.now() + 15 * 60_000) }]);
    await recordOperationalAudit({ actorUserId: String(approver._id), action: 'emergency_access_requested', targetType: 'EmergencyAccessRequest', targetId: String(record._id), metadata: { role: body.role, reason: String(body.reason).slice(0, 1000) } });
    return NextResponse.json({ success: true, data: { requestId: String(record._id), status: record.status, expiresAt: record.expiresAt } }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  }
  if (body.action === 'approve') {
    const requestId = objectId(body.requestId);
    const result = await mongoose.connection.transaction(async session => {
      const accessRequest = await EmergencyAccessRequest.findOne({ _id: requestId, status: 'pending', expiresAt: { $gt: new Date() }, firstApproverId: { $ne: approver._id } }).session(session);
      if (!accessRequest) throw new ApiError(409, 'Emergency request is expired or requires a distinct approver');
      const target = await User.findOneAndUpdate({ _id: accessRequest.targetUserId, accessState: 'verified', emailVerifiedAt: { $type: 'date' }, isAdmin: { $ne: true }, roles: { $nin: OPERATOR_ROLES } }, {
        $addToSet: { roles: accessRequest.requestedRole }, $set: { roleGrantSource: 'emergency', roleGrantExpiresAt: accessRequest.expiresAt }, $inc: { sessionVersion: 1 }, $unset: { isAdmin: 1 },
      }, { returnDocument: 'after', session });
      if (!target) throw new ApiError(409, 'Emergency target changed during approval');
      await EmergencyAccessRequest.updateOne({ _id: requestId, status: 'pending', expiresAt: { $gt: new Date() } }, { $set: { status: 'approved', secondApproverId: approver._id } }, { session });
      await Session.deleteMany({ userId: target._id }, { session });
      await recordOperationalAudit({ actorUserId: String(approver._id), action: 'emergency_access_approved', targetType: 'User', targetId: String(target._id), metadata: { requestId, role: accessRequest.requestedRole } }, session);
      return { requestId, status: 'approved', expiresAt: accessRequest.expiresAt };
    });
    return NextResponse.json({ success: true, data: result });
  }
  throw new ApiError(400, 'Unknown emergency-access action');
});

export const GET = apiRoute('/api/admin/emergency-access', async request => {
  await requireRole(request, 'access_administrator');
  const records = await EmergencyAccessRequest.find({ status: { $in: ['pending', 'approved'] } }).sort({ createdAt: -1 }).limit(50).select('-targetUserId');
  return NextResponse.json({ success: true, data: records }, { headers: { 'Cache-Control': 'no-store' } });
});

import mongoose from 'mongoose';
import { ApiError, objectId } from '@/lib/http';
import User from '@/models/User';
import Device from '@/models/Device';
import Transaction from '@/models/Transaction';
import RecyclingEvidence from '@/models/RecyclingEvidence';
import Fulfillment from '@/models/Fulfillment';
import PrivacyRequest from '@/models/PrivacyRequest';
import Session from '@/models/Session';
import WebAuthnCredential from '@/models/WebAuthnCredential';
import { publicUser, publicDevice } from '@/lib/auth';
import { privacyPolicyVersion } from '@/lib/access-policy';
import { recordOperationalAudit } from '@/lib/operational-audit';

export async function exportOwnerData(userId: string) {
  const id = objectId(userId);
  const user = await User.findById(id).select('+recoveryCodeHash');
  if (!user) throw new ApiError(404, 'Account not found');
  const [devices, transactions, evidence, fulfillment] = await Promise.all([
    Device.find({ userId: id }).sort({ createdAt: 1 }),
    Transaction.find({ userId: id }).sort({ timestamp: 1, _id: 1 }),
    RecyclingEvidence.find({ ownerId: id }).sort({ createdAt: 1 }),
    Fulfillment.find({ ownerId: id }).sort({ createdAt: 1 }),
  ]);
  return {
    exportedAt: new Date().toISOString(), policyVersion: privacyPolicyVersion(),
    account: publicUser(user), devices: devices.map(publicDevice), transactions, evidence, fulfillment,
  };
}

export async function createExportRequest(userId: string) {
  const request = await PrivacyRequest.create({ userId: objectId(userId), type: 'export', status: 'processing' });
  const data = await exportOwnerData(userId);
  await PrivacyRequest.updateOne({ _id: request._id }, { $set: { status: 'completed', completedAt: new Date(), completionEvidence: 'Generated from the current owner-scoped records.' } });
  return { requestId: String(request._id), data };
}

export async function requestDeletion(userId: string) {
  const id = objectId(userId);
  return mongoose.connection.transaction(async session => {
    const existing = await PrivacyRequest.findOne({ userId: id, type: 'deletion', status: { $in: ['requested', 'processing'] } }).session(session);
    if (existing) return existing;
    const user = await User.findOneAndUpdate({ _id: id, accessState: { $nin: ['deleted', 'deletion_pending'] } }, { $set: { accessState: 'deletion_pending', deletionRequestedAt: new Date() }, $inc: { sessionVersion: 1 } }, { returnDocument: 'after', session });
    if (!user) throw new ApiError(409, 'Account deletion is already pending or complete');
    await Session.deleteMany({ userId: id }, { session });
    return PrivacyRequest.create([{ userId: id, type: 'deletion', status: 'requested' }], { session }).then(rows => rows[0]);
  });
}

export async function completeDeletion(requestId: string, actorId: string, retentionDecision: string) {
  const id = objectId(requestId);
  const actor = objectId(actorId);
  return mongoose.connection.transaction(async session => {
    const request = await PrivacyRequest.findOne({ _id: id, type: 'deletion', status: { $in: ['requested', 'processing'] } }).session(session);
    if (!request) throw new ApiError(404, 'Deletion request not found');
    const user = await User.findOneAndUpdate({ _id: request.userId, accessState: 'deletion_pending' }, {
      $set: { name: 'Deleted account', email: `deleted-${String(request.userId)}@eco-coin.invalid`, avatar: '', accessState: 'deleted', anonymizedAt: new Date(), deletionRequestedAt: request.requestedAt },
      $unset: { password: 1, passwordHash: 1, recoveryCodeHash: 1, invitationId: 1, emailVerifiedAt: 1, privacyPolicyVersionAccepted: 1 },
      $inc: { sessionVersion: 1 },
    }, { returnDocument: 'after', session });
    if (!user) throw new ApiError(409, 'Account changed during deletion');
    await Session.deleteMany({ userId: user._id }, { session });
    await Device.updateMany({ userId: user._id }, { $unset: { secretKey: 1, keyProtocolVersion: 1, credentialRotatedAt: 1 } }, { session });
    await WebAuthnCredential.deleteMany({ userId: user._id }, { session });
    await PrivacyRequest.updateOne({ _id: request._id }, { $set: { status: 'completed', completedAt: new Date(), retentionDecision: retentionDecision.trim().slice(0, 1000), completionEvidence: 'Owner-facing identity anonymized; financial, evidence, fulfillment and audit records retained under policy.' } }, { session });
    await recordOperationalAudit({ actorUserId: actor, action: 'privacy_deletion_completed', targetType: 'User', targetId: String(user._id), metadata: { requestId: String(request._id), retentionDecision } }, session);
    return user;
  });
}

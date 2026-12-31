import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import mongoose from 'mongoose';
import connectDB from '@/lib/mongodb';
import { ApiError } from '@/lib/http';
import { limitAuth } from '@/lib/auth-limits';
import EmailVerification from '@/models/EmailVerification';
import Invitation from '@/models/Invitation';
import Session from '@/models/Session';
import User from '@/models/User';
import { accessMode, publicLaunchApproved } from '@/lib/access-policy';
import { hashPassword } from '@/lib/password';

const TOKEN_PATTERN = /^([a-f0-9]{24})\.([a-f0-9]{64})$/;
const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const TOKEN_MAX_ATTEMPTS = 8;
const genericVerificationMessage = 'If the account is eligible, verification instructions will be sent.';
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const tokenParts = (token: string) => {
  const match = TOKEN_PATTERN.exec(token);
  return match ? { recordId: match[1], secret: match[2] } : null;
};
const tokenMatches = (secret: string, digest: string) => /^[a-f0-9]{64}$/.test(digest)
  && timingSafeEqual(Buffer.from(hashToken(secret), 'hex'), Buffer.from(digest, 'hex'));

export type DeliveredMessage = { to: string; subject: string; text: string };
export type IdentityMailer = { send(message: DeliveredMessage): Promise<void> };

export function identityMailerConfigured(): boolean {
  if (process.env.NODE_ENV === 'test' && process.env.ECOCOIN_TEST_EMAIL_DELIVERY === 'capture') return true;
  const endpoint = process.env.ECOCOIN_EMAIL_DELIVERY_URL?.trim();
  const token = process.env.ECOCOIN_EMAIL_DELIVERY_TOKEN?.trim();
  if (!endpoint || !token) return false;
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' || process.env.NODE_ENV !== 'production';
  } catch {
    return false;
  }
}

async function deliver(message: DeliveredMessage): Promise<void> {
  if (process.env.NODE_ENV === 'test' && process.env.ECOCOIN_TEST_EMAIL_DELIVERY === 'capture') {
    const target = globalThis as typeof globalThis & { __ecoCoinTestEmails?: DeliveredMessage[] };
    target.__ecoCoinTestEmails ??= [];
    target.__ecoCoinTestEmails.push(message);
    return;
  }
  const endpoint = process.env.ECOCOIN_EMAIL_DELIVERY_URL?.trim();
  const token = process.env.ECOCOIN_EMAIL_DELIVERY_TOKEN?.trim();
  if (!endpoint || !token) throw new ApiError(503, 'Email delivery is not configured');
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new ApiError(503, 'Email delivery is not configured');
  }
  if (url.protocol !== 'https:' && process.env.NODE_ENV === 'production') {
    throw new ApiError(503, 'Email delivery is not configured');
  }
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(message),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new ApiError(503, 'Email delivery is temporarily unavailable');
  }
  if (!response.ok) throw new ApiError(503, 'Email delivery is temporarily unavailable');
}

export async function createInvitation(input: {
  email: string;
  issuerId: string;
  expiresAt?: Date;
}): Promise<{ expiresAt: Date }> {
  await connectDB();
  const issuer = await User.findById(input.issuerId);
  if (!issuer || !Array.isArray(issuer.roles) || !issuer.roles.includes('access_administrator')
      || issuer.roleGrantSource !== 'reviewed' || issuer.accessState !== 'verified'
      || !(issuer.emailVerifiedAt instanceof Date) || !Number.isFinite(issuer.emailVerifiedAt.getTime())) {
    throw new ApiError(403, 'Reviewed access administrator role required');
  }
  if (!identityMailerConfigured()) throw new ApiError(503, 'Email delivery is not configured');
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(400, 'Invalid email');
  const expiresAt = input.expiresAt ?? new Date(Date.now() + INVITATION_TTL_MS);
  if (!(expiresAt instanceof Date) || expiresAt.getTime() <= Date.now() || expiresAt.getTime() > Date.now() + INVITATION_TTL_MS) {
    throw new ApiError(400, 'Invitation expiry is invalid');
  }

  const secret = randomBytes(32).toString('hex');
  const invitationId = new mongoose.Types.ObjectId();
  const token = `${invitationId}.${secret}`;
  await limitAuth('invitation', email);
  const created = await mongoose.connection.transaction(async (session) => {
    const existingUser = await User.findOne({ email }).session(session);
    if (existingUser && existingUser.accessState !== 'invited') return null;
    let invitedUser = existingUser;
    let previousInvitationId: mongoose.Types.ObjectId | null = null;
    let createdUser = false;
    if (invitedUser) {
      const activeInvitation = await Invitation.findOne({
        invitedUserId: invitedUser._id, consumedAt: null, expiresAt: { $gt: new Date() },
      }).session(session);
      if (activeInvitation) return null;
      previousInvitationId = invitedUser.invitationId ?? null;
      const filter = previousInvitationId
        ? { _id: invitedUser._id, accessState: 'invited' as const, invitationId: previousInvitationId }
        : { _id: invitedUser._id, accessState: 'invited' as const, $or: [{ invitationId: null }, { invitationId: { $exists: false } }] };
      const rotated = await User.updateOne(filter, { $set: { invitationId } }, { session });
      if (rotated.modifiedCount !== 1) return null;
      invitedUser = await User.findById(invitedUser._id).session(session);
      if (!invitedUser) return null;
    } else {
      [invitedUser] = await User.create([{
        name: 'Invited account', email, invitationId,
        roles: [], roleMigrationVersion: 1,
        accessState: 'invited', emailVerifiedAt: null,
      }], { session });
      createdUser = true;
    }
    await Invitation.create([{
      _id: invitationId, tokenHash: hashToken(secret), intendedEmail: email,
      invitedUserId: invitedUser._id, issuerId: issuer._id,
      expiresAt, maxAttempts: TOKEN_MAX_ATTEMPTS,
    }], { session });
    return { createdUser, previousInvitationId, invitedUserId: invitedUser._id };
  });
  if (!created) return { expiresAt };
  const invitation = await Invitation.findById(invitationId);
  if (!invitation) return { expiresAt };
  try {
    await deliver({
      to: email,
      subject: 'Your Eco-Coin invitation',
      text: `Use this single-use invitation token to register: ${token}\nIt expires at ${expiresAt.toISOString()}.`,
    });
    } catch (error) {
    await mongoose.connection.transaction(async (session) => {
      const removed = await Invitation.deleteOne({ _id: invitation._id, consumedAt: null }, { session });
      if (removed.deletedCount === 1) {
        if (created.createdUser) {
          await User.deleteOne({ _id: invitation.invitedUserId, invitationId, email, accessState: 'invited' }, { session });
        } else if (created.previousInvitationId) {
          await User.updateOne({ _id: created.invitedUserId, invitationId, email, accessState: 'invited' }, {
            $set: { invitationId: created.previousInvitationId },
          }, { session });
        } else {
          await User.deleteOne({ _id: created.invitedUserId, invitationId, email, accessState: 'invited' }, { session });
        }
      }
    });
    throw error;
  }
  return { expiresAt };
}

async function createEmailVerification(userId: mongoose.Types.ObjectId, email: string): Promise<void> {
  const secret = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + VERIFICATION_TTL_MS);
  const record = await EmailVerification.create({
    tokenHash: hashToken(secret), userId, email, purpose: 'verify_email', expiresAt,
    maxAttempts: TOKEN_MAX_ATTEMPTS,
  });
  const token = `${record._id.toString()}.${secret}`;
  try {
    await deliver({
      to: email,
      subject: 'Verify your Eco-Coin email',
      text: `Use this single-use verification token: ${token}\nIt expires at ${expiresAt.toISOString()}.`,
    });
  } catch {
    await EmailVerification.deleteOne({ _id: record._id, consumedAt: null });
    return;
  }
  await mongoose.connection.transaction(async (session) => {
    const latest = await EmailVerification.findOne({ userId, purpose: 'verify_email', consumedAt: null, revokedAt: null })
      .sort({ createdAt: -1, _id: -1 }).select('_id').session(session);
    if (latest?._id.equals(record._id)) {
      await EmailVerification.updateMany({
        userId, _id: { $ne: record._id }, purpose: 'verify_email', consumedAt: null, revokedAt: null,
      }, { $set: { revokedAt: new Date() } }, { session });
    } else {
      await EmailVerification.updateOne({ _id: record._id, consumedAt: null, revokedAt: null }, { $set: { revokedAt: new Date() } }, { session });
    }
  });
}

export async function registerWithInvitation(input: {
  name: string;
  email: string;
  password: string;
  invitationToken: string;
  privacyPolicyVersion?: string;
}): Promise<void> {
  if (!identityMailerConfigured()) throw new ApiError(503, 'Email delivery is not configured');
  const email = input.email.trim().toLowerCase();
  const parsedToken = tokenParts(input.invitationToken);
  if (!parsedToken) throw new ApiError(400, 'Invitation is invalid or expired');
  await limitAuth('register', email);
  await limitAuth('invitation', parsedToken.recordId);
  await connectDB();
  await Promise.all([Invitation.init(), EmailVerification.init(), User.init()]);
  let invitationAccepted = false;
  await mongoose.connection.transaction(async (session) => {
    const invitation = await Invitation.findOneAndUpdate({
      _id: parsedToken.recordId, consumedAt: null,
      expiresAt: { $gt: new Date() }, $expr: { $lt: ['$attemptCount', '$maxAttempts'] },
    }, { $inc: { attemptCount: 1 } }, { returnDocument: 'after', session }).select('+tokenHash');
    if (!invitation) throw new ApiError(400, 'Invitation is invalid or expired');
    if (!tokenMatches(parsedToken.secret, invitation.tokenHash) || invitation.intendedEmail !== email) return;
    const passwordHash = await hashPassword(input.password);
    const user = await User.findOneAndUpdate({
      _id: invitation.invitedUserId, invitationId: invitation._id, email, accessState: 'invited', passwordHash: { $exists: false },
    }, {
      $set: {
        name: input.name, passwordHash, roles: [], roleMigrationVersion: 1,
        accessState: 'registered_unverified', emailVerifiedAt: null,
        privacyPolicyVersionAccepted: input.privacyPolicyVersion || null,
      },
      $unset: { invitationId: 1 },
    }, { returnDocument: 'after', session });
    if (!user) return;
    const consumed = await Invitation.updateOne({
      _id: invitation._id, attemptCount: invitation.attemptCount, intendedEmail: email,
      consumedAt: null, expiresAt: { $gt: new Date() },
    }, {
      $set: { consumedAt: new Date(), consumedBy: user._id },
    }, { session });
    if (consumed.modifiedCount !== 1) throw new ApiError(409, 'Invitation changed during registration');
    invitationAccepted = true;
  });
  if (!invitationAccepted) throw new ApiError(400, 'Invitation is invalid or expired');
  // Keep the account and invitation commit independent of the external mail provider.
  // Resend rotates any pending token and sends the latest one through the generic endpoint.
  try {
    await requestEmailVerification(email);
  } catch {
    // Registration is committed. The same generic verification endpoint can be retried.
  }
}

export async function requestEmailVerification(emailInput: string): Promise<void> {
  const email = emailInput.trim().toLowerCase();
  await limitAuth('verify', email);
  await connectDB();
  if (!identityMailerConfigured()) return;
  const user = await User.findOne({ email, accessState: 'registered_unverified' }).select('_id email');
  if (!user) return;
  await createEmailVerification(user._id, user.email);
}

export async function consumeEmailVerification(token: string): Promise<void> {
  const parsedToken = tokenParts(token);
  if (!parsedToken) throw new ApiError(400, 'Verification token is invalid or expired');
  await limitAuth('verify', parsedToken.recordId);
  await connectDB();
  await Promise.all([EmailVerification.init(), User.init()]);
  let verificationAccepted = false;
  await mongoose.connection.transaction(async (session) => {
    const record = await EmailVerification.findOneAndUpdate({
      _id: parsedToken.recordId, purpose: 'verify_email', consumedAt: null, revokedAt: null,
      expiresAt: { $gt: new Date() }, $expr: { $lt: ['$attemptCount', '$maxAttempts'] },
    }, { $inc: { attemptCount: 1 } }, { returnDocument: 'after', session }).select('+tokenHash');
    if (!record) throw new ApiError(400, 'Verification token is invalid or expired');
    if (!tokenMatches(parsedToken.secret, record.tokenHash)) return;
    const changed = await User.updateOne({ _id: record.userId, email: record.email, accessState: 'registered_unverified' }, {
      $set: { accessState: 'verified', emailVerifiedAt: new Date() }, $inc: { sessionVersion: 1 },
    }, { session });
    if (changed.modifiedCount !== 1) throw new ApiError(400, 'Verification token is invalid or expired');
    await Session.deleteMany({ userId: record.userId }, { session });
    const consumed = await EmailVerification.updateOne({ _id: record._id, tokenHash: record.tokenHash, consumedAt: null, revokedAt: null }, {
      $set: { consumedAt: new Date() },
    }, { session });
    if (consumed.modifiedCount !== 1) throw new ApiError(409, 'Verification token was already consumed');
    await EmailVerification.updateMany({
      userId: record.userId, _id: { $ne: record._id }, purpose: 'verify_email', consumedAt: null, revokedAt: null,
    }, { $set: { revokedAt: new Date() } }, { session });
    verificationAccepted = true;
  });
  if (!verificationAccepted) throw new ApiError(400, 'Verification token is invalid or expired');
}

export function registrationMode(): 'private_evaluation' | 'invited_public_pilot' | 'disabled' {
  if (accessMode() === 'private_evaluation') return process.env.ECOCOIN_INVITATION_REGISTRATION === 'disabled' ? 'disabled' : 'private_evaluation';
  if (!publicLaunchApproved() || !identityMailerConfigured()) return 'disabled';
  return process.env.ECOCOIN_INVITATION_REGISTRATION === 'enabled' ? 'invited_public_pilot' : 'disabled';
}

export { genericVerificationMessage };

import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import User, { type IUser } from '@/models/User';
import Session from '@/models/Session';
import { isDeviceCredit, type IDevice } from '@/models/Device';
import { ApiError, objectId, requestOrigin } from '@/lib/http';
import { limitAuth } from '@/lib/auth-limits';
import { hashPassword, verifyPassword } from '@/lib/password';
import {
  accountAccessState,
  accountCanUseValueFlows,
  accountCanRedeemOffers,
  accountCanReportRecycling,
  accountCanRegisterDevices,
  privacyPolicyAccepted,
  accountIsBlocked,
  accessMode,
  hasOperatorRole,
  rolesForUser,
  type OperatorRole,
} from '@/lib/access-policy';
export const SESSION_COOKIE = 'eco_session';
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
export async function requireUser(request: NextRequest): Promise<IUser> {
  requestOrigin(request);
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) throw new ApiError(401, 'Authentication required');
  await connectDB();
  const session = await Session.findOne({ tokenHash: digest(token), expiresAt: { $gt: new Date() } }).select('+mfaVerifiedAt');
  const user = session && await User.findById(session.userId).select('+recoveryCodeHash');
  if (!session || !user || user.sessionVersion !== session.sessionVersion || accountIsBlocked(user)) {
    throw new ApiError(401, 'Authentication required');
  }
  if (accessMode() === 'public_pilot' && hasOperatorRole(user)
      && (!(session.mfaVerifiedAt instanceof Date)
        || Date.now() - session.mfaVerifiedAt.getTime() < 0
        || Date.now() - session.mfaVerifiedAt.getTime() > 12 * 60 * 60 * 1000)) {
    throw new ApiError(403, 'Recent administrator MFA is required');
  }
  return user;
}
export async function requireRole(request: NextRequest, role: OperatorRole): Promise<IUser> {
  const user = await requireUser(request);
  if (!rolesForUser(user).includes(role)) {
    throw new ApiError(403, 'This operator role is not authorized');
  }
  await requireCurrentOperatorSession(request, user);
  return user;
}
export async function requireAnyRole(request: NextRequest, allowed: readonly OperatorRole[]): Promise<IUser> {
  const user = await requireUser(request);
  if (!rolesForUser(user).some((role) => allowed.includes(role))) {
    throw new ApiError(403, 'This operator role is not authorized');
  }
  await requireCurrentOperatorSession(request, user);
  return user;
}
async function requireCurrentOperatorSession(request: NextRequest, user: IUser): Promise<void> {
  const sessionToken = request.cookies.get(SESSION_COOKIE)?.value;
  if (!sessionToken) throw new ApiError(401, 'Authentication required');
  const session = await Session.findOne({
    tokenHash: digest(sessionToken),
    expiresAt: { $gt: new Date() },
  }).select('+mfaVerifiedAt');
  if (!session || session.sessionVersion !== user.sessionVersion || String(session.userId) !== String(user._id)) {
    throw new ApiError(401, 'Authentication required');
  }
  if (accessMode() === 'public_pilot' && (!(session.mfaVerifiedAt instanceof Date)
      || Date.now() - session.mfaVerifiedAt.getTime() < 0
      || Date.now() - session.mfaVerifiedAt.getTime() > 12 * 60 * 60 * 1000)) {
    throw new ApiError(403, 'Recent administrator MFA is required');
  }
}
export async function requireOwner(request: NextRequest): Promise<IUser> {
  const user = await requireUser(request);
  if (hasOperatorRole(user)) throw new ApiError(403, 'Owner access required');
  return user;
}
export async function requireValueFlowOwner(request: NextRequest): Promise<IUser> {
  const user = await requireOwner(request);
  if (!accountCanUseValueFlows(user)) throw new ApiError(403, 'Value-bearing features are unavailable for this account in the current pilot');
  return user;
}
export async function requirePendingMfaUser(request: NextRequest): Promise<IUser> {
  requestOrigin(request);
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) throw new ApiError(401, 'Authentication required');
  await connectDB();
  const session = await Session.findOne({ tokenHash: digest(token), expiresAt: { $gt: new Date() } }).select('+mfaVerifiedAt');
  const user = session && await User.findById(session.userId).select('+recoveryCodeHash');
  if (!session || !user || session.mfaVerifiedAt || user.sessionVersion !== session.sessionVersion || !hasOperatorRole(user) || accountIsBlocked(user)) {
    throw new ApiError(401, 'Authentication required');
  }
  return user;
}
export async function requireOfferOwner(request: NextRequest): Promise<IUser> {
  const user = await requireOwner(request);
  if (!accountCanRedeemOffers(user)) throw new ApiError(403, 'Offer redemption is unavailable for this account in the current pilot');
  return user;
}
export async function requireAccessAdministrator(request: NextRequest): Promise<IUser> {
  return requireRole(request, 'access_administrator');
}
export async function requireAdmin(request: NextRequest): Promise<IUser> {
  // Compatibility for old private-evaluation callers only. Public routes must use requireRole.
  if (accessMode() === 'public_pilot') throw new ApiError(403, 'An explicit operator role is required');
  return requireAnyRole(request, ['catalog_operator', 'retirement_operator', 'ledger_auditor']);
}
export function publicUser(user: IUser) {
  const roles = rolesForUser(user);
  const operator = roles.length > 0;
  return { _id: String(user._id), name: user.name, email: user.email, avatar: user.avatar,
    workspace: operator ? 'operator' as const : 'account' as const,
    roles,
    accessState: accountAccessState(user),
    emailVerifiedAt: user.emailVerifiedAt ?? null,
    canUseValueFlows: accountCanUseValueFlows(user),
    canRedeemOffers: accountCanRedeemOffers(user),
    canReportRecycling: accountCanReportRecycling(user),
    canRegisterDevices: accountCanRegisterDevices(user),
    privacyPolicyAccepted: privacyPolicyAccepted(user),
    recovery: operator ? 'unavailable' : user.recoveryCodeHash ? 'enabled' : 'off',
    totalEcoCoins: accessMode() === 'public_pilot' ? user.publicEcoCoins ?? 0 : user.totalEcoCoins,
    devicesOwned: user.devicesOwned,
    devicesRecycled: user.devicesRecycled, co2Saved: user.co2Saved,
    createdAt: user.createdAt, updatedAt: user.updatedAt };
}
export function publicDevice(device: IDevice) {
  return { _id: String(device._id), userId: String(device.userId), name: device.name, type: device.type,
    health: device.health, eolPrediction: device.eolPrediction,
    ecoCoins: accessMode() === 'public_pilot' ? null : isDeviceCredit(device.ecoCoins) ? device.ecoCoins : null, status: device.status,
    lastCheck: device.lastCheck, measurementsReportedAt: device.measurementsReportedAt,
    batteryHealth: device.batteryHealth, performanceScore: device.performanceScore,
    isRecycled: device.isRecycled, recycledAt: device.recycledAt, createdAt: device.createdAt, updatedAt: device.updatedAt };
}
export async function verifyUserPassword(user: IUser, password: string): Promise<boolean> {
  if (user.passwordHash) return verifyPassword(password, user.passwordHash);
  if (typeof user.password !== 'string') return false;
  const actual = createHash('sha256').update(password).digest();
  const expected = createHash('sha256').update(user.password).digest();
  if (!timingSafeEqual(actual, expected)) return false;
  const passwordHash = await hashPassword(password);
  const migrated = await User.updateOne({ _id: user._id, password: user.password, passwordHash: { $exists: false } }, { $set: { passwordHash }, $unset: { password: 1 } });
  if (migrated.modifiedCount === 1) return true;
  const current = await User.findById(user._id).select('+passwordHash');
  return !!current?.passwordHash && verifyPassword(password, current.passwordHash);
}
export function assertExpectedOwner(user: IUser, expectedOwnerId: unknown) {
  if (objectId(expectedOwnerId).toLowerCase() !== String(user._id)) throw new ApiError(409, 'Account changed. Sign in to the original account and try again.');
}
export async function confirmPassword(owner: IUser, password: unknown) {
  if (typeof password !== 'string' || !password || password.length > 1024) throw new ApiError(400, 'Current password required');
  await limitAuth('confirm', String(owner._id));
  const user = await User.findById(owner._id).select('+password +passwordHash');
  if (!user || user.sessionVersion !== owner.sessionVersion || !await verifyUserPassword(user, password)) throw new ApiError(401, 'Check your current password and sign in again if needed.');
}
export async function issueSession(user: IUser, response: NextResponse, options: { allowPendingOperatorMfa?: boolean } = {}): Promise<void> {
  await connectDB();
  if (accountIsBlocked(user)) throw new ApiError(403, 'Account access is unavailable');
  if (accessMode() === 'public_pilot' && hasOperatorRole(user) && !options.allowPendingOperatorMfa) {
    throw new ApiError(403, 'Administrator MFA enrollment is required before operator sign-in');
  }
  const token = randomBytes(32).toString('hex');
  const ttl = options.allowPendingOperatorMfa ? 5 * 60 : SESSION_TTL_SECONDS;
  const expiresAt = new Date(Date.now() + ttl * 1000);
  // Use the version that was authenticated, even if another login or reset has since finished.
  await Session.create({ userId: user._id, sessionVersion: user.sessionVersion, tokenHash: digest(token), expiresAt, mfaVerifiedAt: null });
  response.cookies.set(SESSION_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge: ttl, expires: expiresAt });
  response.headers.set('Cache-Control', 'no-store');
}
export async function revokeSession(request: NextRequest, response: NextResponse): Promise<void> {
  await connectDB();
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (token) await Session.deleteOne({ tokenHash: digest(token) });
  clearSessionCookie(response);
}
export function clearSessionCookie(response: NextResponse) {
  response.cookies.set(SESSION_COOKIE, '', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge: 0 });
}
export function assertOwnerQuery(request: NextRequest, user: IUser): void {
  const supplied = request.nextUrl.searchParams.get('userId');
  if (supplied && supplied !== String(user._id)) throw new ApiError(403, 'Owner access required');
}

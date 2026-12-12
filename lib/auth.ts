import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import User, { type IUser } from '@/models/User';
import Session from '@/models/Session';
import type { IDevice } from '@/models/Device';
import { ApiError } from '@/lib/http';
import { hashPassword, verifyPassword } from '@/lib/password';
export const SESSION_COOKIE = 'eco_session';
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
export async function requireUser(request: NextRequest): Promise<IUser> {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) throw new ApiError(401, 'Authentication required');
  await connectDB();
  const session = await Session.findOne({ tokenHash: digest(token), expiresAt: { $gt: new Date() } });
  const user = session && await User.findById(session.userId);
  if (!user) throw new ApiError(401, 'Authentication required');
  return user;
}
export async function requireAdmin(request: NextRequest): Promise<IUser> {
  const user = await requireUser(request);
  if (!user.isAdmin) throw new ApiError(403, 'Administrator required');
  return user;
}
export function publicUser(user: IUser) {
  return { _id: String(user._id), name: user.name, email: user.email, avatar: user.avatar,
    totalEcoCoins: user.totalEcoCoins, devicesOwned: user.devicesOwned,
    devicesRecycled: user.devicesRecycled, co2Saved: user.co2Saved,
    createdAt: user.createdAt, updatedAt: user.updatedAt };
}
export function publicDevice(device: IDevice) {
  return { _id: String(device._id), userId: String(device.userId), name: device.name, type: device.type,
    health: device.health, eolPrediction: device.eolPrediction, ecoCoins: device.ecoCoins, status: device.status,
    lastCheck: device.lastCheck, batteryHealth: device.batteryHealth, performanceScore: device.performanceScore,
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
export async function issueSession(userId: string, response: NextResponse): Promise<void> {
  await connectDB();
  const token = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
  await Session.create({ userId, tokenHash: digest(token), expiresAt });
  response.cookies.set(SESSION_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge: SESSION_TTL_SECONDS, expires: expiresAt });
  response.headers.set('Cache-Control', 'no-store');
}
export async function revokeSession(request: NextRequest, response: NextResponse): Promise<void> {
  await connectDB();
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (token) await Session.deleteOne({ tokenHash: digest(token) });
  response.cookies.set(SESSION_COOKIE, '', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge: 0 });
}
export function assertOwnerQuery(request: NextRequest, user: IUser): void {
  const supplied = request.nextUrl.searchParams.get('userId');
  if (supplied && supplied !== String(user._id)) throw new ApiError(403, 'Owner access required');
}

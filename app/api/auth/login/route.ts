import { NextResponse } from 'next/server';
import { limitAuth } from '@/lib/auth-limits';
import User from '@/models/User';
import { issueSession, publicUser, verifyUserPassword } from '@/lib/auth';
import { ApiError, apiRoute, assertSameOrigin, parseBody, text, onlyFields } from '@/lib/http';
import { accountIsBlocked } from '@/lib/access-policy';
import { accessMode, hasOperatorRole } from '@/lib/access-policy';
import WebAuthnCredential from '@/models/WebAuthnCredential';
import MfaEnrollmentGrant from '@/models/MfaEnrollmentGrant';

export const POST = apiRoute('/api/auth/login', async request => {
  assertSameOrigin(request);
  const body = await parseBody(request);
  onlyFields(body, ['email', 'password']);
  const email = text(body.email, 'Email').toLowerCase();
  if (typeof body.password !== 'string' || !body.password || body.password.length > 1024) throw new ApiError(400, 'Password is required');
  await limitAuth('login', email);
  const user = await User.findOne({ email }).select('+password +passwordHash +recoveryCodeHash');
  if (!user || !await verifyUserPassword(user, body.password) || accountIsBlocked(user)) {
    throw new ApiError(401, 'Invalid email or password');
  }
  const operator = hasOperatorRole(user);
  const mfaEnrolled = operator && await WebAuthnCredential.exists({ userId: user._id, revokedAt: null });
  const bootstrapGrant = operator && !mfaEnrolled && await MfaEnrollmentGrant.exists({ userId: user._id, consumedAt: null, expiresAt: { $gt: new Date() } });
  const pendingOperatorMfa = operator && (accessMode() === 'public_pilot' || Boolean(bootstrapGrant));
  const response = NextResponse.json({ success: true, data: { ...publicUser(user), ...(pendingOperatorMfa ? { mfaRequired: true, mfaEnrolled: Boolean(mfaEnrolled) } : {}) }, message: pendingOperatorMfa ? 'MFA verification is required.' : 'Login successful!' });
  await issueSession(user, response, { allowPendingOperatorMfa: pendingOperatorMfa });
  return response;
});

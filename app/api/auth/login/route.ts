import { NextResponse } from 'next/server';
import { limitAuth } from '@/lib/auth-limits';
import User from '@/models/User';
import { issueSession, publicUser, verifyUserPassword } from '@/lib/auth';
import { ApiError, apiRoute, assertSameOrigin, parseBody, text, onlyFields } from '@/lib/http';
import { accountIsBlocked } from '@/lib/access-policy';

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
  const response = NextResponse.json({ success: true, data: publicUser(user), message: 'Login successful!' });
  await issueSession(user, response);
  return response;
});

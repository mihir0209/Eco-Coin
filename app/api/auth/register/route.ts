import { NextResponse } from 'next/server';
import { limitAuth } from '@/lib/auth-limits';
import User from '@/models/User';
import { issueSession, publicUser } from '@/lib/auth';
import { ApiError, apiRoute, assertSameOrigin, parseBody, text, onlyFields } from '@/lib/http';
import { registrationMode, registerWithInvitation } from '@/lib/identity';

export const POST = apiRoute('/api/auth/register', async request => {
  assertSameOrigin(request);
  const mode = registrationMode();
  if (mode === 'disabled') throw new ApiError(503, 'Invitation registration is unavailable until an email-delivery service is configured.');
  const body = await parseBody(request);
  onlyFields(body, ['name', 'email', 'password', 'invitationToken']);
  const name = text(body.name, 'Name');
  const email = text(body.email, 'Email').toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(400, 'Invalid email');
  if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 1024) throw new ApiError(400, 'Password must be 8 to 1024 characters');
  if (mode === 'invited_public_pilot') {
    if (typeof body.invitationToken !== 'string') throw new ApiError(400, 'Invitation is invalid or expired');
    await registerWithInvitation({ name, email, password: body.password, invitationToken: body.invitationToken });
    return NextResponse.json({ success: true, data: { registrationPending: true }, message: 'If the invitation is eligible, verification instructions will be sent.' }, { headers: { 'Cache-Control': 'no-store' } });
  }
  await limitAuth('register', email);
  if (await User.exists({ email })) throw new ApiError(400, 'User with this email already exists');
  const user = await User.create({ name, email, password: body.password,
    accessState: 'verified', emailVerifiedAt: new Date(), roleGrantSource: undefined });
  const response = NextResponse.json({ success: true, data: publicUser(user), message: 'Account created successfully!' }, { status: 201 });
  await issueSession(user, response);
  return response;
});

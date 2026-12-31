import { NextResponse } from 'next/server';
import { limitAuth } from '@/lib/auth-limits';
import User from '@/models/User';
import { issueSession, publicUser } from '@/lib/auth';
import { ApiError, apiRoute, assertSameOrigin, parseBody, text, onlyFields } from '@/lib/http';
import { registrationMode, registerWithInvitation } from '@/lib/identity';
import { privacyPolicyVersion } from '@/lib/access-policy';

export const POST = apiRoute('/api/auth/register', async request => {
  assertSameOrigin(request);
  const mode = registrationMode();
  if (mode === 'disabled') throw new ApiError(503, 'Registration is not open.');
  const body = await parseBody(request);
  onlyFields(body, ['name', 'email', 'password', 'invitationToken', 'privacyPolicyVersion', 'privacyAccepted']);
  const name = text(body.name, 'Name');
  const email = text(body.email, 'Email').toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(400, 'Invalid email');
  if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 1024) throw new ApiError(400, 'Password must be 8 to 1024 characters');
  const privacyAcceptanceRequired = process.env.ECOCOIN_REGISTRATION_PRIVACY_ACCEPTANCE === 'required' || mode === 'invited_public_pilot';
  if (privacyAcceptanceRequired && (body.privacyAccepted !== true || body.privacyPolicyVersion !== privacyPolicyVersion())) {
    throw new ApiError(400, 'Accept the current privacy policy before registering');
  }
  if (mode === 'invited_public_pilot') {
    if (typeof body.invitationToken !== 'string') throw new ApiError(400, 'Invitation is invalid or expired');
    await registerWithInvitation({ name, email, password: body.password, invitationToken: body.invitationToken, privacyPolicyVersion: typeof body.privacyPolicyVersion === 'string' ? body.privacyPolicyVersion : undefined });
    return NextResponse.json({ success: true, data: { registrationPending: true }, message: 'If the invitation is eligible, verification instructions will be sent.' }, { headers: { 'Cache-Control': 'no-store' } });
  }
  await limitAuth('register', email);
  if (await User.exists({ email })) throw new ApiError(400, 'User with this email already exists');
  const user = await User.create({ name, email, password: body.password,
    accessState: 'verified', emailVerifiedAt: new Date(), privacyPolicyVersionAccepted: typeof body.privacyPolicyVersion === 'string' ? body.privacyPolicyVersion : null, roleGrantSource: undefined });
  const response = NextResponse.json({ success: true, data: publicUser(user), message: 'Account created successfully!' }, { status: 201 });
  await issueSession(user, response);
  return response;
});

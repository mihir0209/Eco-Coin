import { NextResponse } from 'next/server';
import { requirePendingMfaUser, SESSION_COOKIE } from '@/lib/auth';
import { beginMfaRegistration } from '@/lib/webauthn';
import { ApiError, apiRoute, assertSameOrigin, parseBody, onlyFields, text } from '@/lib/http';
import { createHash } from 'node:crypto';

export const POST = apiRoute('/api/auth/mfa/register-options', async request => {
  assertSameOrigin(request);
  const user = await requirePendingMfaUser(request);
  const body = await parseBody(request);
  onlyFields(body, ['enrollmentToken']);
  const enrollmentToken = text(body.enrollmentToken, 'Enrollment grant', 64);
  if (!/^[a-f0-9]{64}$/.test(enrollmentToken)) throw new ApiError(400, 'Invalid enrollment grant');
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token) throw new Error('Authentication required');
  return NextResponse.json({ success: true, data: await beginMfaRegistration(String(user._id), createHash('sha256').update(token).digest('hex'), enrollmentToken) }, { headers: { 'Cache-Control': 'no-store' } });
});

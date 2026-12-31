import { NextResponse } from 'next/server';
import { requirePendingMfaUser } from '@/lib/auth';
import { finishMfaRegistration } from '@/lib/webauthn';
import { ApiError, apiRoute, assertSameOrigin, parseBody, text } from '@/lib/http';
import { SESSION_COOKIE } from '@/lib/auth';
import { createHash } from 'node:crypto';

export const POST = apiRoute('/api/auth/mfa/register', async request => {
  assertSameOrigin(request);
  const user = await requirePendingMfaUser(request);
  const body = await parseBody(request, 64 * 1024);
  if (body.name !== undefined && typeof body.name !== 'string') throw new ApiError(400, 'Invalid authenticator name');
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token) throw new Error('Authentication required');
  return NextResponse.json({ success: true, data: await finishMfaRegistration(String(user._id), createHash('sha256').update(token).digest('hex'), body.response as never, text(body.name, 'Authenticator name', 120)) }, { headers: { 'Cache-Control': 'no-store' } });
});

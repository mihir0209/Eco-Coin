import { NextResponse } from 'next/server';
import { requirePendingMfaUser, SESSION_COOKIE } from '@/lib/auth';
import { finishMfaAuthentication } from '@/lib/webauthn';
import { apiRoute, assertSameOrigin, parseBody } from '@/lib/http';
import { createHash } from 'node:crypto';

export const POST = apiRoute('/api/auth/mfa/authenticate', async request => {
  assertSameOrigin(request);
  const user = await requirePendingMfaUser(request);
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token) throw new Error('Authentication required');
  const sessionTokenHash = createHash('sha256').update(token).digest('hex');
  const body = await parseBody(request, 64 * 1024);
  const result = await finishMfaAuthentication(String(user._id), sessionTokenHash, body.response as never);
  const response = NextResponse.json({ success: true, data: { verified: result.verified } }, { headers: { 'Cache-Control': 'no-store' } });
  const expiresAt = new Date(result.expiresAt);
  response.cookies.set(SESSION_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge: Math.floor((expiresAt.getTime() - Date.now()) / 1000), expires: expiresAt });
  return response;
});

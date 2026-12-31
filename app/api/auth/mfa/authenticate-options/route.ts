import { NextResponse } from 'next/server';
import { requirePendingMfaUser, SESSION_COOKIE } from '@/lib/auth';
import { beginMfaAuthentication } from '@/lib/webauthn';
import { apiRoute, assertSameOrigin } from '@/lib/http';
import { createHash } from 'node:crypto';

export const POST = apiRoute('/api/auth/mfa/authenticate-options', async request => {
  assertSameOrigin(request);
  const user = await requirePendingMfaUser(request);
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token) throw new Error('Authentication required');
  const sessionTokenHash = createHash('sha256').update(token).digest('hex');
  return NextResponse.json({ success: true, data: await beginMfaAuthentication(String(user._id), sessionTokenHash) }, { headers: { 'Cache-Control': 'no-store' } });
});

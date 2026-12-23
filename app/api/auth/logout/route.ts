import { NextResponse } from 'next/server';
import { revokeSession } from '@/lib/auth';
import { apiRoute, assertSameOrigin } from '@/lib/http';

export const POST = apiRoute('/api/auth/logout', async request => {
  assertSameOrigin(request);
  const response = NextResponse.json({ success: true, data: {} }, { headers: { 'Cache-Control': 'no-store' } });
  await revokeSession(request, response);
  return response;
});

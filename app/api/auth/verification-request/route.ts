import { NextResponse } from 'next/server';
import { apiRoute, assertSameOrigin, onlyFields, parseBody, text } from '@/lib/http';
import { genericVerificationMessage, requestEmailVerification } from '@/lib/identity';

export const POST = apiRoute('/api/auth/verification-request', async (request) => {
  assertSameOrigin(request);
  const body = await parseBody(request);
  onlyFields(body, ['email']);
  const email = text(body.email, 'Email').toLowerCase();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    await requestEmailVerification(email);
  }
  return NextResponse.json({ success: true, data: {}, message: genericVerificationMessage }, {
    headers: { 'Cache-Control': 'no-store' },
  });
});

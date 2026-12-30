import { NextResponse } from 'next/server';
import { apiRoute, assertSameOrigin, onlyFields, parseBody, text } from '@/lib/http';
import { consumeEmailVerification } from '@/lib/identity';

export const POST = apiRoute('/api/auth/verify-email', async (request) => {
  assertSameOrigin(request);
  const body = await parseBody(request);
  onlyFields(body, ['token']);
  await consumeEmailVerification(text(body.token, 'Verification token'));
  return NextResponse.json({ success: true, data: {}, message: 'Email verified. Please sign in again.' }, {
    headers: { 'Cache-Control': 'no-store' },
  });
});

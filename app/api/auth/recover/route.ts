import { NextResponse } from 'next/server';
import { recoverAccount } from '@/lib/account';
import { limitAuth } from '@/lib/auth-limits';
import { ApiError, apiRoute, assertSameOrigin, onlyFields, parseBody, text } from '@/lib/http';

export const POST = apiRoute('/api/auth/recover', async request => {
  assertSameOrigin(request);
  const body = await parseBody(request);
  onlyFields(body, ['email', 'code', 'password']);
  const email = text(body.email, 'Email').toLowerCase();
  const code = text(body.code, 'Recovery code').replace(/[\s-]/g, '').toLowerCase();
  if (!/^[0-9a-f]{48}$/.test(code)) throw new ApiError(400, 'Enter all 48 characters of your saved code.');
  if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 1024) throw new ApiError(400, 'Password must be 8 to 1024 characters');
  await limitAuth('recover', email);
  await recoverAccount(email, code, body.password);
  return NextResponse.json({ success: true, data: {} }, { headers: { 'Cache-Control': 'no-store' } });
});

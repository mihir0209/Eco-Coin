import { NextResponse } from 'next/server';
import { assertExpectedOwner, clearSessionCookie, confirmPassword, requireOwner } from '@/lib/auth';
import { signOutEverywhere, updateRecoveryCode } from '@/lib/account';
import { ApiError, apiRoute, assertSameOrigin, onlyFields, parseBody } from '@/lib/http';

export const POST = apiRoute('/api/auth/account', async request => {
  assertSameOrigin(request);
  const user = await requireOwner(request);
  const body = await parseBody(request);
  onlyFields(body, ['action', 'expectedOwnerId', 'password']);
  assertExpectedOwner(user, body.expectedOwnerId);
  const { action } = body;
  if (action !== 'create-code' && action !== 'remove-code' && action !== 'sign-out-all') throw new ApiError(400, 'Unknown account action');
  await confirmPassword(user, body.password);
  const headers = { 'Cache-Control': 'no-store' };
  if (action === 'sign-out-all') {
    await signOutEverywhere(user);
    const response = NextResponse.json({ success: true, data: {} }, { headers });
    clearSessionCookie(response);
    return response;
  }
  const data = await updateRecoveryCode(user, action === 'create-code');
  return NextResponse.json({ success: true, data }, { headers });
});

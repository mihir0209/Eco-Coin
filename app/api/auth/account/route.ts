import { NextResponse } from 'next/server';
import { assertExpectedOwner, clearSessionCookie, confirmPassword, requireOwner } from '@/lib/auth';
import { signOutEverywhere, updateRecoveryCode } from '@/lib/account';
import { ApiError, apiRoute, assertSameOrigin, onlyFields, parseBody } from '@/lib/http';
import User from '@/models/User';
import { privacyPolicyVersion } from '@/lib/access-policy';

export const POST = apiRoute('/api/auth/account', async request => {
  assertSameOrigin(request);
  const user = await requireOwner(request);
  const body = await parseBody(request);
  onlyFields(body, ['action', 'expectedOwnerId', 'password', 'privacyPolicyVersion']);
  assertExpectedOwner(user, body.expectedOwnerId);
  const { action } = body;
  if (action === 'accept-privacy') {
    if (body.privacyPolicyVersion !== privacyPolicyVersion()) throw new ApiError(409, 'The privacy policy version changed. Review it again.');
    const updated = await User.findOneAndUpdate({ _id: user._id, sessionVersion: user.sessionVersion }, { $set: { privacyPolicyVersionAccepted: privacyPolicyVersion() } }, { returnDocument: 'after' }).select('+recoveryCodeHash');
    if (!updated) throw new ApiError(409, 'Account changed while saving policy acceptance');
    return NextResponse.json({ success: true, data: { privacyPolicyAccepted: true } }, { headers: { 'Cache-Control': 'no-store' } });
  }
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

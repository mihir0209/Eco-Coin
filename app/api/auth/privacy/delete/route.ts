import { NextResponse } from 'next/server';
import { clearSessionCookie, requireOwner, confirmPassword } from '@/lib/auth';
import { requestDeletion } from '@/lib/privacy';
import { apiRoute, assertSameOrigin, onlyFields, parseBody, text } from '@/lib/http';

export const POST = apiRoute('/api/auth/privacy/delete', async request => {
  assertSameOrigin(request);
  const user = await requireOwner(request);
  const body = await parseBody(request);
  onlyFields(body, ['password']);
  await confirmPassword(user, text(body.password, 'Password', 1024));
  const result = await requestDeletion(String(user._id));
  const response = NextResponse.json({ success: true, data: { requestId: String(result._id), status: result.status }, message: 'Deletion request received. Retained ledger, evidence and audit records are handled under the retention policy.' }, { status: 202, headers: { 'Cache-Control': 'no-store' } });
  clearSessionCookie(response);
  return response;
});

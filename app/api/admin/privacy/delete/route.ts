import { NextResponse } from 'next/server';
import { requireAccessAdministrator } from '@/lib/auth';
import { completeDeletion } from '@/lib/privacy';
import { apiRoute, assertSameOrigin, onlyFields, objectId, parseBody, text } from '@/lib/http';

export const POST = apiRoute('/api/admin/privacy/delete', async request => {
  assertSameOrigin(request);
  const administrator = await requireAccessAdministrator(request);
  const body = await parseBody(request);
  onlyFields(body, ['requestId', 'retentionDecision']);
  const user = await completeDeletion(objectId(body.requestId), String(administrator._id), text(body.retentionDecision, 'Retention decision', 1000));
  return NextResponse.json({ success: true, data: { userId: String(user._id), status: user.accessState } }, { headers: { 'Cache-Control': 'no-store' } });
});

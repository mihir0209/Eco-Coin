import { NextResponse } from 'next/server';
import { requireAccessAdministrator } from '@/lib/auth';
import { apiRoute, assertSameOrigin, onlyFields, parseBody, text } from '@/lib/http';
import { createInvitation } from '@/lib/identity';

export const POST = apiRoute('/api/admin/invitations', async (request) => {
  assertSameOrigin(request);
  const administrator = await requireAccessAdministrator(request);
  const body = await parseBody(request);
  onlyFields(body, ['email']);
  const email = text(body.email, 'Email').toLowerCase();
  const result = await createInvitation({ email, issuerId: String(administrator._id) });
  return NextResponse.json({ success: true, data: result, message: 'If eligible, the invitation was sent.' }, {
    status: 202,
    headers: { 'Cache-Control': 'no-store' },
  });
});

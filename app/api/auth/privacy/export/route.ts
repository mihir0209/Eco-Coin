import { NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth';
import { createExportRequest } from '@/lib/privacy';
import { apiRoute, assertSameOrigin } from '@/lib/http';

export const POST = apiRoute('/api/auth/privacy/export', async request => {
  assertSameOrigin(request);
  const user = await requireOwner(request);
  const result = await createExportRequest(String(user._id));
  return NextResponse.json({ success: true, data: result }, { headers: { 'Cache-Control': 'no-store' } });
});

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin, confirmPassword } from '@/lib/auth';
import { ApiError, apiRoute, assertSameOrigin, parseBody } from '@/lib/http';
import { RETIRED_RESOURCES, dispositionSchema, disposeRetiredRecord, listRetiredRecords } from '@/lib/retirement';

export const GET = apiRoute('/api/admin/retirement', async request => {
  await requireAdmin(request);
  const resource = request.nextUrl.searchParams.get('resource');
  const data = resource ? await listRetiredRecords(resource, request.nextUrl.searchParams.get('after') || undefined) : { resources: RETIRED_RESOURCES };
  return NextResponse.json({ success: true, data }, { headers: { 'Cache-Control': 'no-store' } });
});

const requestSchema = dispositionSchema.extend({ password: z.string().min(1).max(1024) }).strict();
export const POST = apiRoute('/api/admin/retirement', async request => {
  assertSameOrigin(request);
  const administrator = await requireAdmin(request);
  const parsed = requestSchema.safeParse(await parseBody(request, 96 * 1024));
  if (!parsed.success) throw new ApiError(400, 'Invalid disposition request');
  const { password, ...input } = parsed.data;
  await confirmPassword(administrator, password);
  const data = await disposeRetiredRecord(input, String(administrator._id));
  return NextResponse.json({ success: true, data }, { headers: { 'Cache-Control': 'no-store' } });
});

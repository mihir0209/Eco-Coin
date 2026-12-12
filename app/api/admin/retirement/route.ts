import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin, verifyUserPassword } from '@/lib/auth';
import { ApiError, apiError, assertSameOrigin, parseBody } from '@/lib/http';
import { RETIRED_RESOURCES, dispositionSchema, disposeRetiredRecord, listRetiredRecords } from '@/lib/retirement';
import User from '@/models/User';

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    const resource = request.nextUrl.searchParams.get('resource');
    const data = resource ? await listRetiredRecords(resource, request.nextUrl.searchParams.get('after') || undefined) : { resources: RETIRED_RESOURCES };
    return NextResponse.json({ success: true, data }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return apiError(error); }
}

const requestSchema = dispositionSchema.extend({ password: z.string().min(1).max(1024) }).strict();
export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const administrator = await requireAdmin(request);
    const parsed = requestSchema.safeParse(await parseBody(request));
    if (!parsed.success) throw new ApiError(400, 'Invalid disposition request');
    const { password, ...input } = parsed.data;
    const credential = await User.findById(administrator._id).select('+password +passwordHash');
    if (!credential || !await verifyUserPassword(credential, password)) throw new ApiError(401, 'Reauthentication required');
    const data = await disposeRetiredRecord(input, String(administrator._id));
    return NextResponse.json({ success: true, data }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return apiError(error); }
}

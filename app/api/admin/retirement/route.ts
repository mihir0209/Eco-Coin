import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireRole, confirmPassword } from '@/lib/auth';
import { ApiError, apiRoute, assertSameOrigin, parseBody } from '@/lib/http';
import { RETIRED_RESOURCES, dispositionSchema, disposeRetiredRecord, listRetiredRecords, resolveRetiredPayouts } from '@/lib/retirement';

export const GET = apiRoute('/api/admin/retirement', async request => {
  await requireRole(request, 'retirement_operator');
  const resource = request.nextUrl.searchParams.get('resource');
  if ([...request.nextUrl.searchParams.keys()].some(key => key !== 'resource' && key !== 'after')) throw new ApiError(400, 'Unsupported historical-record filter');
  if (resource && !(RETIRED_RESOURCES as readonly string[]).includes(resource)) throw new ApiError(400, 'Unknown retired resource');
  if (request.nextUrl.searchParams.has('after') && !resource) throw new ApiError(400, 'A resource is required for historical-record pagination');
  const data = resource ? await listRetiredRecords(resource, request.nextUrl.searchParams.get('after') || undefined) : { resources: RETIRED_RESOURCES };
  return NextResponse.json({ success: true, data }, { headers: { 'Cache-Control': 'no-store' } });
});

const requestSchema = dispositionSchema.omit({ payouts: true }).extend({
  payouts: z.array(z.object({ reference: z.string().regex(/^[A-Za-z0-9_-]{32}$/), amount: z.number().finite().positive().max(1e10) }).strict()).max(40),
  password: z.string().min(1).max(1024),
}).strict();
export const POST = apiRoute('/api/admin/retirement', async request => {
  assertSameOrigin(request);
  const administrator = await requireRole(request, 'retirement_operator');
  const parsed = requestSchema.safeParse(await parseBody(request, 96 * 1024));
  if (!parsed.success) throw new ApiError(400, 'Invalid disposition request');
  const { password, payouts: requestedPayouts, ...input } = parsed.data;
  await confirmPassword(administrator, password);
  const payouts = await resolveRetiredPayouts(input.resource, input.recordId, input.snapshotHash, requestedPayouts);
  const dispositionInput = dispositionSchema.parse({ ...input, payouts });
  const result = await disposeRetiredRecord(dispositionInput, String(administrator._id));
  const data = {
    idempotent: result.idempotent,
    disposition: {
      settledAt: result.disposition.settledAt.toISOString(),
      payoutCount: result.disposition.payouts.length,
      totalAmount: result.disposition.payouts.reduce((sum, payout) => sum + payout.amount, 0),
    },
  };
  return NextResponse.json({ success: true, data }, { headers: { 'Cache-Control': 'no-store' } });
});

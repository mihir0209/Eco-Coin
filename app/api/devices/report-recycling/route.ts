import { NextResponse } from 'next/server';
import { publicDevice, requireOwner } from '@/lib/auth';
import { accountCanReportRecycling } from '@/lib/access-policy';
import { createOwnerReport } from '@/lib/evidence';
import { ApiError, apiRoute, assertSameOrigin, objectId, onlyFields, parseBody } from '@/lib/http';

export const POST = apiRoute('/api/devices/report-recycling', async request => {
  assertSameOrigin(request);
  const owner = await requireOwner(request);
  if (!accountCanReportRecycling(owner)) throw new ApiError(403, 'Verify email before reporting recycling');
  const body = await parseBody(request);
  onlyFields(body, ['deviceId', 'idempotencyKey']);
  if (typeof body.idempotencyKey !== 'string') throw new ApiError(400, 'Invalid idempotency key');
  const result = await createOwnerReport({ deviceId: objectId(body.deviceId), ownerId: String(owner._id), idempotencyKey: body.idempotencyKey });
  return NextResponse.json({ success: true, data: { evidenceId: String(result.evidence._id), status: result.evidence.status, idempotent: result.idempotent, device: publicDevice(result.device) } }, { status: result.idempotent ? 200 : 201, headers: { 'Cache-Control': 'no-store' } });
});

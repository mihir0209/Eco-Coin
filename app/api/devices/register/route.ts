import { NextResponse } from 'next/server';
import { assertExpectedOwner, publicDevice, requireValueFlowOwner } from '@/lib/auth';
import { registerDevice } from '@/lib/settlement';
import { ApiError, apiRoute, assertSameOrigin, parseBody, onlyFields } from '@/lib/http';

export const POST = apiRoute('/api/devices/register', async request => {
  assertSameOrigin(request);
  const user = await requireValueFlowOwner(request);
  const body = await parseBody(request);
  onlyFields(body, ['code', 'expectedOwnerId']);
  if (body.expectedOwnerId !== undefined) assertExpectedOwner(user, body.expectedOwnerId);
  if (typeof body.code !== 'string' || !/^[A-Z0-9]{8}-[0-9]{4}$/i.test(body.code)) throw new ApiError(400, 'Invalid code format');
  const result = await registerDevice(body.code.toUpperCase(), String(user._id));
  return NextResponse.json({ success: true, data: { ...result, device: publicDevice(result.device) } });
});

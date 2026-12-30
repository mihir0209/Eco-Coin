import { randomBytes } from 'crypto';
import { NextResponse } from 'next/server';
import Device from '@/models/Device';
import { requireValueFlowOwner, confirmPassword } from '@/lib/auth';
import { ApiError, apiRoute, assertSameOrigin, objectId, parseBody, onlyFields } from '@/lib/http';

export const POST = apiRoute('/api/devices/credentials', async request => {
  assertSameOrigin(request);
  const owner = await requireValueFlowOwner(request);
  const body = await parseBody(request);
  onlyFields(body, ['deviceId', 'password']);
  const deviceId = objectId(body.deviceId);
  await confirmPassword(owner, body.password);
  const secretKey = randomBytes(32).toString('hex');
  const device = await Device.findOneAndUpdate({ _id: deviceId, userId: owner._id, isRecycled: false }, { $set: { secretKey, keyProtocolVersion: 1, credentialRotatedAt: new Date() } }, { returnDocument: 'after' });
  if (!device) throw new ApiError(404, 'Active device not found');
  return NextResponse.json({ success: true, data: { deviceId, secretKey, protocolVersion: 1 } }, { headers: { 'Cache-Control': 'no-store' } });
});

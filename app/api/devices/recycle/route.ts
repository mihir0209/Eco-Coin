import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { publicDevice, requireValueFlowOwner } from '@/lib/auth';
import { recycleDevice } from '@/lib/settlement';
import { apiRoute, assertSameOrigin, objectId, parseBody, onlyFields } from '@/lib/http';
import Notification from '@/models/Notification';
import Transaction from '@/models/Transaction';

export const POST = apiRoute('/api/devices/recycle', async request => {
  assertSameOrigin(request);
  const user = await requireValueFlowOwner(request);
  const body = await parseBody(request);
  onlyFields(body, ['deviceId']);
  const deviceId = objectId(body.deviceId);
  await Promise.all([Notification.init(), Transaction.init()]);
  const result = await mongoose.connection.transaction(session => recycleDevice(deviceId, String(user._id), session));
  return NextResponse.json({ success: true, data: { ...result, device: publicDevice(result.device) } });
});

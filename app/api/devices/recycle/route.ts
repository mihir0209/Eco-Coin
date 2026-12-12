import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { publicDevice, requireUser } from '@/lib/auth';
import { recycleDevice } from '@/lib/settlement';
import { apiError, assertSameOrigin, objectId, parseBody, onlyFields } from '@/lib/http';
import Notification from '@/models/Notification';
import Transaction from '@/models/Transaction';
export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const user = await requireUser(request);
    const body = await parseBody(request);
    onlyFields(body, ['deviceId']);
    const deviceId = objectId(body.deviceId);
    await Promise.all([Notification.init(), Transaction.init()]);
    const result = await mongoose.connection.transaction(session => recycleDevice(deviceId, String(user._id), session));
    return NextResponse.json({ success: true, data: { ...result, device: publicDevice(result.device) } });
  } catch (error) { return apiError(error); }
}

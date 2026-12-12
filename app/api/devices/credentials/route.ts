import { randomBytes } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import Device from '@/models/Device';
import User from '@/models/User';
import { requireUser, verifyUserPassword } from '@/lib/auth';
import { ApiError, apiError, assertSameOrigin, objectId, parseBody, onlyFields } from '@/lib/http';
export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const owner = await requireUser(request);
    const body = await parseBody(request);
    onlyFields(body, ['deviceId', 'password']);
    const deviceId = objectId(body.deviceId);
    if (typeof body.password !== 'string' || !body.password || body.password.length > 1024) throw new ApiError(400, 'Password required');
    const user = await User.findById(owner._id).select('+password +passwordHash');
    if (!user || !await verifyUserPassword(user, body.password)) throw new ApiError(401, 'Invalid password');
    const secretKey = randomBytes(32).toString('hex');
    const device = await Device.findOneAndUpdate({ _id: deviceId, userId: owner._id, isRecycled: false }, { $set: { secretKey, keyProtocolVersion: 1, credentialRotatedAt: new Date() } }, { new: true });
    if (!device) throw new ApiError(404, 'Active device not found');
    return NextResponse.json({ success: true, data: { deviceId, secretKey, protocolVersion: 1 } }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return apiError(error); }
}

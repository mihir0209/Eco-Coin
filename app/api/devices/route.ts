import { NextResponse } from 'next/server';
import Device from '@/models/Device';
import { publicDevice, requireOwner, assertOwnerQuery } from '@/lib/auth';
import { ApiError, apiRoute, assertSameOrigin, objectId, parseBody, text, onlyFields } from '@/lib/http';

export const GET = apiRoute('/api/devices', async request => {
  const user = await requireOwner(request);
  assertOwnerQuery(request, user);
  const id = request.nextUrl.searchParams.get('id');
  if (id) {
    const device = await Device.findOne({ _id: objectId(id), userId: user._id });
    if (!device) throw new ApiError(404, 'Device not found');
    return NextResponse.json({ success: true, data: publicDevice(device) });
  }
  const recycled = request.nextUrl.searchParams.get('isRecycled');
  const query = { userId: user._id, ...(recycled === null ? {} : { isRecycled: recycled === 'true' }) };
  const devices = await Device.find(query).sort({ createdAt: -1 });
  return NextResponse.json({ success: true, data: devices.map(publicDevice) });
});

export const PUT = apiRoute('/api/devices', async request => {
  assertSameOrigin(request);
  const user = await requireOwner(request);
  const body = await parseBody(request);
  onlyFields(body, ['id', 'name']);
  const device = await Device.findOneAndUpdate({ _id: objectId(body.id), userId: user._id }, { $set: { name: text(body.name, 'Name') } }, { returnDocument: 'after', runValidators: true });
  if (!device) throw new ApiError(404, 'Device not found');
  return NextResponse.json({ success: true, data: publicDevice(device) });
});

const unsupported = apiRoute('/api/devices', async request => {
  assertSameOrigin(request);
  await requireOwner(request);
  throw new ApiError(405, 'Devices must use registration and recycling settlement');
});
export { unsupported as POST, unsupported as DELETE };

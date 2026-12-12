import { NextRequest, NextResponse } from 'next/server';
import Device from '@/models/Device';
import { publicDevice, requireUser, assertOwnerQuery } from '@/lib/auth';
import { ApiError, apiError, assertSameOrigin, objectId, parseBody, text, onlyFields } from '@/lib/http';
export async function GET(request: NextRequest) {
  try {
    const user = await requireUser(request);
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
  } catch (error) { return apiError(error); }
}
export async function PUT(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const user = await requireUser(request);
    const body = await parseBody(request);
    onlyFields(body, ['id', 'name']);
    const device = await Device.findOneAndUpdate({ _id: objectId(body.id), userId: user._id }, { $set: { name: text(body.name, 'Name') } }, { new: true, runValidators: true });
    if (!device) throw new ApiError(404, 'Device not found');
    return NextResponse.json({ success: true, data: publicDevice(device) });
  } catch (error) { return apiError(error); }
}
async function unsupported(request: NextRequest) {
  try { assertSameOrigin(request); await requireUser(request); throw new ApiError(405, 'Devices must use registration and recycling settlement'); }
  catch (error) { return apiError(error); }
}
export { unsupported as POST, unsupported as DELETE };

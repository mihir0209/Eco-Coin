import { NextRequest, NextResponse } from 'next/server';
import Notification from '@/models/Notification';
import { requireUser, assertOwnerQuery } from '@/lib/auth';
import { ApiError, apiError, assertSameOrigin, objectId, parseBody, onlyFields } from '@/lib/http';
export async function GET(request: NextRequest) {
  try {
    const user = await requireUser(request);
    assertOwnerQuery(request, user);
    const isRead = request.nextUrl.searchParams.get('isRead');
    const query = { userId: user._id, ...(isRead === null ? {} : { isRead: isRead === 'true' }) };
    const notifications = await Notification.find(query).sort({ timestamp: -1 }).limit(50);
    return NextResponse.json({ success: true, data: notifications });
  } catch (error) { return apiError(error); }
}
export async function PUT(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const user = await requireUser(request);
    const body = await parseBody(request);
    onlyFields(body, ['id', 'isRead']);
    if (body.isRead !== true) throw new ApiError(400, 'isRead must be true');
    const notification = await Notification.findOneAndUpdate({ _id: objectId(body.id), userId: user._id }, { $set: { isRead: true } }, { new: true });
    if (!notification) throw new ApiError(404, 'Notification not found');
    return NextResponse.json({ success: true, data: notification });
  } catch (error) { return apiError(error); }
}
async function unsupported(request: NextRequest) {
  try { assertSameOrigin(request); await requireUser(request); throw new ApiError(405, 'Notifications are system-generated and retained'); }
  catch (error) { return apiError(error); }
}
export { unsupported as POST, unsupported as DELETE };

import { NextResponse } from 'next/server';
import Notification from '@/models/Notification';
import { requireOwner, assertOwnerQuery } from '@/lib/auth';
import { ApiError, apiRoute, assertSameOrigin, objectId, parseBody, onlyFields } from '@/lib/http';

export const GET = apiRoute('/api/notifications', async request => {
  const user = await requireOwner(request);
  assertOwnerQuery(request, user);
  const isRead = request.nextUrl.searchParams.get('isRead');
  const query = { userId: user._id, ...(isRead === null ? {} : { isRead: isRead === 'true' }) };
  const notifications = await Notification.find(query).sort({ timestamp: -1 }).limit(50);
  return NextResponse.json({ success: true, data: notifications });
});

export const PUT = apiRoute('/api/notifications', async request => {
  assertSameOrigin(request);
  const user = await requireOwner(request);
  const body = await parseBody(request);
  onlyFields(body, ['id', 'isRead']);
  if (body.isRead !== true) throw new ApiError(400, 'isRead must be true');
  const notification = await Notification.findOneAndUpdate({ _id: objectId(body.id), userId: user._id }, { $set: { isRead: true } }, { returnDocument: 'after' });
  if (!notification) throw new ApiError(404, 'Notification not found');
  return NextResponse.json({ success: true, data: notification });
});

const unsupported = apiRoute('/api/notifications', async request => {
  assertSameOrigin(request);
  await requireOwner(request);
  throw new ApiError(405, 'Notifications are system-generated and retained');
});
export { unsupported as POST, unsupported as DELETE };

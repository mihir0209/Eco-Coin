import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import connectDB, { disconnectDB } from '@/lib/mongodb';
import { GET, POST, PUT, DELETE } from '@/app/api/notifications/route';
import User from '@/models/User';
import Device from '@/models/Device';
import Notification from '@/models/Notification';
import { request, sessionCookie, dummyPassword } from './helpers';
describe('Owner notification boundaries', () => {
  let cookie: string, notificationId: string, otherId: string;
  beforeAll(async () => {
    await connectDB();
    const user = await User.create({ name: 'Notification dummy', email: 'notification@example.test', password: dummyPassword });
    const other = await User.create({ name: 'Other dummy', email: 'notification-other@example.test', password: dummyPassword });
    cookie = await sessionCookie(String(user._id)); otherId = String(other._id);
    const device = await Device.create({ userId: user._id, name: 'Dummy phone', type: 'smartphone', health: 30, eolPrediction: '1 month', ecoCoins: 100, performanceScore: 50 });
    const notification = await Notification.create({ userId: user._id, deviceId: device._id, deviceName: device.name, message: 'Dummy message' });
    notificationId = String(notification._id);
  });
  afterAll(async () => { await disconnectDB(); });
  it('requires authentication and rejects owner substitution', async () => {
    expect((await GET(request('/api/notifications'))).status).toBe(401);
    expect((await GET(request(`/api/notifications?userId=${otherId}`, cookie))).status).toBe(403);
    const json = await (await GET(request('/api/notifications', cookie))).json();
    expect(json.data.map((row: { _id: string }) => row._id)).toEqual([notificationId]);
  });
  it('marks only owned notification read with explicit Origin', async () => {
    const body = { id: notificationId, isRead: true };
    expect((await PUT(request('/api/notifications', cookie, 'PUT', body, null))).status).toBe(403);
    expect((await PUT(request('/api/notifications', cookie, 'PUT', { ...body, userId: otherId }))).status).toBe(400);
    expect((await PUT(request('/api/notifications', cookie, 'PUT', { id: '507f1f77bcf86cd799439011', isRead: true }))).status).toBe(404);
    const response = await PUT(request('/api/notifications', cookie, 'PUT', body));
    expect(response.status).toBe(200); expect((await response.json()).data.isRead).toBe(true);
  });
  it('does not allow fabricated or deleted system notifications', async () => {
    expect((await POST(request('/api/notifications', cookie, 'POST', {}))).status).toBe(405);
    expect((await DELETE(request(`/api/notifications?id=${notificationId}`, cookie, 'DELETE'))).status).toBe(405);
    expect(await Notification.exists({ _id: notificationId })).not.toBeNull();
  });
});

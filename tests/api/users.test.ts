import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import connectDB, { disconnectDB } from '@/lib/mongodb';
import { GET, POST, PUT, DELETE } from '@/app/api/users/route';
import User from '@/models/User';
import { request, sessionCookie, dummyPassword } from './helpers';
describe('Owner profile boundaries', () => {
  let cookie: string;
  let id: string;
  let otherId: string;
  beforeAll(async () => {
    await connectDB();
    const user = await User.create({ name: 'Profile dummy', email: 'profile@example.test', password: dummyPassword, totalEcoCoins: 100 });
    const other = await User.create({ name: 'Other dummy', email: 'profile-other@example.test', password: dummyPassword });
    id = String(user._id); otherId = String(other._id); cookie = await sessionCookie(id);
  });
  afterAll(async () => { await disconnectDB(); });
  it('requires a session and rejects cross-owner reads', async () => {
    expect((await GET(request('/api/users'))).status).toBe(401);
    expect((await GET(request(`/api/users?id=${otherId}`, cookie))).status).toBe(403);
    expect((await GET(request('/api/users?email=profile-other@example.test', cookie))).status).toBe(403);
    const json = await (await GET(request('/api/users', cookie))).json();
    expect(json.data._id).toBe(id);
    expect(json.data.password).toBeUndefined(); expect(json.data.passwordHash).toBeUndefined();
  });
  it('updates only profile fields and requires mutation Origin', async () => {
    expect((await PUT(request('/api/users', cookie, 'PUT', { name: 'Changed' }, null))).status).toBe(403);
    const response = await PUT(request('/api/users', cookie, 'PUT', { name: 'Changed', avatar: 'https://example.test/avatar.png' }));
    expect(response.status).toBe(200); expect((await response.json()).data.name).toBe('Changed');
  });
  it('rejects every protected field without balance or privilege changes', async () => {
    for (const field of ['id', 'email', 'password', 'passwordHash', 'isAdmin', 'totalEcoCoins', 'devicesOwned', 'devicesRecycled', 'co2Saved', '$set']) {
      expect((await PUT(request('/api/users', cookie, 'PUT', { [field]: field === 'id' ? otherId : 999 }))).status).toBe(400);
    }
    const user = await User.findById(id).orFail();
    expect(user.totalEcoCoins).toBe(100); expect(user.isAdmin).toBe(false);
  });
  it('cannot use CRUD creation or deletion to bypass settlement', async () => {
    expect((await POST(request('/api/users', cookie, 'POST', { isAdmin: true }))).status).toBe(405);
    expect((await DELETE(request(`/api/users?id=${id}`, cookie, 'DELETE'))).status).toBe(405);
    expect(await User.exists({ _id: id })).not.toBeNull();
  });
});

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import AuthAttempt from '@/models/AuthAttempt';
import connectDB, { disconnectDB } from '@/lib/mongodb';
import { POST as register } from '@/app/api/auth/register/route';
import { POST as login } from '@/app/api/auth/login/route';
import { GET as current } from '@/app/api/auth/session/route';
import { POST as logout } from '@/app/api/auth/logout/route';
import User from '@/models/User';
import Session from '@/models/Session';
import { request, dummyPassword } from './helpers';
import { verifyPassword } from '@/lib/password';
import { SESSION_COOKIE } from '@/lib/auth';
import { userSchema } from '@/lib/types';
import { createHash } from 'crypto';
describe('Authentication lifecycle', () => {
  const email = 'dummy-auth@example.test';
  beforeAll(async () => { await connectDB(); });
  afterAll(async () => { await disconnectDB(); });
  it('requires fields and same-origin even for login and registration', async () => {
    expect((await register(request('/api/auth/register', '', 'POST', { name: 'Dummy' }))).status).toBe(400);
    expect((await login(request('/api/auth/login', '', 'POST', { email, password: dummyPassword }, null))).status).toBe(403);
    expect((await register(request('/api/auth/register', '', 'POST', { name: 'Dummy', email, password: dummyPassword }, 'https://attacker.test'))).status).toBe(403);
  });
  it('hashes registration passwords, issues private expiring sessions and revokes on logout', async () => {
    const response = await register(request('/api/auth/register', '', 'POST', { name: 'Dummy', email, password: dummyPassword }));
    expect(response.status).toBe(201);
    const json = await response.json();
    expect(json.data.password).toBeUndefined();
    expect(json.data.passwordHash).toBeUndefined();
    expect(json.data.isAdmin).toBeUndefined();
    const stored = await User.findOne({ email }).select('+password +passwordHash').orFail();
    expect(stored.password).toBeUndefined();
    if (!stored.passwordHash) throw new Error('Registered account has no password hash');
    expect(await verifyPassword(dummyPassword, stored.passwordHash)).toBe(true);
    expect((await User.findOne({ email }).orFail()).passwordHash).toBeUndefined();
    const token = response.cookies.get(SESSION_COOKIE)!.value;
    const cookie = `${SESSION_COOKIE}=${token}`;
    expect(response.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    const session = await Session.findOne({ userId: stored._id }).select('+tokenHash').orFail();
    expect(session.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(session.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect((await current(request('/api/auth/session', cookie))).status).toBe(200);
    expect((await logout(request('/api/auth/logout', cookie, 'POST', {}, null))).status).toBe(403);
    const signedOut = await logout(request('/api/auth/logout', cookie, 'POST', {}));
    expect(signedOut.status).toBe(200);
    expect(signedOut.headers.get('cache-control')).toBe('no-store');
    expect((await current(request('/api/auth/session', cookie))).status).toBe(401);
    expect(await Session.exists({ _id: session._id })).toBeNull();
  });
  it('does not cache sign-out responses when the session is already absent', async () => {
    const response = await logout(request('/api/auth/logout', '', 'POST', {}));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.cookies.get(SESSION_COOKIE)?.value).toBe('');
  });
  it('rejects duplicates and invalid credentials; rejects expired sessions before TTL cleanup', async () => {
    expect((await register(request('/api/auth/register', '', 'POST', { name: 'Duplicate', email, password: dummyPassword }))).status).toBe(400);
    expect((await login(request('/api/auth/login', '', 'POST', { email, password: 'wrong-password' }))).status).toBe(401);
    const response = await login(request('/api/auth/login', '', 'POST', { email, password: dummyPassword }));
    expect(response.status).toBe(200);
    const token = response.cookies.get(SESSION_COOKIE)!.value;
    await Session.updateOne({ tokenHash: createHash('sha256').update(token).digest('hex') }, { $set: { expiresAt: new Date(0) } });
    expect((await current(request('/api/auth/session', `${SESSION_COOKIE}=${token}`))).status).toBe(401);
  });
  it('migrates legacy plaintext only after successful login', async () => {
    const legacyEmail = 'legacy-dummy@example.test';
    const inserted = await User.collection.insertOne({ name: 'Legacy dummy', email: legacyEmail, password: dummyPassword });
    expect((await User.findById(inserted.insertedId).orFail()).password).toBeUndefined();
    expect((await login(request('/api/auth/login', '', 'POST', { email: legacyEmail, password: 'wrong-password' }))).status).toBe(401);
    expect((await User.collection.findOne({ _id: inserted.insertedId }))!.password).toBe(dummyPassword);
    const signedIn = await login(request('/api/auth/login', '', 'POST', { email: legacyEmail, password: dummyPassword }));
    expect(signedIn.status).toBe(200);
    expect(userSchema.parse((await signedIn.json()).data)).toMatchObject({ email: legacyEmail, recovery: 'off' });
    const migrated = (await User.collection.findOne({ _id: inserted.insertedId }))!;
    expect(migrated.password).toBeUndefined();
    expect(await verifyPassword(dummyPassword, migrated.passwordHash)).toBe(true);
  });
  it('revokes a previously issued cookie immediately when account access is suspended', async () => {
    const user = await User.create({
      name: 'Suspended dummy', email: 'suspended-dummy@example.test', password: dummyPassword,
      accessState: 'verified', emailVerifiedAt: new Date(),
    });
    const cookie = await import('./helpers').then(({ sessionCookie }) => sessionCookie(String(user._id)));
    await User.updateOne({ _id: user._id }, { $set: { accessState: 'suspended' } });
    expect((await current(request('/api/auth/session', cookie))).status).toBe(401);
    expect((await login(request('/api/auth/login', '', 'POST', { email: user.email, password: dummyPassword }))).status).toBe(401);
  });
  it('shares the normalized attempt budget across clients and opens the next window before TTL cleanup', async () => {
    const name = 'window@example.test';
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    const attempt = (email: string) => login(request('/api/auth/login', '', 'POST', { email, password: dummyPassword }));
    try {
      const responses = await Promise.all(Array.from({ length: 12 }, (_, index) => attempt(index % 2 ? ` ${name.toUpperCase()} ` : name)));
      expect(responses.filter(response => response.status === 401)).toHaveLength(10);
      const limited = responses.filter(response => response.status === 429);
      expect(limited).toHaveLength(2);
      expect(Number(limited[0].headers.get('retry-after'))).toBeGreaterThan(0);
      expect((await attempt('separate@example.test')).status).toBe(401);
      clock.mockReturnValue(now + 300_000);
      expect((await attempt(name)).status).toBe(401);
      expect(JSON.stringify(await AuthAttempt.find().lean())).not.toContain(name);
      expect((await AuthAttempt.collection.indexes()).some(index => index.expireAfterSeconds === 0)).toBe(true);
    } finally { clock.mockRestore(); }
  });
});

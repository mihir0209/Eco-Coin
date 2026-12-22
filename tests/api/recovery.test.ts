import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import connectDB, { disconnectDB } from '@/lib/mongodb';
import { issueSession, SESSION_COOKIE } from '@/lib/auth';
import { POST as login } from '@/app/api/auth/login/route';
import { POST as account } from '@/app/api/auth/account/route';
import { POST as recover } from '@/app/api/auth/recover/route';
import { GET as current } from '@/app/api/auth/session/route';
import { redeemReward } from '@/lib/settlement';
import User from '@/models/User';
import Device from '@/models/Device';
import Session from '@/models/Session';
import Transaction from '@/models/Transaction';
import Reward from '@/models/Reward';
import { dummyPassword, request, sessionCookie } from './helpers';

const newPassword = randomUUID();
async function owner(isAdmin = false) {
  const user = await User.create({ name: 'Account owner', email: `${randomUUID()}@example.test`, password: dummyPassword, totalEcoCoins: 100, isAdmin });
  const id = String(user._id);
  const cookie = await sessionCookie(id);
  const manage = (action: string, expectedOwnerId = id, password = dummyPassword) =>
    account(request('/api/auth/account', cookie, 'POST', { action, expectedOwnerId, password }));
  const reset = (code: string, password: string = newPassword) => recover(request('/api/auth/recover', '', 'POST', { email: user.email, code, password }));
  const signIn = (password: string) => login(request('/api/auth/login', '', 'POST', { email: user.email, password }));
  return { user, id, cookie, manage, reset, signIn };
}

describe('Owner account recovery', () => {
  beforeAll(async () => { await connectDB(); });
  afterAll(disconnectDB);

  it('requires the current password and owner, replaces the old code and supports removal', async () => {
    const { user, id, cookie, manage, reset } = await owner();
    expect((await manage('create-code', id, 'incorrect')).status).toBe(401);
    expect((await manage('create-code', '0'.repeat(24))).status).toBe(409);
    const first = await manage('create-code');
    expect(first.headers.get('cache-control')).toContain('no-store');
    const code = (await first.json()).data.code;
    expect(code).toMatch(/^[a-f0-9]{48}$/);
    const raw = await User.collection.findOne({ _id: user._id });
    expect(raw?.recoveryCodeHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(raw)).not.toContain(code);
    const profile = (await (await current(request('/api/auth/session', cookie))).json()).data;
    expect(profile.recovery).toBe('enabled');
    expect(profile).not.toHaveProperty('recoveryCodeHash');
    const replacement = (await (await manage('create-code')).json()).data.code;
    expect((await reset(code)).status).toBe(400);
    expect((await reset(replacement, 'short')).status).toBe(400);
    expect((await manage('remove-code')).status).toBe(200);
    expect((await reset(replacement)).status).toBe(400);
    expect((await User.findById(id).orFail()).sessionVersion).toBe(0);
  });

  it('consumes a code exactly once, preserves a concurrent settlement and requires a fresh login', async () => {
    const { user, id, cookie, manage, reset, signIn } = await owner();
    const otherSession = await sessionCookie(id);
    const code = (await (await manage('create-code')).json()).data.code;
    const device = await Device.create({ userId: id, name: 'Laptop', type: 'laptop', health: 50, eolPrediction: '1 month', ecoCoins: 10, performanceScore: 80 });
    const reward = await Reward.create({ title: 'Evaluation', costInCoins: 10, category: 'other', description: 'Receipt only' });
    const key = randomUUID();
    const [first, second, receipt] = await Promise.all([reset(code), reset(code), redeemReward(String(reward._id), id, key)]);
    expect([first.status, second.status].sort()).toEqual([200, 400]);
    expect(first.headers.has('set-cookie') || second.headers.has('set-cookie')).toBe(false);
    expect(await Session.countDocuments({ userId: id })).toBe(0);
    // A login that read the old account version before reset may finish later.
    const late = NextResponse.json({});
    await issueSession(user, late);
    for (const previous of [cookie, otherSession, `${SESSION_COOKIE}=${late.cookies.get(SESSION_COOKIE)!.value}`]) {
      expect((await current(request('/api/auth/session', previous))).status).toBe(401);
    }
    expect((await signIn(dummyPassword)).status).toBe(401);
    const fresh = await signIn(newPassword);
    expect(fresh.status).toBe(200);
    expect((await fresh.json()).data).toMatchObject({ recovery: 'off', totalEcoCoins: 90 });
    expect(await User.findById(id)).toMatchObject({ sessionVersion: 1, isAdmin: false });
    expect(await Device.findById(device._id)).toMatchObject({ name: 'Laptop' });
    expect(await redeemReward(String(reward._id), id, key)).toEqual({ ...receipt, idempotent: true });
    expect(await Transaction.countDocuments({ userId: id })).toBe(1);
  });

  it('keeps account and code intact if session cleanup fails and excludes administrators', async () => {
    const { id, cookie, manage, reset } = await owner();
    const code = (await (await manage('create-code')).json()).data.code;
    const failure = vi.spyOn(Session, 'deleteMany').mockImplementationOnce(() => { throw new Error('Interrupted'); });
    try { expect((await reset(code)).status).toBe(500); } finally { failure.mockRestore(); }
    expect((await current(request('/api/auth/session', cookie))).status).toBe(200);
    expect((await User.findById(id).orFail()).sessionVersion).toBe(0);
    expect((await reset(code)).status).toBe(200);
    const admin = await owner(true);
    expect((await admin.manage('create-code')).status).toBe(403);
    expect((await admin.reset(code)).status).toBe(400);
  });

  it('signs out all legacy version-zero sessions without changing the password or balance', async () => {
    const { user, id, cookie, manage, signIn } = await owner();
    await User.collection.updateOne({ _id: user._id }, { $unset: { sessionVersion: 1 } });
    await Session.collection.updateMany({ userId: user._id }, { $unset: { sessionVersion: 1 } });
    const otherSession = await sessionCookie(id);
    expect((await manage('sign-out-all')).status).toBe(200);
    for (const previous of [cookie, otherSession]) expect((await current(request('/api/auth/session', previous))).status).toBe(401);
    expect((await signIn(dummyPassword)).status).toBe(200);
    expect(await User.findById(id)).toMatchObject({ totalEcoCoins: 100, sessionVersion: 1 });
  });
});

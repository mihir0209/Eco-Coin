import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { NextResponse } from 'next/server';
import { POST as register } from '@/app/api/auth/register/route';
import { GET as current } from '@/app/api/auth/session/route';
import { POST, DELETE } from '@/app/api/devices/route';
import { POST as sync } from '@/app/api/sync/route';
import { SESSION_COOKIE } from '@/lib/auth';
import { limitAuth } from '@/lib/auth-limits';
import { apiRoute } from '@/lib/http';
import { disconnectDB } from '@/lib/mongodb';
import AuditLedger from '@/models/AuditLedger';
import { request, dummyPassword } from './api/helpers';
import { initializeSettlementFixtures, createOwner, createDevice, syncEnvelope, syncRequest } from './device-settlement-fixtures';

beforeAll(initializeSettlementFixtures);
afterAll(disconnectDB);
beforeEach(() => { vi.spyOn(console, 'info').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const suppliedId = '12345678-1234-4123-8123-123456789abc';
function expectLogs(...expected: [route: string, method: string, status: number, outcome: string][]) {
  const calls = vi.mocked(console.info).mock.calls;
  expect(calls).toHaveLength(expected.length);
  const ids = new Set([suppliedId]);
  expected.forEach(([route, method, status, outcome], index) => {
    const event = JSON.parse(calls[index][0]);
    expect(calls[index]).toEqual([JSON.stringify(event)]);
    expect(event).toEqual({ route, method, status, outcome, durationMs: expect.any(Number),
      requestId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/) });
    expect(event.durationMs).toBeGreaterThanOrEqual(0);
    expect(ids.has(event.requestId)).toBe(false);
    ids.add(event.requestId);
  });
}

describe.each([undefined, '1'])('ECOCOIN_REQUEST_LOGS=%s', flag => {
  beforeEach(() => { vi.stubEnv('ECOCOIN_REQUEST_LOGS', flag); });

  it('preserves registration, session, validation and alias responses with only fixed fields logged', async () => {
    const email = `private-${flag}@example.test`;
    const signup = request('/private-path?code=private-query', 'cookie=private-cookie', 'POST', {
      name: 'Private owner', email, password: dummyPassword,
    });
    signup.headers.set('x-request-id', suppliedId);
    const created = await register(signup);
    expect(created.status).toBe(201);
    expect(created.headers.get('cache-control')).toBe('no-store');
    expect(created.cookies.get(SESSION_COOKIE)?.httpOnly).toBe(true);
    const cookie = `${SESSION_COOKIE}=${created.cookies.get(SESSION_COOKIE)!.value}`;
    const owner = (await created.json()).data;
    expect(owner.email).toBe(email);
    expect((await (await current(request(`/api/auth/session?id=${owner._id}`, cookie))).json()).data).toEqual(owner);
    expect((await register(request('/api/auth/register', '', 'POST', { email }))).status).toBe(400);
    expect((await current(request('/private-path', '', 'PRIVATE'))).status).toBe(401);
    expect((await POST(request('/api/devices', cookie, 'POST'))).status).toBe(405);
    expect((await DELETE(request('/api/devices', cookie, 'DELETE'))).status).toBe(405);
    if (!flag) return expectLogs();
    expectLogs(['/api/auth/register', 'POST', 201, 'success'], ['/api/auth/session', 'GET', 200, 'success'],
      ['/api/auth/register', 'POST', 400, 'validation'], ['/api/auth/session', 'OTHER', 401, 'unauthorized'],
      ['/api/devices', 'POST', 405, 'client_error'], ['/api/devices', 'DELETE', 405, 'client_error']);
  });

  it('keeps Retry-After and no-store on a shared limit response', async () => {
    const email = `limited-${flag}@example.test`;
    vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    for (let i = 0; i < 4; i++) await limitAuth('register', email);
    const response = await register(request('/api/auth/register', '', 'POST', { name: 'Owner', email, password: dummyPassword }));
    expect(response.status).toBe(429);
    const seconds = Number(response.headers.get('retry-after'));
    expect(seconds).toBeGreaterThan(0);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ success: false, error: `Too many attempts. Try again in ${seconds} seconds.` });
    if (!flag) return expectLogs();
    expectLogs(['/api/auth/register', 'POST', 429, 'rate_limited']);
  });

  it('uses the mapped sync status and omits nonces, signatures and driver errors', async () => {
    const device = await createDevice(String((await createOwner())._id));
    const envelope = syncEnvelope(String(device._id));
    vi.spyOn(AuditLedger, 'create')
      .mockRejectedValueOnce(new mongoose.mongo.MongoServerError({ code: 11000, keyPattern: { nonce: 1 }, errmsg: envelope.nonce }))
      .mockRejectedValueOnce(Object.assign(new Error('private exception'), { name: 'PrivateDriverError' }));
    const conflict = await sync(syncRequest(envelope, device.secretKey));
    expect(conflict.status).toBe(409);
    expect(conflict.headers.get('cache-control')).toBe('no-store');
    expect(await conflict.json()).toEqual({ success: false, error: 'Replay or nonce collision detected' });
    const failed = await sync(syncRequest(envelope, device.secretKey));
    expect(failed.status).toBe(500);
    expect(failed.headers.get('cache-control')).toBeNull();
    expect(await failed.json()).toEqual({ success: false, error: 'Request failed' });
    if (!flag) return expectLogs();
    expectLogs(['/api/sync', 'POST', 409, 'conflict'], ['/api/sync', 'POST', 500, 'server_error']);
  });
});

it('opts in only with 1 and preserves the exact response and mapped errors when logging throws', async () => {
  const response = NextResponse.json({ success: true });
  const handler = apiRoute('/api/users', async () => response);
  vi.stubEnv('ECOCOIN_REQUEST_LOGS', 'true');
  expect(await handler(request('/api/users'))).toBe(response);
  expectLogs();
  vi.stubEnv('ECOCOIN_REQUEST_LOGS', '1');
  vi.mocked(console.info).mockImplementation(() => { throw new Error('Logger unavailable'); });
  expect(await handler(request('/api/users'))).toBe(response);
  const denied = await current(request('/api/auth/session'));
  expect(denied.status).toBe(401);
  expect(await denied.json()).toEqual({ success: false, error: 'Authentication required' });
  expect(console.info).toHaveBeenCalledTimes(2);
});

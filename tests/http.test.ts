import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { assertSameOrigin } from '@/lib/http';
import { NextRequest } from 'next/server';
import connectDB, { disconnectDB } from '@/lib/mongodb';
import { POST as register } from '@/app/api/auth/register/route';
import User from '@/models/User';
import { dummyPassword } from './api/helpers';

beforeAll(async () => { await connectDB(); });
afterAll(disconnectDB);

describe('Registration origin authority', () => {
  it('pins production browser requests to a configured external origin', () => {
    const origin = 'https://evaluation.example.test';
    const req = (base: string) => new NextRequest(`${base}/api/auth/login`, { headers: { host: new URL(base).host, origin: base } });
    try {
      vi.stubEnv('NODE_ENV', 'production');
      expect(() => assertSameOrigin(req(origin))).toThrow(/configured/i);
      vi.stubEnv('ECOCOIN_ORIGIN', origin);
      expect(() => assertSameOrigin(req(origin))).not.toThrow();
      for (const base of ['https://other.example.test', 'http://evaluation.example.test', `${origin}:444`]) {
        expect(() => assertSameOrigin(req(base))).toThrow();
      }
      for (const base of ['http://example.test', `${origin}/path`, 'invalid']) {
        vi.stubEnv('ECOCOIN_ORIGIN', base);
        expect(() => assertSameOrigin(req(origin))).toThrow(/configured/i);
      }
    } finally { vi.unstubAllEnvs(); }
  });

  it('bounds actual request bytes and requires a JSON media type before registration', async () => {
    const target = 'http://localhost:3000';
    const post = (body: string, type: string) => register(new NextRequest(`${target}/api/auth/register`, {
      method: 'POST', headers: { origin: target, 'content-type': type }, body,
    }));
    expect((await post(JSON.stringify({ name: '🍃'.repeat(5000) }), 'application/json; charset=utf-8')).status).toBe(413);
    expect((await post('{}', 'text/plain')).status).toBe(415);
  });
  it.each(['127.0.0.1:3100', 'localhost:3100', 'app.example.test'])('registers through the real same-origin Host %s', async (host) => {
    const protocol = host === 'app.example.test' ? 'https:' : 'http:';
    const email = `origin-${host.replace(/[:.]/g, '-')}@example.test`;
    const request = new NextRequest(`${protocol}//${host}/api/auth/register`, {
      method: 'POST', headers: { host, origin: `${protocol}//${host}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Origin fixture', email, password: dummyPassword }),
    });
    const response = await register(request);
    expect(response.status).toBe(201);
    expect((await response.json()).data.email).toBe(email);
    expect(await User.countDocuments({ email })).toBe(1);
    expect(response.cookies.get('eco_session')?.httpOnly).toBe(true);
  });

  it.each([null, 'http://attacker.test', 'http://localhost:3100', 'http://127.0.0.1:3101', 'https://127.0.0.1:3100'])('rejects registration from missing or cross-origin authority %s', async (origin) => {
    const email = 'cross-origin-rejected@example.test';
    const request = new NextRequest('http://127.0.0.1:3100/api/auth/register', {
      method: 'POST', headers: { host: '127.0.0.1:3100', 'content-type': 'application/json', ...(origin ? { origin } : {}) },
      body: JSON.stringify({ name: 'Rejected origin fixture', email, password: dummyPassword }),
    });
    const response = await register(request);
    expect(response.status).toBe(403);
    expect(await User.countDocuments({ email })).toBe(0);
  });
});

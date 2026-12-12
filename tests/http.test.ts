import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import connectDB, { disconnectDB } from '@/lib/mongodb';
import { POST as register } from '@/app/api/auth/register/route';
import User from '@/models/User';
import { dummyPassword } from './api/helpers';

beforeAll(async () => { await connectDB(); });
afterAll(disconnectDB);

describe('Registration origin authority', () => {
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

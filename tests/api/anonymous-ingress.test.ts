import { NextRequest } from 'next/server';
import { afterEach, expect, it, vi } from 'vitest';
import * as database from '@/lib/mongodb';
import { GET as session } from '@/app/api/auth/session/route';
import { GET as dashboard } from '@/app/api/dashboard/route';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it.each([
  ['/api/auth/session', session],
  ['/api/dashboard', dashboard],
] as const)('anonymous ingress for %s rejects before accessing the database', async (path, handler) => {
  const origin = 'https://evaluation.example.test:8443';
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('ECOCOIN_ORIGIN', origin);
  vi.stubEnv('MONGODB_URI', 'not-a-database-connection');
  const connect = vi.spyOn(database, 'default').mockRejectedValue(new Error('Must not access a database'));
  const response = await handler(new NextRequest(origin + path));
  expect(response.status).toBe(401);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(response.headers.get('Set-Cookie')).toBeNull();
  expect(await response.json()).toEqual({ success: false, error: 'Authentication required' });
  expect(connect).not.toHaveBeenCalled();
});

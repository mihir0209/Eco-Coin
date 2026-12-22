import { NextRequest, NextResponse } from 'next/server';
import { issueSession, SESSION_COOKIE } from '@/lib/auth';
import User from '@/models/User';
export async function sessionCookie(userId: string): Promise<string> {
  const response = NextResponse.json({});
  await issueSession(await User.findById(userId).orFail(), response);
  return `${SESSION_COOKIE}=${response.cookies.get(SESSION_COOKIE)!.value}`;
}
export function request(path: string, cookie = '', method = 'GET', body?: unknown, origin: string | null = 'http://localhost:3000') {
  const headers = new Headers({ cookie, 'Content-Type': 'application/json' });
  if (origin !== null) headers.set('Origin', origin);
  return new NextRequest(`http://localhost:3000${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
export const dummyPassword = 'dummy-password-for-tests-only';

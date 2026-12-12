import { NextRequest, NextResponse } from 'next/server';
export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export function apiError(error: unknown): NextResponse {
  if (error instanceof ApiError) return NextResponse.json({ success: false, error: error.message }, { status: error.status });
  if (error && typeof error === 'object') {
    if ('code' in error && error.code === 11000) return NextResponse.json({ success: false, error: 'Record already exists' }, { status: 400 });
    if ('name' in error && error.name === 'ValidationError') return NextResponse.json({ success: false, error: 'Invalid fields' }, { status: 400 });
  }
  return NextResponse.json({ success: false, error: 'Request failed' }, { status: 500 });
}
export async function parseBody(request: NextRequest): Promise<Record<string, unknown>> {
  let body: unknown;
  try { body = await request.json(); } catch { throw new ApiError(400, 'Invalid JSON body'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'JSON object required');
  return body as Record<string, unknown>;
}
export function assertSameOrigin(request: NextRequest): void {
  // NextURL normalizes loopback addresses to localhost; Host retains the browser's actual authority.
  const authority = request.headers.get('host') ?? request.nextUrl.host;
  if (request.headers.get('origin') !== `${request.nextUrl.protocol}//${authority}`) throw new ApiError(403, 'Same-origin request required');
}
export function objectId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{24}$/i.test(value)) throw new ApiError(400, 'Invalid ID');
  return value;
}
export function onlyFields(body: Record<string, unknown>, allowed: string[]): void {
  if (Object.keys(body).some(key => !allowed.includes(key))) throw new ApiError(400, 'Unsupported fields');
}
export function text(value: unknown, label: string, max = 200): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new ApiError(400, `${label} is required and must be valid`);
  return value.trim();
}

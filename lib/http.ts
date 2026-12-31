import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
export class ApiError extends Error {
  constructor(public status: number, message: string, public retryAfter?: number) { super(message); }
}
export function apiError(error: unknown): NextResponse {
  if (error instanceof ApiError) return NextResponse.json({ success: false, error: error.message }, {
    status: error.status, headers: { 'Cache-Control': 'no-store', ...(error.retryAfter ? { 'Retry-After': String(error.retryAfter) } : {}) },
  });
  if (error && typeof error === 'object') {
    if ('code' in error && error.code === 11000) return NextResponse.json({ success: false, error: 'Record already exists' }, { status: 400 });
    if ('name' in error && error.name === 'ValidationError') return NextResponse.json({ success: false, error: 'Invalid fields' }, { status: 400 });
  }
  return NextResponse.json({ success: false, error: 'Request failed' }, { status: 500 });
}

type RouteLabel =
  | '/api/admin/evidence' | '/api/admin/emergency-access' | '/api/admin/funding' | '/api/admin/fulfillment/dispute' | '/api/admin/fulfillment/refund' | '/api/admin/invitations' | '/api/admin/mfa-enrollment' | '/api/admin/overview' | '/api/admin/partners' | '/api/admin/privacy/delete' | '/api/admin/retired-resources' | '/api/admin/retirement'
  | '/api/auth/account' | '/api/auth/evidence/dispute' | '/api/auth/fulfillment/dispute' | '/api/auth/login' | '/api/auth/logout' | '/api/auth/mfa/authenticate' | '/api/auth/mfa/authenticate-options' | '/api/auth/mfa/enrollment-request' | '/api/auth/mfa/register' | '/api/auth/mfa/register-options' | '/api/auth/privacy/delete' | '/api/auth/privacy/export'
  | '/api/auth/fulfillment' | '/api/auth/recover' | '/api/auth/register' | '/api/auth/session' | '/api/auth/verify-email' | '/api/auth/verification-request' | '/api/dashboard'
  | '/api/devices' | '/api/devices/credentials' | '/api/devices/recycle' | '/api/devices/register' | '/api/devices/report-recycling'
  | '/api/partner/evidence' | '/api/partner/evidence/dispute' | '/api/partner/fulfillment'
  | '/api/notifications' | '/api/rewards' | '/api/rewards/redeem' | '/api/sync' | '/api/transactions' | '/api/users';
const methods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const outcomes: Record<number, string> = {
  400: 'validation', 401: 'unauthorized', 403: 'forbidden', 404: 'not_found', 409: 'conflict', 429: 'rate_limited',
};

export function apiRoute(route: RouteLabel, handler: (request: NextRequest) => Promise<NextResponse>, onError = apiError) {
  return async (request: NextRequest): Promise<NextResponse> => {
    const started = process.env.ECOCOIN_REQUEST_LOGS === '1' ? performance.now() : undefined;
    let response: NextResponse;
    try { response = await handler(request); }
    catch (error) { response = onError(error); }

    if (started !== undefined) {
      try {
        const { method } = request;
        const { status } = response;
        const durationMs = Math.round(performance.now() - started);
        const outcome = outcomes[status] ?? (status >= 500 ? 'server_error' : status >= 400 ? 'client_error' : 'success');
        console.info(JSON.stringify({ requestId: randomUUID(), route, method: methods.has(method) ? method : 'OTHER', status, durationMs, outcome }));
      } catch { /* Logging must never change the response. */ }
    }
    return response;
  };
}

export async function readBodyText(request: NextRequest, limit: number): Promise<string> {
  const tooLarge = () => new ApiError(413, 'Request body is too large');
  if (Number(request.headers.get('content-length')) > limit) throw tooLarge();
  if (!request.body) throw new ApiError(400, 'Request body required');
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0, text = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return text + decoder.decode();
      bytes += chunk.value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        throw tooLarge();
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
  } catch (error) {
    if (error instanceof TypeError) throw new ApiError(400, 'Invalid UTF-8 body');
    throw error;
  } finally { reader.releaseLock(); }
}
export async function parseBody(request: NextRequest, limit = 16 * 1024): Promise<Record<string, unknown>> {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') throw new ApiError(415, 'Use application/json');
  const raw = await readBodyText(request, limit);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { throw new ApiError(400, 'Invalid JSON body'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'JSON object required');
  return body as Record<string, unknown>;
}
export function requestOrigin(request: NextRequest): string {
  // NextURL normalizes loopback addresses to localhost; Host retains the browser's actual authority.
  const authority = request.headers.get('host') ?? request.nextUrl.host;
  const origin = `${request.nextUrl.protocol}//${authority}`;
  const configured = process.env.ECOCOIN_ORIGIN;
  if (!configured && process.env.NODE_ENV !== 'production') return origin;
  const url = configured && URL.canParse(configured) ? new URL(configured) : null;
  if (!url || configured !== url.origin || (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1'))) {
    throw new ApiError(503, 'The application origin is not configured correctly');
  }
  if (origin !== configured) throw new ApiError(403, 'Use the configured application origin');
  return configured;
}
export function assertSameOrigin(request: NextRequest): void {
  if (request.headers.get('origin') !== requestOrigin(request)) throw new ApiError(403, 'Same-origin request required');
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

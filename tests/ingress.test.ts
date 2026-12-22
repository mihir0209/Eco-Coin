import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';
import { checkIngress } from '@/scripts/check-ingress';

const execute = promisify(execFile);
const origin = 'https://evaluation.example.test:8443';
const paths = ['/login', '/api/auth/session', '/api/dashboard'];
const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const errorBody = JSON.stringify({ success: false, error: 'Authentication required' });
const page = () => new Response('<html>Login</html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
const unauthorized = (body = errorBody, overrides = {}) => new Response(body, { status: 401, headers, ...overrides });
const fetcher = () => vi.fn<typeof fetch>().mockImplementation(async input => new URL(String(input)).pathname === '/login' ? page() : unauthorized());
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('only sends the three fixed credential-free GETs and reports narrowly scoped results', async () => {
  const fetchRequest = fetcher();
  await expect(checkIngress(origin, fetchRequest)).resolves.toEqual([
    'Login endpoint returned HTTP 200 HTML.',
    'Anonymous session request rejected with no-store.',
    'Anonymous dashboard request rejected with no-store.',
  ]);
  expect(fetchRequest).toHaveBeenCalledTimes(3);
  fetchRequest.mock.calls.forEach(([url, options], i) => {
    expect(String(url)).toBe(origin + paths[i]);
    expect(options).toEqual({ method: 'GET', credentials: 'omit', redirect: 'manual', cache: 'no-store',
      referrerPolicy: 'no-referrer', signal: expect.any(AbortSignal),
      headers: { Accept: i === 0 ? 'text/html' : 'application/json' } });
  });
});

it.each([
  undefined, '', 'http://evaluation.example.test', origin + '/', origin + '/login', origin + '?token=private',
  origin + '#private', 'https://user:private@evaluation.example.test', 'https://evaluation.example.test:443',
  'https://EVALUATION.example.test', 'not-an-origin',
])('rejects a noncanonical origin without making a request (%s)', async value => {
  const fetchRequest = fetcher();
  await expect(checkIngress(value, fetchRequest)).rejects.toThrow('Set ECOCOIN_ORIGIN to the exact HTTPS origin');
  expect(fetchRequest).not.toHaveBeenCalled();
});

it.each([0, 1, 2])('stops at a redirect on request %s without following or logging its contents', async index => {
  const responses = [page(), unauthorized(), unauthorized()];
  const cancel = vi.fn();
  responses[index] = new Response(new ReadableStream({ cancel }), { status: 302, headers: { Location: 'https://provider.example/private-token' } });
  const fetchRequest = vi.fn<typeof fetch>().mockImplementation(async () => responses.shift()!);
  await expect(checkIngress(origin, fetchRequest)).rejects.toThrow('Ingress redirected. Provider protection');
  expect(fetchRequest).toHaveBeenCalledTimes(index + 1);
  expect(cancel).toHaveBeenCalledOnce();
});

it.each([
  { status: 503, headers: { 'Content-Type': 'text/html' } },
  { status: 200, headers: { 'Content-Type': 'text/html-extra' } },
  { status: 200, headers: { 'Content-Type': 'application/json' } },
])('rejects unexpected page status or MIME %j', async options => {
  const fetchRequest = vi.fn<typeof fetch>().mockResolvedValue(new Response('', options));
  await expect(checkIngress(origin, fetchRequest)).rejects.toThrow('Login endpoint did not return');
  expect(fetchRequest).toHaveBeenCalledOnce();
});

it.each([
  { status: 200, headers },
  { status: 500, headers },
  { status: 401, headers: { ...headers, 'Content-Type': 'application/json-extra' } },
  { status: 401, headers: { ...headers, 'Cache-Control': 'private' } },
  { status: 401, headers: { ...headers, 'Cache-Control': 'x-no-store' } },
  { status: 401, headers: { ...headers, 'Cache-Control': 'ext="private, no-store, other"' } },
  { status: 401, headers: { ...headers, 'Cache-Control': 'ext="escaped\\", no-store, other"' } },
  { status: 401, headers: { ...headers, 'Cache-Control': 'no-store="true"' } },
])('rejects unexpected API status, MIME or cache directives %j', async options => {
  const fetchRequest = fetcher().mockResolvedValueOnce(page()).mockResolvedValueOnce(unauthorized(errorBody, options));
  await expect(checkIngress(origin, fetchRequest)).rejects.toThrow('expected uncached authentication error');
  expect(fetchRequest).toHaveBeenCalledTimes(2);
});

it('accepts MIME parameters and a standalone case-insensitive no-store directive', async () => {
  const fetchRequest = vi.fn<typeof fetch>().mockImplementation(async input => new URL(String(input)).pathname === '/login'
    ? new Response('', { headers: { 'Content-Type': 'TEXT/HTML; charset=UTF-8' } })
    : unauthorized(errorBody, { headers: { 'Content-Type': 'Application/JSON; charset=UTF-8', 'Cache-Control': 'private="cookie, other", No-Store' } }));
  await expect(checkIngress(origin, fetchRequest)).resolves.toHaveLength(3);
});

it.each([
  'private-body-not-JSON', 'null', '[]', '{}', '{"success":true,"error":"Authentication required"}',
  '{"success":false,"error":"Other failure"}', '{"success":false,"error":"Authentication required","data":"private"}',
])('fails closed without echoing an unexpected API body (%s)', async body => {
  const fetchRequest = fetcher().mockResolvedValueOnce(page()).mockResolvedValueOnce(unauthorized(body));
  await expect(checkIngress(origin, fetchRequest)).rejects.toThrow(/^(Could not verify ingress\.|Anonymous API response)/);
  expect(fetchRequest).toHaveBeenCalledTimes(2);
});

it('enforces the body limit on actual streamed bytes rather than Content-Length', async () => {
  const cancel = vi.fn();
  const stream = new ReadableStream({ start(controller) {
    controller.enqueue(new Uint8Array(2048));
    controller.enqueue(new Uint8Array(2049));
  }, cancel });
  const fetchRequest = fetcher().mockResolvedValueOnce(page()).mockResolvedValueOnce(new Response(stream, {
    status: 401, headers: { ...headers, 'Content-Length': '1' },
  }));
  await expect(checkIngress(origin, fetchRequest)).rejects.toThrow('exceeded the check size limit');
  expect(fetchRequest).toHaveBeenCalledTimes(2);
  expect(cancel).toHaveBeenCalledOnce();
});

it('accepts an error body at the exact byte limit', async () => {
  const body = errorBody + ' '.repeat(4096 - Buffer.byteLength(errorBody));
  const fetchRequest = fetcher().mockResolvedValueOnce(page()).mockResolvedValueOnce(unauthorized(body));
  await expect(checkIngress(origin, fetchRequest)).resolves.toHaveLength(3);
});

it('rejects a missing API body', async () => {
  const fetchRequest = fetcher().mockResolvedValueOnce(page()).mockResolvedValueOnce(new Response(null, { status: 401, headers }));
  await expect(checkIngress(origin, fetchRequest)).rejects.toThrow('missing its error body');
  expect(fetchRequest).toHaveBeenCalledTimes(2);
});

it('limits endless small chunks and does not wait for stuck cancellation', async () => {
  const cancel = vi.fn(() => new Promise<void>(() => {}));
  const stream = new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(128)); }, cancel });
  const fetchRequest = fetcher().mockResolvedValueOnce(page()).mockResolvedValueOnce(new Response(stream, { status: 401, headers }));
  await expect(checkIngress(origin, fetchRequest)).rejects.toThrow('exceeded the check size limit');
  expect(cancel).toHaveBeenCalledOnce();
  expect(fetchRequest).toHaveBeenCalledTimes(2);
});

it.each(['headers', 'body'])('enforces the deadline while waiting for %s', async stage => {
  vi.useFakeTimers();
  const cancel = vi.fn();
  const response = new Response(new ReadableStream({ cancel }), { status: 401, headers });
  const fetchRequest = fetcher().mockResolvedValueOnce(page()).mockImplementationOnce(async () => stage === 'headers'
    ? new Promise<Response>(() => {}) : response);
  const pending = expect(checkIngress(origin, fetchRequest)).rejects.toThrow('Ingress check timed out.');
  await vi.advanceTimersByTimeAsync(10001);
  await pending;
  expect(fetchRequest).toHaveBeenCalledTimes(2);
  expect(fetchRequest.mock.calls[1][1]?.signal?.aborted).toBe(true);
  if (stage === 'body') expect(cancel).toHaveBeenCalledOnce();
});

it('discards a late response after the deadline instead of continuing', async () => {
  vi.useFakeTimers();
  let deliver!: (response: Response) => void;
  const cancel = vi.fn();
  const fetchRequest = fetcher().mockImplementationOnce(() => new Promise<Response>(resolve => { deliver = resolve; }));
  const pending = expect(checkIngress(origin, fetchRequest)).rejects.toThrow('Ingress check timed out.');
  await vi.advanceTimersByTimeAsync(10001);
  await pending;
  deliver(new Response(new ReadableStream({ cancel }), { headers: { 'Content-Type': 'text/html' } }));
  await vi.advanceTimersByTimeAsync(0);
  expect(cancel).toHaveBeenCalledOnce();
  expect(fetchRequest).toHaveBeenCalledOnce();
});

it('ignores cancellation rejection and sanitizes raw network errors', async () => {
  const cancel = vi.fn().mockRejectedValue(new Error('private-cancellation'));
  const fetchRequest = fetcher().mockResolvedValueOnce(new Response(new ReadableStream({ cancel }), {
    headers: { 'Content-Type': 'text/html' },
  })).mockRejectedValueOnce(new Error('private-network-details'));
  await expect(checkIngress(origin, fetchRequest)).rejects.toThrow('Could not verify ingress. Check HTTPS connectivity and the application response.');
  expect(fetchRequest).toHaveBeenCalledTimes(2);
  expect(cancel).toHaveBeenCalledOnce();
});

it('rejects invalid UTF-8 without echoing the response', async () => {
  const fetchRequest = fetcher().mockResolvedValueOnce(page()).mockResolvedValueOnce(new Response(new Uint8Array([0xff]), { status: 401, headers }));
  await expect(checkIngress(origin, fetchRequest)).rejects.toThrow('Could not verify ingress.');
});

it('importing the script is inert even when the configured environment is hostile', async () => {
  const { stdout, stderr } = await execute(process.execPath, ['-e', `
    global.fetch = () => { throw new Error('must not fetch on import'); };
    process.env.ECOCOIN_ORIGIN = 'invalid-private-origin';
    require('./scripts/check-ingress');
  `]);
  expect(stdout).toBe('');
  expect(stderr).toBe('');
});

it('the CLI rejects arguments and invalid origins without printing private input', async () => {
  for (const args of [[], ['https://user:private@example.test']]) {
    await expect(execute(process.execPath, ['scripts/check-ingress.js', ...args], {
      timeout: 5000, env: { SystemRoot: process.env.SystemRoot, NODE_ENV: 'test', ECOCOIN_ORIGIN: 'https://user:private@example.test' },
    })).rejects.toMatchObject({ code: 1, stdout: '', stderr: expect.not.stringContaining('private') });
  }
});

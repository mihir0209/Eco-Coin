'use strict';

// Deliberately independent of app/database modules, dotenv and operational credentials.
class CommandError extends Error {}
const checks = [
  { path: '/login', page: true, result: 'Login endpoint returned HTTP 200 HTML.' },
  { path: '/api/auth/session', result: 'Anonymous session request rejected with no-store.' },
  { path: '/api/dashboard', result: 'Anonymous dashboard request rejected with no-store.' },
];

function requireOrigin(value) {
  const url = typeof value === 'string' && URL.canParse(value) ? new URL(value) : null;
  if (url?.protocol !== 'https:' || value !== url.origin) {
    throw new CommandError('Set ECOCOIN_ORIGIN to the exact HTTPS origin, without a trailing slash.');
  }
  return url.origin;
}

function hasNoStore(value) {
  if (!value || value.length > 1024) return false;
  const directives = [];
  let start = 0, quoted = false;
  for (let i = 0; i < value.length; i++) {
    if (quoted && value[i] === '\\') { i++; continue; }
    if (value[i] === '"') quoted = !quoted;
    if (value[i] === ',' && !quoted) {
      directives.push(value.slice(start, i));
      start = i + 1;
    }
  }
  directives.push(value.slice(start));
  return !quoted && directives.some(directive => directive.trim().toLowerCase() === 'no-store');
}

async function checkEndpoint(origin, check, fetchRequest) {
  const controller = new AbortController();
  let response, reader, timer;
  // Cancellation must not extend the deadline, even for an uncooperative body.
  function discardBody() {
    try {
      const cancellation = reader ? reader.cancel() : response?.body?.cancel();
      void cancellation?.catch(() => {});
    } catch { /* Neither cleanup nor an untrusted error may change the result. */ }
    try { reader?.releaseLock(); } catch { /* A pending read may still hold the lock. */ }
  }
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new CommandError('Ingress check timed out.'));
      controller.abort();
    }, 10000);
  });
  const inspect = async () => {
    try {
      response = await fetchRequest(new URL(check.path, origin), {
        method: 'GET', credentials: 'omit', redirect: 'manual', cache: 'no-store',
        referrerPolicy: 'no-referrer', signal: controller.signal,
        headers: { Accept: check.page ? 'text/html' : 'application/json' },
      });
      controller.signal.throwIfAborted();
      if (response.status >= 300 && response.status < 400) {
        throw new CommandError('Ingress redirected. Provider protection or a different canonical origin prevents app verification. No redirect was followed.');
      }
      const mime = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
      if (check.page) {
        if (response.status !== 200 || mime !== 'text/html') {
          throw new CommandError('Login endpoint did not return HTTP 200 HTML.');
        }
        return;
      }
      if (response.status !== 401 || mime !== 'application/json' || !hasNoStore(response.headers.get('cache-control'))) {
        throw new CommandError('Anonymous API response did not match the expected uncached authentication error.');
      }
      if (!response.body) throw new CommandError('Anonymous API response was missing its error body.');
      reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8', { fatal: true });
      let size = 0, text = '';
      for (;;) {
        const chunk = await reader.read();
        controller.signal.throwIfAborted();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > 4096) throw new CommandError('Anonymous API response exceeded the check size limit.');
        text += decoder.decode(chunk.value, { stream: true });
      }
      text += decoder.decode();
      const payload = JSON.parse(text);
      if (!payload || Array.isArray(payload) || Object.keys(payload).length !== 2
        || payload.success !== false || payload.error !== 'Authentication required') {
        throw new CommandError('Anonymous API response did not match the expected authentication error.');
      }
    } finally { discardBody(); }
  };
  try {
    await Promise.race([inspect(), deadline]);
  } catch (error) {
    if (error instanceof CommandError) throw error;
    throw new CommandError('Could not verify ingress. Check HTTPS connectivity and the application response.');
  } finally {
    clearTimeout(timer);
    controller.abort();
    discardBody();
  }
}

/** @param {string | undefined} value @param {typeof fetch} fetchRequest */
async function checkIngress(value, fetchRequest = fetch) {
  const origin = requireOrigin(value);
  for (const check of checks) await checkEndpoint(origin, check, fetchRequest);
  return checks.map(check => check.result);
}

async function main() {
  if (process.argv.length !== 2) throw new CommandError('Use ops:ingress without arguments; set ECOCOIN_ORIGIN in the process environment.');
  const results = await checkIngress(process.env.ECOCOIN_ORIGIN);
  for (const result of results) console.log(result);
  console.log('Read-only ingress checks passed. Database and signed-in workflows were not tested.');
}

if (require.main === module) main().catch(error => {
  console.error(error instanceof CommandError ? error.message : 'Ingress check failed.');
  process.exitCode = 1;
});
module.exports = { checkIngress };

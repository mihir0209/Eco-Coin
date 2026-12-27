'use strict';

const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { existsSync } = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const cases = [
  { name: 'production with forced opt-in', mode: 'start', flag: '1', deploy: undefined, port: 3222 },
  { name: 'dev opt-out', mode: 'dev', flag: '0', port: 3220 },
  { name: 'simulated preview', mode: 'dev', flag: '1', deploy: 'preview', port: 3221 },
];

function childEnvironment(entry) {
  const environment = Object.fromEntries(
    ['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR']
      .filter((key) => process.env[key])
      .map((key) => [key, process.env[key]]),
  );
  Object.assign(environment, {
    NODE_ENV: entry.mode === 'start' ? 'production' : 'development',
    ECOCOIN_LIFECYCLE_POC: entry.flag,
    ...(entry.deploy ? { VERCEL_ENV: entry.deploy } : {}),
    MONGODB_URI: 'memory',
    ATTESTATION_SECRET: randomBytes(32).toString('hex'),
    NEXT_TELEMETRY_DISABLED: '1',
  });
  return environment;
}

async function verifyDeniedRequest(entry, browser) {
  const command = entry.mode === 'start'
    ? [require.resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(entry.port)]
    : [require.resolve('next/dist/bin/next'), 'dev', '--hostname', '127.0.0.1', '--port', String(entry.port)];
  const child = spawn(process.execPath, command, {
    cwd: root,
    env: childEnvironment(entry),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const output = [];
  child.stdout.on('data', (chunk) => output.push(String(chunk)));
  child.stderr.on('data', (chunk) => output.push(String(chunk)));
  const exited = once(child, 'exit');
  void exited.catch(() => undefined);
  try {
    const target = `http://127.0.0.1:${entry.port}/lifecycle-research`;
    let status = null;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try {
        const response = await fetch(target);
        status = response.status;
        break;
      } catch {
        if (child.exitCode !== null) break;
        await delay(200);
      }
    }
    if (status === null) {
      throw new Error(`${entry.name} server exited before responding.\n${output.join('')}`);
    }
    assert.equal(status, 404, `${entry.name} should return HTTP 404 before rendering client content`);
    const page = await browser.newPage();
    try {
      const response = await page.goto(target, { waitUntil: 'domcontentloaded' });
      assert.equal(response?.status(), 404);
      assert.equal(await page.getByRole('heading', { name: /What does the measured series say/ }).count(), 0);
    } finally {
      await page.close();
    }
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await Promise.race([exited, delay(3000)]);
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
      await exited;
    }
  }
}

async function main() {
  if (!existsSync(path.join(root, '.next', 'BUILD_ID'))) {
    throw new Error('Build the application before running production/test/preview route-fence smoke.');
  }
  const browser = await chromium.launch({ headless: true });
  try {
    for (const entry of cases) await verifyDeniedRequest(entry, browser);
    process.stdout.write('Lifecycle route-fence smoke passed: production-with-flag=404, dev opt-out=404, preview=404 before client render.\n');
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  process.stderr.write(`Lifecycle environment smoke failed: ${error.stack ?? error.message}\n`);
  process.exitCode = 1;
});

'use strict';

const { readdirSync } = require('node:fs');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const path = require('node:path');

const supported = process.platform === 'win32' || process.platform === 'linux' || process.platform === 'darwin';
if (!supported) throw new Error('The loopback research workbench launcher requires Windows, macOS, or Linux.');

const unexpectedEnvironmentFiles = readdirSync(path.resolve(__dirname, '..'))
  .filter(file => file.startsWith('.env') && file !== '.env.example');
if (unexpectedEnvironmentFiles.length > 0) {
  throw new Error(`Move local environment files outside the project before starting the workbench: ${unexpectedEnvironmentFiles.join(', ')}`);
}

const keys = ['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR'];
const env = Object.fromEntries(keys.filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
Object.assign(env, {
  NODE_ENV: 'development',
  ECOCOIN_LIFECYCLE_POC: '1',
  MONGODB_URI: 'memory',
  ATTESTATION_SECRET: randomBytes(32).toString('hex'),
  NEXT_TELEMETRY_DISABLED: '1',
});

const child = spawn(process.execPath, [
  require.resolve('next/dist/bin/next'), 'dev', '--hostname', '127.0.0.1', '--port', '3210',
], {
  cwd: path.resolve(__dirname, '..'),
  env,
  stdio: 'inherit',
  windowsHide: true,
});

const exited = once(child, 'exit');
void exited.catch(() => undefined);
let stopping = false;
async function stop(signal) {
  if (stopping) return;
  stopping = true;
  if (child.exitCode === null && child.signalCode === null) child.kill(signal);
  await exited;
}

process.once('SIGINT', () => { void stop('SIGINT'); });
process.once('SIGTERM', () => { void stop('SIGTERM'); });
child.once('error', (error) => {
  process.stderr.write(`Could not start the local workbench: ${error.message}\n`);
  process.exitCode = 1;
});
child.once('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exitCode = code ?? 1;
});

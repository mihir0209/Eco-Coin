'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdirSync, readdirSync } = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright');

const authority = '127.0.0.1';
const port = 3210;
const url = `http://${authority}:${port}/lifecycle-research`;
const screenshotDirectory = process.argv.includes('--screenshots') ? path.resolve(__dirname, '..', '.impeccable', 'review') : null;
let child;
let childExit;
let browser;
const childLogs = [];

function cleanChildEnvironment() {
  return Object.fromEntries(
    ['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR']
      .filter((key) => process.env[key])
      .map((key) => [key, process.env[key]]),
  );
}

async function waitForServer() {
  let lastStatus = null;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const response = await fetch(url);
      if (response.status === 200) return response;
      lastStatus = response.status;
      await response.arrayBuffer();
    } catch {
      if (child.exitCode !== null) throw new Error(`Lifecycle workbench process exited: ${child.exitCode}`);
    }
    if (child.exitCode !== null) throw new Error(`Lifecycle workbench process exited: ${child.exitCode}`);
    await delay(200);
  }
  throw new Error(`Lifecycle workbench did not return HTTP 200 on the expected IPv4 loopback authority (last status: ${lastStatus ?? 'unreachable'}).`);
}

async function waitForNotebookCount(page, expectedCount) {
  await page.waitForFunction((count) => {
    const value = document.querySelector('.lab-notebook-snapshot > div:first-child strong')?.textContent?.trim();
    return value === String(count);
  }, expectedCount);
}

async function main() {
  const root = path.resolve(__dirname, '..');
  const envFiles = readdirSync(root).filter((file) => file.startsWith('.env') && file !== '.env.example');
  if (envFiles.length > 0) throw new Error(`Move local environment files outside the project before smoke testing: ${envFiles.join(', ')}`);
  const env = {
    ...cleanChildEnvironment(),
    NODE_ENV: 'development',
    ECOCOIN_LIFECYCLE_POC: '1',
    MONGODB_URI: 'memory',
    ATTESTATION_SECRET: randomUUID().replace(/-/g, '').repeat(2),
    NEXT_TELEMETRY_DISABLED: '1',
  };
  child = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'dev', '--hostname', authority, '--port', String(port)], {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  childExit = once(child, 'exit');
  void childExit.catch(() => undefined);
  child.stdout.on('data', (chunk) => childLogs.push(String(chunk)));
  child.stderr.on('data', (chunk) => childLogs.push(String(chunk)));

  const serverResponse = await waitForServer();
  assert.equal(serverResponse.status, 200, 'the allowed local request should render the actual inherited layout');
  assert.match(serverResponse.headers.get('cache-control') ?? '', /no-store/);

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1240, height: 1100 } });
  const page = await context.newPage();
  const requests = [];
  page.on('request', (request) => requests.push(request.url()));
  page.on('request', (request) => {
    const requestUrl = new URL(request.url());
    if (requestUrl.pathname === '/favicon.ico') request.abort();
  });

  const response = await page.goto(url, { waitUntil: 'networkidle', timeout: 90000 });
  assert.equal(response.status(), 200);
  assert.match(await page.title(), /Lifecycle research workbench/);
  await page.getByRole('heading', { name: /What does the measured series say/ }).waitFor();
  await page.getByRole('button', { name: /Cell RW9/ }).waitFor();
  await page.getByRole('table', { name: /Every plotted observation and its source index for NASA cell RW9/ }).waitFor();
  await page.getByRole('slider', { name: /As-of origin/ }).waitFor();
  if (screenshotDirectory) {
    mkdirSync(screenshotDirectory, { recursive: true });
    await page.screenshot({ path: path.join(screenshotDirectory, 'research-desktop.png'), fullPage: true, animations: 'disabled' });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.screenshot({ path: path.join(screenshotDirectory, width === 320 ? 'research-narrow.png' : 'research-mobile.png'), fullPage: true, animations: 'disabled' });
    }
    await page.setViewportSize({ width: 1240, height: 1100 });
  }
  await page.getByRole('button', { name: /New lab notebook/ }).click();
  if (screenshotDirectory) {
    await page.screenshot({ path: path.join(screenshotDirectory, 'research-notebook-entry.png'), fullPage: true, animations: 'disabled' });
  }

  const name = `Smoke bench ${randomUUID().slice(0, 6)}`;
  await page.getByLabel('Specimen label').fill(name);
  await page.getByLabel('Procedure identifier').fill('SOP / CAP-REF v1');
  await page.getByLabel(/Baseline capacity/).fill('2500.000');
  await page.getByLabel(/complete CAP-REF v1 baseline/).check();
  await page.getByRole('button', { name: 'Save notebook and baseline' }).click();
  await page.getByRole('heading', { name, exact: true }).waitFor();
  await waitForNotebookCount(page, 1);
  if (screenshotDirectory) {
    await page.screenshot({ path: path.join(screenshotDirectory, 'research-notebook-record.png'), fullPage: true, animations: 'disabled' });
  }

  const capacities = ['2450', '2400', '2300', '2250', '2000'];
  for (const [index, capacity] of capacities.entries()) {
    await page.getByRole('button', { name: 'Add measured test' }).click();
    await page.getByLabel(/Measured reference capacity/).fill(capacity);
    await page.getByLabel(/complete CAP-REF v1 reference-capacity result/).check();
    await page.getByRole('button', { name: 'Save reference test' }).click();
    await page.getByRole('heading', { name, exact: true }).waitFor();
    await waitForNotebookCount(page, index + 2);
  }
  assert.equal(await page.locator('.lab-notebook-view .model-summary-threshold_reached').count(), 2);
  await page.getByText(/80% threshold already measured/).first().waitFor();

  await page.evaluate(({ storageKey, notebookName }) => {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) throw new Error('Smoke notebook storage was not written.');
    const store = JSON.parse(raw);
    const notebook = store.experiments.find((experiment) => experiment.name === notebookName);
    if (!notebook) throw new Error('Smoke notebook was not found in local storage.');
    notebook.measurements.push(...Array.from({ length: 45 }, (_, index) => (1999 - index) * 1000));
    window.localStorage.setItem(storageKey, JSON.stringify(store));
  }, { storageKey: 'ecocoin-lifecycle-poc:v1', notebookName: name });
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name }).click();
  await page.getByRole('heading', { name, exact: true }).waitFor();
  await waitForNotebookCount(page, 51);
  const measurementTable = page.getByRole('table', { name: `Local measured capacities for ${name}` });
  await measurementTable.getByRole('row').nth(2).waitFor();
  await page.getByRole('button', { name: 'Next notebook measurements' }).click();
  await page.getByRole('row', { name: /50 1,955 mAh/ }).waitFor();
  await page.getByRole('button', { name: 'Previous notebook measurements' }).click();

  const browserFetches = requests.map((requestUrl) => new URL(requestUrl));
  assert.equal(browserFetches.some((requestUrl) => requestUrl.pathname.startsWith('/api/')), false);
  assert.equal(browserFetches.some((requestUrl) => requestUrl.origin !== `http://${authority}:${port}`), false);

  for (const width of [320, 360, 390, 768, 1240]) {
    await page.setViewportSize({ width, height: width < 400 ? 844 : 1000 });
    const layout = await page.evaluate(() => {
      const text = [...document.querySelectorAll('.research-header-meta, .rail-section-heading, .section-subtitle, .selected-source-hash, .model-name, .status-pill, .research-footer')]
        .find(element => parseFloat(getComputedStyle(element).fontSize) < 12);
      const target = [...document.querySelectorAll('.specimen-button, .notebook-list-button, .notebook-list-pagination button, .source-details summary, .new-notebook-button, .model-choice-row button, .origin-stepper button, .quiet-icon-button, .danger-icon-button, .primary-action, .secondary-action, .danger-action')]
        .find(element => { const box = element.getBoundingClientRect(); return box.width > 0 && (box.width < 44 || box.height < 44); });
      return {
        overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        text: text?.innerText ?? null,
        target: target?.innerText || target?.getAttribute('aria-label') || null,
      };
    });
    assert.equal(layout.overflow, false, `the workbench must not have page-level overflow at ${width} CSS px`);
    assert.equal(layout.text, null, `research metadata must be at least 12px at ${width} CSS px`);
    assert.equal(layout.target, null, `research actions must be 44px at ${width} CSS px`);
  }
  await page.setViewportSize({ width: 1240, height: 1100 });

  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: /What does the measured series say/ }).waitFor();
  await page.getByRole('button', { name }).waitFor();
  assert.equal(await page.locator('.local-indicator').count(), 1);
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('skip-link')), true);
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'research-main');
  const focusStyle = await page.evaluate(() => {
    const { outlineStyle, outlineWidth } = getComputedStyle(document.activeElement);
    return outlineStyle !== 'none' && outlineWidth !== '0px';
  });
  assert.equal(focusStyle, true, 'skip-link destination retains a visible keyboard focus outline');
  await page.getByRole('button', { name }).click();
  await page.getByRole('heading', { name, exact: true }).waitFor();

  const allPageText = await page.locator('body').innerText();
  assert.match(allPageText, /RESEARCH ONLY/);
  assert.match(allPageText, /additional reference-test occasions/i);
  assert.doesNotMatch(allPageText, /account balance|eco-coins earned|recycle device/i);

  await browser.close();
  browser = null;
  process.stdout.write(`Lifecycle workbench smoke passed (disabled=404, preview=404, lab append persisted, local requests only, no overflow and readable 44px targets at 320/360/390/768/1240px).\n`);
}

async function cleanup() {
  if (browser) await browser.close();
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill('SIGTERM');
    await Promise.race([childExit, delay(3000)]);
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
      await childExit;
    }
  }
}

main().catch((error) => {
  process.stderr.write(`Lifecycle smoke failed: ${error.stack ?? error.message}\n`);
  if (child) process.stderr.write(logsForChild(child) + '\n');
  process.exitCode = 1;
}).finally(cleanup);

function logsForChild(server) {
  const status = server.exitCode === null ? 'Workbench dev server is stopped during cleanup.' : `Workbench dev server exited with code ${server.exitCode}.`;
  const recentLogs = childLogs.join('').trim().split(/\r?\n/u).slice(-40).join('\n');
  return recentLogs ? `${status}\n${recentLogs}` : status;
}

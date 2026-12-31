'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chromium } = require('playwright');
const { withProduction, childEnvironment } = require('./smoke-production');

function certificate() {
  const dir = mkdtempSync(join(tmpdir(), 'ecocoin-tls-'));
  const gitSSL = 'C:/Program Files/Git/usr/bin/openssl.exe';
  const openssl = process.platform === 'win32' && existsSync(gitSSL) ? gitSSL : 'openssl';
  try {
    execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
      '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', 'key.pem', '-out', 'cert.pem'],
    { cwd: dir, env: childEnvironment, stdio: 'ignore', timeout: 10000, windowsHide: true });
    return { cert: readFileSync(join(dir, 'cert.pem')), key: readFileSync(join(dir, 'key.pem')) };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// The two servers share MongoDB and a signing key. Keep the public authority on the TLS side.
async function ingress(start) {
  const servers = [];
  let next = 0;
  const proxy = https.createServer(certificate(), (req, res) => {
    if (!servers.length || req.headers.host !== `127.0.0.1:${proxy.address().port}`) {
      res.writeHead(403).end();
      return;
    }
    const index = next++ % servers.length;
    const headers = { ...req.headers, 'x-forwarded-host': req.headers.host, 'x-forwarded-proto': 'https',
      'x-forwarded-port': String(proxy.address().port), 'x-forwarded-for': '127.0.0.1' };
    const upstream = http.request(servers[index], { method: req.method, path: req.url, headers }, response => {
      res.writeHead(response.statusCode, { ...response.headers, 'x-test-instance': String(index) });
      response.pipe(res);
    });
    upstream.on('error', () => res.destroy());
    req.pipe(upstream);
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  const origin = `https://127.0.0.1:${proxy.address().port}`;
  const close = () => {
    proxy.close();
    proxy.closeAllConnections();
  };
  try {
    servers.push(await start(origin), await start(origin));
    return { origin, close };
  } catch (error) { close(); throw error; }
}

// A static QR for the disposable SMOKE001-0100 fixture. Chromium runs the real scanner against a canvas stream.
function simulatedCamera() {
  const rows = [
    '111111101011101111111', '100000100011001000001', '101110101101001011101',
    '101110101100101011101', '101110101001001011101', '100000100111101000001',
    '111111101010101111111', '000000000001100000000', '111100101111110011101',
    '010101010100100011000', '001001111101011000011', '100010000110010011001',
    '101110111100101100100', '000000001000110110111', '111111100000000011100',
    '100000100000100101110', '101110100001010001010', '101110101111110100110',
    '101110101000100101000', '100000101110001100001', '111111101010001110000',
  ];
  navigator.mediaDevices.getUserMedia = async () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 464;
    const ctx = canvas.getContext('2d');
    const stream = canvas.captureStream(10);
    window.testTrack = stream.getVideoTracks()[0];
    function draw() {
      if (window.testTrack.readyState === 'ended') return;
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, 464, 464);
      ctx.fillStyle = 'black';
      rows.forEach((row, y) => [...row].forEach((bit, x) => {
        if (bit === '1') ctx.fillRect((x + 4) * 16, (y + 4) * 16, 16, 16);
      }));
      requestAnimationFrame(draw);
    }
    draw();
    return stream;
  };
}

const button = (page, name) => page.getByRole('button', { name, exact: true });
const tab = (page, name) => page.getByRole('tab', { name });
const field = (page, name) => page.getByLabel(name, { exact: true });
const heading = (page, name) => page.getByRole('heading', { name, exact: true }).waitFor();
const settings = page => button(page, 'Account settings').click();
const screenshots = process.argv.includes('--screenshots') ? mkdtempSync(join(tmpdir(), 'ecocoin-screens-')) : null;
const reviewScreenshots = process.argv.includes('--review-screenshots') ? join(__dirname, '..', '.impeccable', 'review') : null;
if (reviewScreenshots) mkdirSync(reviewScreenshots, { recursive: true });

async function layouts(page, view) {
  for (const width of [320, 375, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: width < 400 ? 740 : 900 });
    await page.evaluate(() => document.fonts.ready);
    const layout = await page.evaluate(() => {
      const root = document.documentElement;
      const panels = document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="tabpanel"], details[open]');
      const overflow = [...panels].find(panel => panel.scrollWidth > panel.clientWidth + 1);
      return {
        fits: root.scrollWidth <= innerWidth && !overflow,
        document: root.scrollWidth,
        viewport: innerWidth,
        panel: overflow && {
          role: overflow.getAttribute('role') || 'details',
          width: overflow.scrollWidth,
          client: overflow.clientWidth,
        },
      };
    });
    const panelOverflow = layout.panel ? `, ${layout.panel.role} ${layout.panel.width}px inside ${layout.panel.client}px` : '';
    assert(layout.fits, `${view} overflows at ${width}px (document ${layout.document}px, viewport ${layout.viewport}px${panelOverflow})`);
    if (view === 'device') {
      const headerLayout = await page.locator('.owner-header').evaluate(header => {
        const centerY = box => box.top + box.height / 2;
        const brand = header.querySelector('.brand-lockup').getBoundingClientRect();
        const balanceUnit = header.querySelector('.owner-balance-unit').getBoundingClientRect();
        const controls = [...header.querySelectorAll('.owner-header-actions button')].map(button => button.getBoundingClientRect());
        return {
          usableTargets: controls.length === 3 && controls.every((box, index) =>
            box.width >= 44 && box.height >= 44 && Math.abs(centerY(box) - centerY(controls[0])) < 2 &&
            (index === 0 || box.left - controls[index - 1].right >= 0)),
          visibleUnit: balanceUnit.width > 0 && balanceUnit.right <= controls[0].right,
          compactRow: brand.right <= controls[0].left && Math.abs(centerY(brand) - centerY(controls[0])) < 2,
          wideRowAligned: brand.right < controls[0].left && Math.abs(centerY(brand) - centerY(controls[0])) < 2,
          accountLabel: header.querySelector('.account-menu-trigger > span.truncate')?.getBoundingClientRect().width ?? 0,
          accountAvatar: header.querySelector('.account-menu-trigger [data-slot="avatar"]')?.getBoundingClientRect().width ?? 0,
        };
      });
      assert(headerLayout.usableTargets, `Header actions wrapped, crowded, or fell below 44px at ${width}px`);
      assert(headerLayout.visibleUnit, `Points unit is hidden or overflows its control at ${width}px`);
      assert(width <= 390 ? headerLayout.compactRow : headerLayout.wideRowAligned,
        `Header brand and action rows are misaligned at ${width}px`);
      if (width <= 390) assert.equal(headerLayout.accountLabel, 0, `Account label occupies compact header space at ${width}px`);
      assert(headerLayout.accountAvatar >= 24, `Account control is missing at ${width}px`);
      const recycleHeight = await page.getByRole('button', { name: 'Record recycling' }).evaluate(button => button.getBoundingClientRect().height);
      assert(recycleHeight >= 44, `Record recycling target is ${recycleHeight}px at ${width}px`);
    }
    const reviewFilename = ({
      device: { 320: 'user-320.png', 375: 'mobile.png', 1440: 'desktop.png' },
      register: { 1440: 'registration-desktop.png' },
      login: { 375: 'login-mobile.png' },
      account: { 1440: 'account-settings-dialog.png' },
      landing: { 375: 'landing-mobile.png', 1440: 'landing-desktop.png' },
      owner: { 375: 'owner-mobile.png', 1440: 'owner-desktop.png' },
      history: { 1440: 'history-desktop.png' },
      rewards: { 1440: 'offers-desktop.png' },
    }[view] || {})[width];
    if (screenshots || reviewScreenshots && reviewFilename) {
      const screenshot = screenshots ? join(screenshots, `${view}-${width}.png`) : join(reviewScreenshots, reviewFilename);
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });
      await page.screenshot({ path: screenshot, animations: 'disabled',
        fullPage: !await page.locator('[role=dialog], [role=alertdialog]').count(), maskColor: '#d2dfd7',
        style: '.app-skip-link { visibility: hidden !important; }',
        mask: [page.locator('details[open] dd.font-mono, code, input[type=password], input[name=code]'), page.locator('.account-dialog [data-slot="dialog-description"]')] });
      if (screenshots && reviewScreenshots && reviewFilename) copyFileSync(screenshot, join(reviewScreenshots, reviewFilename));
    }
  }
  await page.setViewportSize({ width: 375, height: 740 });
}

async function enterAccount(page, origin, email, password, name) {
  await page.goto(origin + (name ? '/register' : '/login'));
  if (name) await field(page, 'Full name').fill(name);
  await field(page, 'Email').fill(email);
  await field(page, 'Password').fill(password);
  if (name) await field(page, 'Confirm password').fill(password);
  if (name) await page.getByRole('checkbox').check();
  await button(page, name ? 'Create account' : 'Sign in').click();
  await heading(page, 'Your record, thread by thread.');
  await tab(page, 'Devices').waitFor();
}

async function confirm(page, action, password) {
  await button(page, action).click();
  await field(page, 'Current password').fill(password);
  await button(page, action).click();
}

async function sharedLimit(request, origin) {
  // Duplicate registration is cheap and counts toward the same four-attempt budget on both instances.
  for (let attempt = 0; attempt < 2; attempt++) {
    const startWindow = Math.floor(Date.now() / 300000);
    const data = { name: 'Shared budget', email: `${randomUUID()}@example.test`, password: randomUUID() };
    const results = [];
    for (let i = 0; i < 6; i++) {
      const result = await request.post(`${origin}/api/auth/register`, { headers: { Origin: origin }, data });
      results.push({ status: result.status(), backend: result.headers()['x-test-instance'], wait: Number(result.headers()['retry-after']) });
    }
    if (startWindow !== Math.floor(Date.now() / 300000)) continue;
    assert.deepEqual(results.map(r => r.status), [201, 400, 400, 400, 429, 429]);
    assert.equal(new Set(results.slice(-2).map(r => r.backend)).size, 2);
    assert(results.slice(-2).every(r => r.wait > 0 && r.wait <= 300));
    return;
  }
  throw new Error('Could not complete a single attempt window');
}

let step = 'starting the disposable production servers';
async function run({ start, db, code, rewardId, signal }) {
  const { origin, close } = await ingress(start);
  let browser;
  try {
    step = 'launching Chromium';
    browser = await chromium.launch({ headless: true });
    signal.addEventListener('abort', () => void browser.close(), { once: true });
    const context = () => browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 375, height: 740 }, reducedMotion: 'reduce' });
    const first = await context(), second = await context();
    const page = await first.newPage(), other = await second.newPage();
    const errors = [];
    for (const tab of [page, other]) {
      tab.setDefaultTimeout(10000);
      tab.on('pageerror', error => errors.push(error.name));
    }
    step = 'checking the anonymous public landing route';
    await page.goto(origin);
    await page.locator('#landing-title').waitFor();
    assert.equal(await page.getByRole('link', { name: 'Create your record' }).count(), 2);
    assert.equal(await page.getByText(/You enter it\. Eco-Coin doesn’t collect or verify a handoff/).count(), 1);
    await layouts(page, 'landing');
    step = 'checking the shared registration budget';
    await sharedLimit(second.request, origin);
    await second.clearCookies();
    const email = `${randomUUID()}@example.test`, password = randomUUID(), replacement = randomUUID();
    step = 'creating an owner and signing in on a second browser';
    await page.addInitScript(simulatedCamera);
    await page.goto(origin + '/register');
    await heading(page, 'Create an account');
    await layouts(page, 'register');
    await enterAccount(page, origin, email, password, 'Taylor Green');
    await layouts(page, 'empty');
    const owner = await db.collection('users').findOne({ email });
    const storageKey = `ecocoin_redemption:${owner._id}`;
    const pending = () => page.evaluate(key => localStorage.getItem(key), storageKey);
    const cookie = (await first.cookies(origin)).find(c => c.name === 'eco_session');
    assert(cookie?.secure && cookie.httpOnly && cookie.sameSite === 'Strict');
    assert(await page.evaluate(() => window.isSecureContext && !document.cookie.includes('eco_session')));
    await enterAccount(other, origin, email, password);

    step = 'falling back to manual entry after camera denial';
    await other.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Camera denied', 'NotAllowedError'); };
    });
    await button(other, 'Add device').click();
    await tab(other, 'Scan QR').click();
    await other.getByRole('alert').filter({ hasText: /Camera unavailable/ }).waitFor();
    await layouts(other, 'camera-denied');
    await field(other, 'Manufacturer code').fill('SHORT');
    assert(await button(other, 'Register device').isDisabled());
    await field(other, 'Manufacturer code').fill('UNKNOWN1-0001');
    await button(other, 'Register device').click();
    await other.getByText('Device code not found').waitFor();
    await button(other, 'Close').click();

    step = 'saving a recovery code';
    await settings(page);
    await heading(page, 'Account settings');
    if (reviewScreenshots) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.screenshot({ path: join(reviewScreenshots, 'account-settings-dialog.png'), animations: 'disabled', mask: [page.locator('.account-dialog [data-slot="dialog-description"]')] });
      await page.setViewportSize({ width: 375, height: 740 });
    }
    await layouts(page, 'account');
    await confirm(page, 'Create recovery code', password);
    await heading(page, 'Save your recovery code');
    const savedCode = await page.locator('dialog code, [role=dialog] code').innerText();
    assert(/^[a-f0-9]{48}$/.test(savedCode.replaceAll(' ', '')));
    await button(page, 'I’ve saved it').click();
    await settings(page);
    await button(page, 'Replace recovery code').waitFor();
    assert.equal(await page.getByRole('dialog').locator('code').count(), 0);
    await button(page, 'Close').click();

    step = 'scanning a simulated QR and closing the camera';
    await button(page, 'Add device').click();
    if (reviewScreenshots) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.screenshot({ path: join(reviewScreenshots, 'add-device-dialog.png'), animations: 'disabled' });
      await page.setViewportSize({ width: 375, height: 740 });
      await page.screenshot({ path: join(reviewScreenshots, 'add-device-mobile.png'), animations: 'disabled' });
    }
    const scripts = () => page.evaluate(() => performance.getEntriesByType('resource')
      .filter(entry => new URL(entry.name).pathname.endsWith('.js')).map(entry => entry.name));
    const beforeScan = new Set(await scripts());
    await tab(page, 'Scan QR').click();
    await heading(page, 'Device added');
    await page.waitForFunction(() => window.testTrack?.readyState === 'ended');
    const loadedOnScan = (await scripts()).filter(url => !beforeScan.has(url));
    assert(loadedOnScan.length, 'Expected deferred scanner scripts');
    console.log('Scripts first loaded on scan:', loadedOnScan.map(url => new URL(url).pathname).join(', '));
    await button(page, 'View devices').click();
    await button(page, 'Record recycling').waitFor();
    await layouts(page, 'device');

    step = 'displaying a device with an unusable stored credit';
    const setCredit = ecoCoins => db.collection('devices').updateOne({ userId: owner._id }, { $set: { ecoCoins } });
    await setCredit('100');
    await page.reload();
    await page.getByText(/Recycling credit unavailable/).waitFor();
    assert.equal(await button(page, 'Record recycling').count(), 0);
    await layouts(page, 'credit-review');
    await setCredit(100);
    await page.reload();
    await button(page, 'Record recycling').waitFor();

    step = 'checking a repeated manual claim and a recycling report';
    await button(page, 'Add device').click();
    await field(page, 'Manufacturer code').fill(code);
    await button(page, 'Register device').click();
    await page.getByText('Device code already registered').waitFor();
    await button(page, 'Close').click();
    await button(page, 'Record recycling').click();
    await layouts(page, 'confirm');
    await button(page, 'Confirm recycling').click();
    await heading(page, 'Points and receipts');
    const recyclingNotice = page.getByText(/Recycling recorded for .*100 Eco-Coins/);
    await recyclingNotice.waitFor();
    await layouts(page, 'recycled');
    assert.equal(await page.getByRole('list', { name: 'Points history' }).getByRole('listitem').count(), 2);

    step = 'checking a saved request from an older browser version';
    await tab(page, 'Offers').click();
    assert(await recyclingNotice.isHidden());
    assert.equal(await page.locator('main dd').last().innerText(), '200');
    await layouts(page, 'rewards');
    const redeemAt = cost => button(page, `Redeem Evaluation receipt only for ${cost} Eco-Coins`);
    const saveIntent = intent => page.evaluate(([key, value]) => localStorage.setItem(key, JSON.stringify(value)), [storageKey, intent]);
    await saveIntent({ rewardId: String(rewardId), key: randomUUID() });
    await page.reload();
    await tab(page, 'Offers').click();
    await button(page, 'Check for receipt').click();
    await page.getByText(/No receipt was found/).waitFor();
    assert.equal(await pending(), null);
    assert.equal(await db.collection('transactions').countDocuments({ type: 'redeem' }), 0);

    step = 'declining a changed price and refreshing the offer';
    const reprice = costInCoins => db.collection('rewards').updateOne({ _id: rewardId }, { $set: { costInCoins } });
    await reprice(80);
    const [declined] = await Promise.all([page.waitForResponse('**/api/rewards/redeem'), redeemAt(50).click()]);
    assert.equal(declined.status(), 412);
    await page.getByText(/The price changed/).waitFor();
    await redeemAt(80).waitFor();
    assert.equal(await pending(), null);
    await layouts(page, 'price-changed');

    step = 'recognizing a different price saved by another tab';
    const saved = { rewardId: String(rewardId), expectedCost: 65, key: randomUUID() };
    await saveIntent(saved);
    let attempts = 0;
    function countSubmissions(req) { if (req.url().endsWith('/api/rewards/redeem')) attempts++; }
    page.on('request', countSubmissions);
    await redeemAt(80).click();
    await page.getByText(/65 Eco-Coin request/).waitFor();
    await button(page, 'Retry pending redemption').waitFor();
    page.off('request', countSubmissions);
    assert.equal(attempts, 0);
    assert.deepEqual(JSON.parse(await pending()), saved);
    await reprice(50);
    await button(page, 'Retry pending redemption').click();
    await redeemAt(50).waitFor();
    await page.getByText(/The price changed/).waitFor();
    assert.equal(await pending(), null);
    assert.equal((await db.collection('users').findOne({ email })).totalEcoCoins, 200);
    assert.equal(await db.collection('transactions').countDocuments({ type: 'redeem' }), 0);

    step = 'serializing same-owner redemption clicks across tabs';
    const sameOwnerTab = await first.newPage();
    sameOwnerTab.setDefaultTimeout(10000);
    sameOwnerTab.on('pageerror', error => errors.push(error.name));
    await sameOwnerTab.goto(`${origin}/account`);
    await heading(sameOwnerTab, 'Your record, thread by thread.');
    await tab(sameOwnerTab, 'Offers').click();
    const sameOffer = cost => button(sameOwnerTab, `Redeem Evaluation receipt only for ${cost} Eco-Coins`);
    await sameOffer(50).waitFor();

    step = 'rejecting redemption without browser-wide coordination';
    let unsupportedRequests = 0;
    const countUnsupported = req => { if (req.url().endsWith('/api/rewards/redeem')) unsupportedRequests++; };
    sameOwnerTab.on('request', countUnsupported);
    await sameOwnerTab.route('**/api/rewards/redeem', route => route.abort('blockedbyclient'));
    try {
      await sameOwnerTab.evaluate(() => Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined }));
      await sameOffer(50).click();
      await sameOwnerTab.getByText('This browser cannot safely coordinate redemptions across tabs. Use a current browser to start or retry a redemption.', { exact: true }).waitFor();
      assert.equal(unsupportedRequests, 0);
      assert.equal(await pending(), null);
      await layouts(sameOwnerTab, 'unsupported-browser');
    } finally {
      await sameOwnerTab.evaluate(() => { delete navigator.locks; });
      sameOwnerTab.off('request', countUnsupported);
      await sameOwnerTab.unroute('**/api/rewards/redeem');
    }

    step = 'serializing concurrent retries of one pending request';
    await reprice(250);
    await saveIntent({ rewardId: String(rewardId), expectedCost: 250, key: randomUUID() });
    await Promise.all([page.reload(), sameOwnerTab.reload()]);
    await Promise.all([tab(page, 'Offers').click(), tab(sameOwnerTab, 'Offers').click()]);
    await Promise.all([button(page, 'Retry pending redemption').waitFor(), button(sameOwnerTab, 'Retry pending redemption').waitFor()]);
    let retryRequests = 0, releaseRejectedResponse, rejectedResponseReady, rejectedRouteDoneResolve;
    const rejectedResponseGate = new Promise(resolve => { releaseRejectedResponse = resolve; });
    const rejectedResponseSeen = new Promise(resolve => { rejectedResponseReady = resolve; });
    const rejectedRouteDone = new Promise(resolve => { rejectedRouteDoneResolve = resolve; });
    const countRetries = req => { if (req.url().endsWith('/api/rewards/redeem')) retryRequests++; };
    page.on('request', countRetries);
    sameOwnerTab.on('request', countRetries);
    await page.route('**/api/rewards/redeem', async route => {
      try {
        const response = await route.fetch();
        assert.equal(response.status(), 400);
        const body = await response.body();
        rejectedResponseReady();
        await rejectedResponseGate;
        await route.fulfill({ status: response.status(), headers: response.headers(), body });
      } finally { rejectedRouteDoneResolve(); }
    }, { times: 1 });
    await sameOwnerTab.route('**/api/rewards/redeem', route => route.abort('blockedbyclient'), { times: 1 });
    try {
      await button(page, 'Retry pending redemption').click();
      await rejectedResponseSeen;
      await button(sameOwnerTab, 'Retry pending redemption').click();
      await sameOwnerTab.getByText('Another tab is checking this saved request. Wait a moment, then retry if it remains pending.', { exact: true }).waitFor();
      assert.equal(retryRequests, 1);
      await layouts(sameOwnerTab, 'redemption-busy');
    } finally {
      releaseRejectedResponse();
      await rejectedRouteDone;
      page.off('request', countRetries);
      sameOwnerTab.off('request', countRetries);
      await page.unroute('**/api/rewards/redeem');
      await sameOwnerTab.unroute('**/api/rewards/redeem');
    }
    await page.waitForFunction(key => localStorage.getItem(key) === null, storageKey);
    await page.getByText(/Insufficient Eco-Coins/).waitFor();
    assert.equal(await db.collection('transactions').countDocuments({ type: 'redeem' }), 0);
    assert.equal((await db.collection('users').findOne({ email })).totalEcoCoins, 200);
    await reprice(50);
    await Promise.all([page.reload(), sameOwnerTab.reload()]);
    await Promise.all([tab(page, 'Offers').click(), tab(sameOwnerTab, 'Offers').click()]);
    await sameOffer(50).waitFor();

    step = 'serializing same-owner redemption clicks across tabs';
    let settled;
    let redemptionRequests = 0;
    const countRedemptions = req => { if (req.url().endsWith('/api/rewards/redeem')) redemptionRequests++; };
    page.on('request', countRedemptions);
    sameOwnerTab.on('request', countRedemptions);
    let releaseLostResponse, settledResponseReady, lostRouteDoneResolve;
    const lostResponseGate = new Promise(resolve => { releaseLostResponse = resolve; });
    const settledResponseSeen = new Promise(resolve => { settledResponseReady = resolve; });
    const lostRouteDone = new Promise(resolve => { lostRouteDoneResolve = resolve; });
    const interrupt = async route => {
      try {
        const response = await route.fetch();
        assert.equal(response.status(), 200);
        settled = (await response.json()).data;
        settledResponseReady();
        await lostResponseGate;
        await route.abort('failed');
      } finally { lostRouteDoneResolve(); }
    };
    await page.route('**/api/rewards/redeem', interrupt, { times: 1 });
    await sameOwnerTab.route('**/api/rewards/redeem', interrupt, { times: 1 });
    try {
      await redeemAt(50).click();
      await settledResponseSeen;
      await sameOffer(50).click();
      await sameOwnerTab.getByText('Another tab is checking this saved request. Wait a moment, then retry if it remains pending.', { exact: true }).waitFor();
      assert.equal(redemptionRequests, 1);
    } finally {
      releaseLostResponse();
      await lostRouteDone;
      page.off('request', countRedemptions);
      sameOwnerTab.off('request', countRedemptions);
      await page.unroute('**/api/rewards/redeem');
      await sameOwnerTab.unroute('**/api/rewards/redeem');
    }
    await button(page, 'Retry pending redemption').waitFor();
    await button(sameOwnerTab, 'Retry pending redemption').waitFor();
    assert.equal(redemptionRequests, 1);
    assert.equal(settled?.newBalance, 150);
    assert.equal(await db.collection('transactions').countDocuments({ type: 'redeem' }), 1);
    assert.equal((await db.collection('users').findOne({ email })).totalEcoCoins, 150);
    const originalIntent = await pending();
    assert.equal(JSON.parse(originalIntent).expectedCost, 50);
    await reprice(95);
    await sameOwnerTab.close();
    step = 'interrupting and recovering the one serialized redemption';
    await page.reload();
    await tab(page, 'Offers').click();
    await button(page, 'Retry pending redemption').waitFor();
    await layouts(page, 'pending');

    step = 'checking a stale tab after switching accounts';
    const switcher = await first.newPage();
    const otherEmail = `${randomUUID()}@example.test`;
    await enterAccount(switcher, origin, otherEmail, randomUUID(), 'Other owner');
    await tab(switcher, 'Offers').click();
    assert.equal(await button(switcher, 'Retry pending redemption').count(), 0);
    const [mismatch] = await Promise.all([page.waitForResponse('**/api/rewards/redeem'), button(page, 'Retry pending redemption').click()]);
    assert.equal(mismatch.status(), 409);
    await page.getByText(/Account changed/).waitFor();
    assert.equal(await pending(), originalIntent);
    assert.equal((await db.collection('users').findOne({ email: otherEmail })).totalEcoCoins, 0);
    await settings(switcher);
    await button(switcher, 'Sign out').click();
    await heading(switcher, 'Sign in');
    await switcher.close();

    step = 'using the saved code and checking old sessions';
    await page.goto(`${origin}/login`);
    await heading(page, 'Sign in');
    await layouts(page, 'login');
    await button(page, 'Use a recovery code').click();
    await heading(page, 'Reset password');
    await layouts(page, 'reset');
    await field(page, 'Email').fill(email);
    await field(page, 'Recovery code').fill(savedCode);
    await field(page, 'New password').fill(replacement);
    await field(page, 'Confirm password').fill(replacement);
    await button(page, 'Reset password').click();
    await page.getByText(/Password changed/).waitFor();
    assert.equal(await field(page, 'Password').inputValue(), '');
    assert.equal(await pending(), originalIntent);
    await other.reload();
    await heading(other, 'Sign in');
    assert.equal((await first.request.get(`${origin}/api/auth/session`)).status(), 401);
    await enterAccount(page, origin, email, replacement);
    await settings(page);
    await button(page, 'Create recovery code').waitFor();
    await button(page, 'Close').click();
    await tab(page, 'Devices').click();
    await layouts(page, 'owner');
    step = 'confirming the original receipt after recovery';
    await tab(page, 'Offers').click();
    const [retry] = await Promise.all([page.waitForResponse('**/api/rewards/redeem'), button(page, 'Retry pending redemption').click()]);
    assert.deepEqual((await retry.json()).data, { ...settled, idempotent: true });
    await heading(page, 'Points and receipts');
    await page.getByText(/Receipt restored.*No additional points/).waitFor();
    await layouts(page, 'restored');
    assert.equal(await pending(), null);
    assert.equal(await db.collection('transactions').countDocuments({ userId: owner._id }), 3);
    assert.equal((await db.collection('users').findOne({ email })).totalEcoCoins, 150);
    await tab(page, 'History').click();
    await layouts(page, 'history');

    step = 'loading a receipt beyond the first two pages of history';
    const now = new Date();
    await db.collection('transactions').insertMany(Array.from({ length: 21 }, (_, n) => ({
      userId: owner._id, type: 'earn', status: 'pending', description: `Pending entry ${n + 1}`, amount: 1,
      timestamp: now,
    })));
    await page.reload();
    await tab(page, 'History').click();
    const rows = page.getByRole('list', { name: 'Points history' }).getByRole('listitem');
    assert.equal(await rows.count(), 10);
    await button(page, 'Load older entries').click();
    await rows.nth(19).waitFor();
    await button(page, 'Load older entries').click();
    await rows.nth(23).waitFor();
    assert.equal(await button(page, 'Load older entries').count(), 0);
    assert.equal(new Set(await rows.allTextContents()).size, 24);
    await page.getByText('View receipt').click();
    assert.equal(await page.locator('details[open] dd').first().innerText(), settled.transactionId);
    assert.equal(await page.locator('details[open] dd').last().innerText(), settled.receiptHash);
    await layouts(page, 'history-pagination');
    step = 'checking the scoped operator workspaces';
    await db.collection('users').updateOne({ _id: owner._id }, { $set: { isAdmin: true } });
    await page.goto(`${origin}/operator`);
    await heading(page, 'Operations');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: join(reviewScreenshots || join(__dirname, '..', '.impeccable', 'review'), 'operator-desktop.png'), animations: 'disabled', fullPage: true });
    await page.locator('.operator-nav button').nth(1).click();
    await heading(page, 'Evaluation listings');
    await page.locator('.operator-nav button').nth(2).click();
    await heading(page, 'Retired records');
    await page.getByLabel('Allowlisted historical collection').waitFor();
    await page.locator('.operator-nav button').nth(3).click();
    await heading(page, 'Signed ledger integrity');
    await page.setViewportSize({ width: 390, height: 740 });
    await page.screenshot({ path: join(reviewScreenshots || join(__dirname, '..', '.impeccable', 'review'), 'operator-mobile.png'), animations: 'disabled', fullPage: true });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await db.collection('users').updateOne({ _id: owner._id }, { $unset: { isAdmin: 1 } });
    await page.goto(`${origin}/account`);
    await heading(page, 'Your record, thread by thread.');
    step = 'signing out all browsers';
    await enterAccount(other, origin, email, replacement);
    await settings(page);
    await confirm(page, 'Sign out everywhere', replacement);
    await heading(page, 'Sign in');
    await other.reload();
    await heading(other, 'Sign in');
    assert.equal(await db.collection('sessions').countDocuments({ userId: owner._id }), 0);
    assert.deepEqual(errors, []);
    console.log('Local HTTPS browser smoke passed on two app instances. Checked shared limits, secure cookies, QR, changed prices, legacy requests, missing Web Locks, serialized cross-tab retries and one debit, retry after recovery, owner isolation, 24 history entries and global sign-out at 320, 375, 390, 768 and 1440px.');
  } finally {
    try { if (browser) await browser.close(); } finally { close(); }
  }
}

if (screenshots) console.log(`Masked screenshots in ${screenshots}`);
if (reviewScreenshots) console.log(`Fresh responsive screenshots in ${reviewScreenshots}`);
withProduction(run).catch(error => {
  // Browser call logs may contain form values. Report only the stage and repository source location.
  const sourceFrame = (error.stack ?? "").split(/\r?\n/).find(frame =>
    /smoke-(?:browser|production)\.js:\d+:\d+/.test(frame) && !/smoke-browser\.js:52\d+:/.test(frame));
  const source = sourceFrame?.match(/(smoke-(?:browser|production)\.js):(\d+):\d+/);
  const location = source ? `${source[1]}:${source[2]}` : 'unknown';
  const layoutFailure = error.message?.match(/^(.* overflows at \d+px \(document \d+px, viewport \d+px(?:, [a-z]+ \d+px inside \d+px)?\))$/)?.[1];
  console.error(`Local HTTPS check failed while ${step} (${error.name}, ${location}${layoutFailure ? `, ${layoutFailure}` : ''}).`);
  process.exitCode = 1;
});

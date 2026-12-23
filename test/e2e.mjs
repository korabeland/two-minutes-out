// Intent: the ask that passkey sign-in works with a one-time setup code, routes survive a
// republish and match on a second device, a stranger gets no page data, a missing key and no
// signal each show a plain message, and the key is never sent to the browser. And the ask that a
// tapped train is followed with the page closed, and its audit corrected, exported and deleted.
// Runs the Worker locally on made-up test responses, in Chrome with a virtual passkey device.
// Set E2E_SHOTS to a folder to keep screenshots.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const KEY = 'e2e-metro-key';
const CODE = 'E2E-CODE';
const shots = process.env.E2E_SHOTS;
const state = mkdtempSync(join(tmpdir(), 'two-minutes-out-e2e-'));

const port = await new Promise((resolve) => {
  const probe = createServer().listen(0, () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});
const origin = `http://localhost:${port}`;

let server;
async function serve(vars) {
  server = spawn(
    'node_modules/.bin/wrangler',
    ['dev', 'test/recorded-worker.ts', '--port', String(port), '--persist-to', state, '--show-interactive-dev-session=false',
      ...Object.entries(vars).flatMap(([name, value]) => ['--var', `${name}:${value}`])],
    { stdio: 'ignore', detached: true },
  );
  for (let i = 0; i < 200; i++) {
    if (await fetch(origin).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('the local Worker did not start');
}
async function stop() {
  if (!server || server.exitCode !== null) return;
  const gone = new Promise((r) => server.once('exit', r));
  process.kill(-server.pid, 'SIGTERM');
  await gone;
}

const browser = await chromium.launch({ channel: 'chrome' });
const bodies = [];
async function device(credential) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.on('response', async (response) => bodies.push(await response.text().catch(() => '')));
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true,
      isUserVerified: true, automaticPresenceSimulation: true },
  });
  // Stands for the passkey syncing to another device, as iCloud Keychain does.
  if (credential) await cdp.send('WebAuthn.addCredential', { authenticatorId, credential });
  const passkey = async () => (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials[0];
  return { context, page, passkey };
}
const shot = async (page, name) => shots && (await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true }));
const sees = (page, text) => page.getByText(text).first().waitFor({ timeout: 10_000 });

try {
  // A first install, before the key is set.
  await serve({ SETUP_CODE: CODE });

  const stranger = await fetch(`${origin}/api/board`);
  assert.equal(stranger.status, 401);
  assert.deepEqual(await stranger.json(), { error: 'signed_out' });

  const phone = await device();
  await phone.page.goto(origin);
  // The delivery ask: the displayed name is kept in one place.
  const { name } = JSON.parse(readFileSync('app-name.json', 'utf8'));
  assert.equal(await phone.page.title(), name);
  assert.equal((await (await fetch(`${origin}/manifest.webmanifest`)).json()).short_name, name);
  await phone.page.getByLabel('Setup code').fill('WRONG');
  await shot(phone.page, '01-setup');
  await phone.page.getByRole('button', { name: 'Create passkey' }).click();
  await sees(phone.page, 'That setup code is wrong or already used.');

  await phone.page.getByLabel('Setup code').fill(CODE);
  await phone.page.getByRole('button', { name: 'Create passkey' }).click();
  await sees(phone.page, 'The Metro data key is not set up yet');
  assert.ok(await phone.page.getByLabel('From').isHidden(), 'no empty station lists without a station read');
  await stop();
  await serve({ WMATA_API_KEY: KEY, SETUP_CODE: CODE });
  await phone.page.reload();
  await sees(phone.page, 'No saved routes yet.');
  await shot(phone.page, '02-no-routes');

  const [cookie] = await phone.context.cookies();
  assert.ok(cookie.expires - Date.now() / 1000 > 30 * 86_400, 'the sign-in cookie lasts over 30 days');
  assert.ok(cookie.httpOnly && cookie.secure);

  const reused = await fetch(`${origin}/api/auth/register/options`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ code: CODE }),
  });
  assert.equal(reused.status, 403, 'the setup code works once');

  await phone.page.getByLabel('From').selectOption({ label: 'Prairie Fields' });
  await phone.page.getByLabel('To', { exact: true }).selectOption({ label: 'Basalt Point' });
  await phone.page.getByRole('button', { name: 'Save route' }).click();
  await sees(phone.page, 'Prairie Fields to Basalt Point');
  await sees(phone.page, 'Change at Cedar Row');
  await sees(phone.page, 'Red to Oak Gate, 8 cars');
  await sees(phone.page, 'Elevator out at Cedar Row');
  await sees(phone.page, /Updated \d+ seconds? ago/);
  await shot(phone.page, '03-routes');
  const overflow = await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.equal(overflow, 0, 'nothing runs off the side of a phone screen');

  await phone.page.reload();
  await sees(phone.page, 'Prairie Fields to Basalt Point');

  // A ride: tap a train, come back to the page, stop it, then correct, export and delete the audit.
  await phone.page.locator('li', { hasText: 'Red to Oak Gate, 8 cars' }).first().getByRole('button', { name: 'Ride' }).click();
  await sees(phone.page, 'Red train 901, 8 cars');
  await phone.page.goto('about:blank');
  await phone.page.goto(origin);
  const riding = phone.page.locator('#riding');
  await riding.getByText('Prairie Fields to Cedar Row').waitFor();
  await riding.getByText(/Last reading \d+ seconds? ago/).waitFor();
  await shot(phone.page, '10-riding');
  await riding.getByRole('button', { name: 'Stop ride' }).click();
  const audits = phone.page.locator('#audits');
  await audits.getByText('You stopped the ride before it arrived.').waitFor();
  await audits.getByText('Incomplete', { exact: true }).waitFor();
  assert.equal(await riding.locator('article').count(), 0);
  await shot(phone.page, '11-stopped');

  await audits.getByText('Correct', { exact: true }).click();
  const promised = await audits.getByLabel('Promised arrival').inputValue();
  const fiveLater = await phone.page.evaluate((value) => {
    const later = new Date(new Date(value).getTime() + 5 * 60_000);
    return new Date(later.getTime() - later.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
  }, promised);
  await audits.getByLabel('Actual arrival').fill(fiveLater);
  await shot(phone.page, '12-correcting');
  // A save that does not get through leaves what was typed to try again.
  await phone.page.route('**/api/rides/*', (route) => route.abort());
  const failed = phone.page.waitForEvent('requestfailed');
  await audits.getByRole('button', { name: 'Save correction' }).click();
  await failed;
  await phone.page.unroute('**/api/rides/*');
  const reread = phone.page.waitForResponse('**/api/rides');
  await phone.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await reread;
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(await audits.getByLabel('Actual arrival').inputValue(), fiveLater);

  await audits.getByRole('button', { name: 'Save correction' }).click();
  await audits.getByText('5 min late').waitFor();
  await shot(phone.page, '13-corrected');

  const [download] = await Promise.all([
    phone.page.waitForEvent('download'),
    audits.getByRole('link', { name: 'Export as spreadsheet (CSV)' }).click(),
  ]);
  const rows = readFileSync(await download.path(), 'utf8').trimEnd().split('\r\n');
  assert.equal(rows.length, 2, 'one row per ride');
  assert.match(rows[1], /,Prairie Fields,Cedar Row,RD,901,8,arrived,.*,5$/);

  phone.page.once('dialog', (dialog) => dialog.accept());
  await audits.getByRole('button', { name: 'Delete audit' }).click();
  await audits.locator('article').waitFor({ state: 'detached' });

  // A republish: the Worker restarts over the same stored data.
  await stop();
  await serve({ WMATA_API_KEY: KEY, SETUP_CODE: CODE });
  await phone.page.reload();
  await sees(phone.page, 'Prairie Fields to Basalt Point');

  const mac = await device(await phone.passkey());
  await mac.page.goto(origin);
  await shot(mac.page, '04-signed-out');
  await mac.page.getByRole('button', { name: 'Sign in with Face ID' }).click();
  await sees(mac.page, 'Prairie Fields to Basalt Point');

  // Refreshes every 25 seconds while the page is visible, and not at all while it is hidden.
  await mac.page.clock.install();
  let reads = 0;
  // Each refresh begins with the saved routes. Counting a later request would miss reads, because
  // running the clock forward can time a read out before it gets that far.
  mac.page.on('request', (request) => request.url().endsWith('/api/routes') && reads++);
  const after = async (ms) => {
    const before = reads;
    await mac.page.clock.runFor(ms);
    await new Promise((r) => setTimeout(r, 500));
    return reads - before;
  };
  const visibility = (value) =>
    mac.page.evaluate((v) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
      document.dispatchEvent(new Event('visibilitychange'));
    }, value);
  await mac.page.reload();
  await sees(mac.page, 'Prairie Fields to Basalt Point');
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(await after(20_000), 0);
  assert.equal(await after(6_000), 1, 'reads again after 25 seconds');
  await visibility('hidden');
  assert.equal(await after(120_000), 0, 'reads nothing while hidden');
  const before = reads;
  await visibility('visible');
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(reads - before, 1, 'reads at once when shown again');

  // A page hidden while its first sign-in check is failing does not try again.
  await mac.page.evaluate(() => navigator.serviceWorker.ready);
  await mac.page.addInitScript(() => {
    const real = window.fetch;
    window.fetch = (url, init) => {
      if (String(url).endsWith('/api/auth/status'))
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      return real(url, init);
    };
  });
  await mac.context.setOffline(true);
  let checks = 0;
  mac.page.on('request', (request) => request.url().endsWith('/api/auth/status') && checks++);
  await mac.page.reload();
  await sees(mac.page, 'No signal.');
  await after(120_000);
  assert.equal(checks, 1, 'a hidden page does not retry its sign-in check');
  await mac.context.close();

  // No signal: first with the page open, then opening it afresh.
  await phone.page.evaluate(() => navigator.serviceWorker.ready);
  await phone.page.reload();
  await sees(phone.page, 'Prairie Fields to Basalt Point');
  await phone.context.setOffline(true);
  await sees(phone.page, 'No signal.');
  await shot(phone.page, '05-signal-lost');
  await phone.page.reload();
  await sees(phone.page, 'No signal.');
  await shot(phone.page, '06-opened-offline');
  await phone.context.setOffline(false);
  // Chrome sends no "online" event to a page loaded offline, so this waits out the first retry.
  await phone.page.getByText('Prairie Fields to Basalt Point').waitFor({ timeout: 60_000 });

  // Deleting while WMATA's data cannot be read removes that card and keeps the other's old times.
  await phone.page.getByLabel('From').selectOption({ label: 'Prairie Fields' });
  await phone.page.getByLabel('To', { exact: true }).selectOption({ label: 'Nimbus Hill' });
  await phone.page.getByRole('button', { name: 'Save route' }).click();
  await sees(phone.page, 'Prairie Fields to Nimbus Hill');
  await stop();
  await serve({ SETUP_CODE: CODE });
  const doomed = phone.page.locator('article', { hasText: 'Prairie Fields to Nimbus Hill' });
  await doomed.getByRole('button', { name: 'Delete route' }).click();
  await doomed.waitFor({ state: 'detached', timeout: 10_000 });
  await sees(phone.page, 'Red to Oak Gate, 8 cars');

  await phone.page.reload();
  await sees(phone.page, 'The Metro data key is not set up yet');
  await sees(phone.page, 'Saved route Prairie Fields to Basalt Point');
  await shot(phone.page, '07-missing-key');

  await phone.page.getByRole('button', { name: 'Sign out' }).click();
  await phone.page.getByRole('button', { name: 'Sign in with Face ID' }).waitFor();
  assert.equal(await phone.page.locator('article').count(), 0, 'signing out clears the saved routes');

  // The phone need not hold an earlier passkey: a new setup code adds one for another device.
  await stop();
  await serve({ WMATA_API_KEY: KEY, SETUP_CODE: `${CODE}-2` });
  const tablet = await device();
  await tablet.page.goto(origin);
  await tablet.page.getByRole('button', { name: 'Sign in with Face ID' }).waitFor();
  await shot(tablet.page, '08-second-device');
  await tablet.page.getByRole('button', { name: 'Use a setup code' }).click();
  await tablet.page.getByLabel('Setup code').fill('mistyped');
  await tablet.page.getByRole('button', { name: 'Create passkey' }).click();
  await sees(tablet.page, 'That setup code is wrong or already used.');
  // Coming back after copying the code again rechecks the sign-in, which clears the message.
  await tablet.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await tablet.page.getByText('That setup code is wrong or already used.').waitFor({ state: 'hidden' });
  await tablet.page.getByLabel('Setup code').fill(`${CODE}-2`, { timeout: 5_000 });
  await shot(tablet.page, '09-second-device-code');
  await tablet.page.getByRole('button', { name: 'Create passkey' }).click();
  await sees(tablet.page, 'Prairie Fields to Basalt Point');

  assert.ok(bodies.length > 10);
  assert.ok(bodies.every((body) => !body.includes(KEY)), 'no response carries the Metro key');
  console.log('e2e passed');
} finally {
  await browser.close();
  await stop();
  rmSync(state, { recursive: true, force: true });
}

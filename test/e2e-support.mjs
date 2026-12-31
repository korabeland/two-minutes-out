// Shared by the two halves of the browser journey (test/e2e-routes.mjs and test/e2e-buses.mjs).
// Each half is its own process: its own Worker on its own port with its own stored data, its own
// PostHog stand-in and its own Chrome, so the two can run side by side.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer as createHttpServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

export const KEY = 'e2e-metro-key';
export const CODE = 'E2E-CODE';
const shots = process.env.E2E_SHOTS;
const state = mkdtempSync(join(tmpdir(), 'two-minutes-out-e2e-'));

const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
const port = await freePort();
// Left to choose it themselves, two local Workers that start at the same moment take the same one, and one of them quits.
const inspector = await freePort();
export const origin = `http://localhost:${port}`;

/** Every count the stand-in was sent, and each request as it came. */
export const counted = [];
export const requests = [];
const posthog = createHttpServer((request) => {
  let body = '';
  request.on('data', (piece) => (body += piece));
  request.on('end', () => {
    requests.push(`${JSON.stringify(request.headers)}${body}`);
    counted.push(...JSON.parse(body).batch);
  });
});
await new Promise((r) => posthog.listen(0, '127.0.0.1', r));
const counting = { POSTHOG_KEY: 'e2e-posthog-key', POSTHOG_HOST: `http://127.0.0.1:${posthog.address().port}` };
export async function until(check, name) {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(check(), name);
}
/** One visit's counts, without what every one carries. */
export const visitOf = (visit) =>
  counted
    .filter(({ distinct_id }) => distinct_id === visit)
    .map(({ event, properties: { $process_person_profile, $geoip_disable, country, ...rest } }) => [event, rest]);

/** Only a start that hangs gets this far: a slow one ends when Wrangler says it is ready, and a quit at once. */
const HUNG = 180_000;
let server;
export async function serve(vars) {
  server = spawn(
    'node_modules/.bin/wrangler',
    ['dev', 'test/recorded-worker.ts', '--port', String(port), '--inspector-port', String(inspector), '--persist-to', state, '--show-interactive-dev-session=false',
      ...Object.entries({ ...counting, ...vars }).flatMap(([name, value]) => ['--var', `${name}:${value}`])],
    // Given a channel, `wrangler dev` sends DEV_SERVER_READY over it once the Worker answers.
    { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], detached: true },
  );
  // Read to the end, or a full pipe stops the Worker. Shown only for a start that failed.
  let output = '';
  for (const stream of [server.stdout, server.stderr]) stream.on('data', (piece) => (output = (output + piece).slice(-4000)));
  let hung;
  await new Promise((resolve, reject) => {
    const failed = (what) => reject(new Error(`the local Worker ${what}\n${output}`));
    server.on('message', (message) => JSON.parse(message).event === 'DEV_SERVER_READY' && resolve());
    server.once('error', (error) => failed(`did not start: ${error.message}`));
    server.once('close', (code, signal) => failed(`quit before it was ready (${signal ?? `exit ${code}`})`));
    hung = setTimeout(failed, HUNG, `was not ready after ${HUNG / 1000} seconds`);
  }).finally(() => clearTimeout(hung));
}
export async function stop() {
  if (!server || server.exitCode !== null || server.signalCode !== null) return;
  const gone = new Promise((r) => server.once('exit', r));
  process.kill(-server.pid, 'SIGTERM');
  await gone;
}

const browser = await chromium.launch({ channel: 'chrome' });
export const bodies = [];
/** What each browser says of itself, as Safari does. */
export const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
export const IPAD = 'Mozilla/5.0 (iPad; CPU OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
export const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15';
export async function device(userAgent, credential) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, userAgent });
  context.setDefaultTimeout(10_000);
  const page = await context.newPage();
  page.on('response', async (response) => bodies.push(await response.text().catch(() => '')));
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true,
      isUserVerified: true, automaticPresenceSimulation: true },
  });
  // Stands for the passkey syncing to another device, as iCloud Keychain does. Unlike Apple's, Chrome's counts its
  // uses, and the server refuses a count that has fallen behind.
  const hold = async (credential) => {
    await cdp.send('WebAuthn.clearCredentials', { authenticatorId });
    await cdp.send('WebAuthn.addCredential', { authenticatorId, credential });
  };
  if (credential) await hold(credential);
  const passkey = async () => (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials[0];
  // Every address the page is sent to, whether or not this browser can open it.
  const sentTo = [];
  await cdp.send('Page.enable');
  cdp.on('Page.frameRequestedNavigation', ({ url }) => sentTo.push(url));
  return { context, page, passkey, hold, sentTo };
}
/** Brings a device back to the page, as switching to its tab does, so that it reads at once. */
export const wake = ({ page }) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
/** The whole page, but an open sheet only as it stands on the screen: it covers no more than that. */
export const shot = async (page, name) =>
  shots && (await page.screenshot({ path: join(shots, `${name}.png`), fullPage: !(await page.locator('dialog[open]').count()) }));
/** One at the top of the landing page, and one at its end. */
export const signIn = (page) => page.getByRole('button', { name: 'Sign in with Face ID' });
export const sees = (page, text) => page.getByText(text).first().waitFor({ timeout: 10_000 });
/** A saved route, found by the sentence a screen reader says for it. */
export const route = (page, words) => page.getByRole('link', { name: words });
export const shows = (page, words) => route(page, words).waitFor({ timeout: 10_000 });

export async function add(page, from, to, name) {
  await page.getByRole('button', { name: 'Add a route' }).click();
  await page.getByRole('button', { name: /^A train route/ }).click();
  for (const [label, station] of [['Get on', from], ['Get off', to]]) {
    await page.getByRole('combobox', { name: label }).fill(station);
    await page.getByRole('option', { name: station, exact: true }).click();
  }
  if (name) await page.locator('#add').getByLabel('Name').fill(name);
  await page.getByText('Takes the ').waitFor();
}
export const save = (page) => page.getByRole('button', { name: 'Save route' }).click();

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
/** Checks one screen as it stands: labels and contrast, and that every word is inside the page, whole and clear of the rest. */
async function sound(page, name) {
  // A button fades from one theme's colors to the other's, and is neither until it is done. A fade that turns back
  // midway, as when a sheet opens over the button just pressed, ends early and another follows it.
  await page.evaluate(async () => {
    const fading = () => document.getAnimations().filter(({ playState }) => playState === 'running');
    while (fading().length) await Promise.allSettled(fading().map(({ finished }) => finished));
  });
  await shot(page, name);
  if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(axe);
  const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map(({ id, nodes }) => `${id}: ${nodes.map((n) => n.html.slice(0, 120)).join(' | ')}`), [], name);
  const cut = await page.evaluate(() => {
    const words = [];
    const over = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    // An open sheet covers the page behind it.
    const sheet = document.querySelector('dialog[open]');
    const taken = [...(sheet ?? document).querySelectorAll('.ring')].map((ring) => ({ name: 'a ring', box: ring.getBoundingClientRect() })).filter(({ box }) => box.width);
    const all = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (all.nextNode()) {
      const text = all.currentNode;
      if (!text.data.trim() || text.parentElement.closest('.aloud') || !text.parentElement.checkVisibility({ visibilityProperty: true })) continue;
      const range = document.createRange();
      range.selectNodeContents(text);
      const boxes = [...range.getClientRects()];
      if (boxes.some(({ left, right }) => left < 0 || right > innerWidth)) words.push(`runs off: ${text.data}`);
      if (/^\d* ?min$/.test(text.data) && boxes.length > 1) words.push(`broken in two: ${text.data}`);
      for (const { 0: word, index } of text.data.matchAll(/[^\s-]+/g)) {
        range.setStart(text, index);
        range.setEnd(text, index + word.length);
        if (range.getClientRects().length > 1) words.push(`broken in two: ${word}`);
      }
      if (sheet && !sheet.contains(text)) continue;
      // A line is measured taller than its letters, by an amount each font sets, and the big number taller than its room.
      const { top, bottom } = text.parentElement.getBoundingClientRect();
      const letters = parseFloat(getComputedStyle(text.parentElement).fontSize);
      const mine = boxes.map((box) => {
        const spare = Math.max(0, box.height - letters) / 2;
        return { left: box.left, right: box.right, top: Math.max(top, box.top + spare), bottom: Math.min(bottom, box.bottom - spare) };
      });
      for (const { name, box } of taken) if (mine.some((one) => over(one, box))) words.push(`over ${name}: ${text.data}`);
      taken.push(...mine.map((box) => ({ name: text.data, box })));
    }
    // The big number and its "min" are two pieces of text, so neither tells that they are on different lines.
    for (const unit of document.querySelectorAll('.lead .unit')) {
      if (!unit.checkVisibility()) continue;
      const [mine, number] = [unit, unit.closest('.lead').querySelector('b')].map((one) => one.getBoundingClientRect());
      if (mine.top >= number.bottom || mine.left < number.right) words.push(`"min" is not beside ${unit.closest('.lead').textContent}`);
    }
    // The hint in an empty box is no text of the page, and the box hides what does not fit. Chrome gives an input's
    // clientWidth without its padding.
    for (const box of document.querySelectorAll('input[placeholder]')) {
      if (box.value || !box.checkVisibility()) continue;
      const { fontWeight, fontSize, fontFamily } = getComputedStyle(box, '::placeholder');
      const ruler = new OffscreenCanvas(1, 1).getContext('2d');
      ruler.font = `${fontWeight} ${fontSize} ${fontFamily}`;
      if (ruler.measureText(box.placeholder).width > box.clientWidth) words.push(`cut off: ${box.placeholder}`);
    }
    if (document.documentElement.scrollWidth > innerWidth) words.push('scrolls sideways');
    return words;
  });
  assert.deepEqual(cut, [], name);
}
/** Every combination a phone can be set to. The largest text of an iPhone is twice the usual. */
export async function soundInAll(page, name) {
  for (const size of ['', '34px'])
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      await page.evaluate((s) => (document.documentElement.style.fontSize = s), size);
      await page.waitForFunction((large) => document.documentElement.classList.contains('large') === large, Boolean(size));
      // The landing page draws its map around the words, one frame after they have moved.
      await page.waitForFunction(() => {
        const words = document.querySelector('.lp-page');
        const map = words?.querySelector('.lp-lines');
        return !words?.offsetWidth || (Number(map.getAttribute('width')) === words.offsetWidth && Number(map.getAttribute('height')) === words.offsetHeight);
      });
      await sound(page, `${name}-${size ? 'largest-' : ''}${colorScheme}`);
    }
  await page.evaluate(() => (document.documentElement.style.fontSize = ''));
  await page.emulateMedia({ colorScheme: 'light' });
}
/** Waits for a reply under way: Playwright passes such a read on by itself when its route goes, and answering it again then ends the test. */
export const untold = (page) => page.unrouteAll({ behavior: 'wait' });
/** Lets a test change what the server says about the routes, for days the made-up replies do not hold. */
export async function told(page, change) {
  await untold(page);
  await page.route('**/api/board*', async (request) => {
    const response = await request.fetch();
    const board = await response.json();
    [...board.routes, ...(board.live ? [board.live] : [])].forEach(change);
    await request.fulfill({ response, json: board });
  });
  await page.reload();
}

/** Stops this half's Worker, Chrome and PostHog stand-in, and deletes its stored data. */
export async function close() {
  await browser.close();
  await stop();
  posthog.closeAllConnections();
  posthog.close();
  rmSync(state, { recursive: true, force: true });
}

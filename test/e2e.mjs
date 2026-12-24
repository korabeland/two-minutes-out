// Intent: the ask that passkey sign-in works with a one-time setup code, routes survive a
// republish and match on a second device, a stranger gets no page data, a missing key and no
// signal each show a plain message, and the key is never sent to the browser. From the approved map design:
// each route is told by line, minutes and stations, delays and old times are told in words and by the line
// and trains, nothing is cut off at the largest text, colors and labels pass an accessibility check, and
// trains do not glide for a person who asked for less motion. From the ask to end a lost phone's sign-in: another
// device signs the phone out, removes its passkey so that it cannot come back, and stays signed in itself. From
// the approved landing page: whoever is not signed in gets it, ready for a first passkey or an earlier one,
// whoever is signed in never sees it, its trains keep up with the reader, or stand still for a person who asked
// for less motion, and a button answers where it was pressed. From the ask that the landing page say the app shows
// buses: it draws a saved bus stop's road with its buses. From the approved bus plan: a person finds, saves, reads,
// changes and removes a bus stop beside the routes, no bus is offered that nobody can board, a bus that is not live is
// named and never said to be missing when Metro was not heard, and trains and buses each fail alone, in words.
// From the ask to share the app with a friend: the owner makes one private link, hands it out and ends it; whoever opens
// it saves trips on their own phone with no sign-in, sees none of the owner's, is asked for the Home Screen first in
// Safari, and keeps their trips when the link ends. The link's secret is in no address asked for and in no count.
// From the ask for analytics: each listed count arrives, once for what happens once, holding nothing of a trip or a
// bus stop; a person who asked not to be tracked is not counted; and the app works while PostHog does not answer.
// Runs the Worker locally on made-up test responses, in Chrome with a virtual passkey device, and a stand-in
// for PostHog that takes each request and never answers it.
// Set E2E_SHOTS to a folder to keep screenshots.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer as createHttpServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const KEY = 'e2e-metro-key';
const CODE = 'E2E-CODE';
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
const origin = `http://localhost:${port}`;

/** Every count the stand-in was sent, and each request as it came. */
const counted = [];
const requests = [];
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
async function until(check, name) {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(check(), name);
}
/** One visit's counts, without what every one carries. */
const visitOf = (visit) =>
  counted
    .filter(({ distinct_id }) => distinct_id === visit)
    .map(({ event, properties: { $process_person_profile, $geoip_disable, country, ...rest } }) => [event, rest]);

let server;
async function serve(vars) {
  server = spawn(
    'node_modules/.bin/wrangler',
    ['dev', 'test/recorded-worker.ts', '--port', String(port), '--inspector-port', String(inspector), '--persist-to', state, '--show-interactive-dev-session=false',
      ...Object.entries({ ...counting, ...vars }).flatMap(([name, value]) => ['--var', `${name}:${value}`])],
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
/** What each browser says of itself, as Safari does. */
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15';
async function device(userAgent, credential) {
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
  return { context, page, passkey, hold };
}
/** The whole page, but an open sheet only as it stands on the screen: it covers no more than that. */
const shot = async (page, name) =>
  shots && (await page.screenshot({ path: join(shots, `${name}.png`), fullPage: !(await page.locator('dialog[open]').count()) }));
/** One at the top of the landing page, and one at its end. */
const signIn = (page) => page.getByRole('button', { name: 'Sign in with Face ID' });
const sees = (page, text) => page.getByText(text).first().waitFor({ timeout: 10_000 });
/** A saved route, found by the sentence a screen reader says for it. */
const route = (page, words) => page.getByRole('link', { name: words });
const shows = (page, words) => route(page, words).waitFor({ timeout: 10_000 });

async function add(page, from, to, name) {
  await page.getByRole('button', { name: 'Add a route' }).click();
  await page.getByRole('button', { name: /^A train route/ }).click();
  for (const [label, station] of [['Get on', from], ['Get off', to]]) {
    await page.getByRole('combobox', { name: label }).fill(station);
    await page.getByRole('option', { name: station, exact: true }).click();
  }
  if (name) await page.locator('#add').getByLabel('Name').fill(name);
  await page.getByText('Takes the ').waitFor();
}
const save = (page) => page.getByRole('button', { name: 'Save route' }).click();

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
async function soundInAll(page, name) {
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
const untold = (page) => page.unrouteAll({ behavior: 'wait' });
/** Lets a test change what the server says about the routes, for days the made-up replies do not hold. */
async function told(page, change) {
  await untold(page);
  await page.route('**/api/board*', async (request) => {
    const response = await request.fetch();
    const board = await response.json();
    [...board.routes, ...(board.live ? [board.live] : [])].forEach(change);
    await request.fulfill({ response, json: board });
  });
  await page.reload();
}

try {
  // A first install, before the key is set.
  await serve({ SETUP_CODE: CODE });

  const stranger = await fetch(`${origin}/api/board`);
  assert.equal(stranger.status, 401);
  assert.deepEqual(await stranger.json(), { error: 'signed_out' });

  const phone = await device(IPHONE);
  await phone.page.goto(origin);
  // The delivery ask: the displayed name is kept in one place.
  const { name } = JSON.parse(readFileSync('app-name.json', 'utf8'));
  assert.equal(await phone.page.title(), name);
  assert.equal((await (await fetch(`${origin}/manifest.webmanifest`)).json()).short_name, name);
  await phone.page.getByRole('button', { name: 'Set up sign-in' }).waitFor();
  assert.equal(await signIn(phone.page).count(), 0, 'there is no passkey to sign in with yet');
  await soundInAll(phone.page, '01-first-visit');
  await phone.page.getByRole('button', { name: 'Set up sign-in' }).click();
  await phone.page.locator('#code:focus').waitFor();
  await phone.page.getByRole('button', { name: 'Create passkey' }).click();
  await sees(phone.page, 'Enter the setup code first.');
  await phone.page.getByLabel('Setup code').fill('WRONG');
  await phone.page.getByRole('button', { name: 'Create passkey' }).click();
  await sees(phone.page, 'That setup code is wrong or already used.');

  await phone.page.getByLabel('Setup code').fill(CODE);
  await phone.page.getByRole('button', { name: 'Create passkey' }).click();
  await sees(phone.page, 'The Metro data key is not set up yet');
  assert.equal(await phone.page.getByRole('button', { name: 'Add a route' }).count(), 0, 'no empty station lists without a station read');
  await stop();
  await serve({ WMATA_API_KEY: KEY, SETUP_CODE: CODE });
  await phone.page.reload();
  await sees(phone.page, 'Save your first route');
  await phone.page.getByRole('button', { name: 'Add a route' }).waitFor();
  await soundInAll(phone.page, '02-no-routes');

  const [cookie] = await phone.context.cookies();
  assert.ok(cookie.expires - Date.now() / 1000 > 30 * 86_400, 'the sign-in cookie lasts over 30 days');
  assert.ok(cookie.httpOnly && cookie.secure);

  const reused = await fetch(`${origin}/api/auth/register/options`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ code: CODE }),
  });
  assert.equal(reused.status, 403, 'the setup code works once');

  await add(phone.page, 'Prairie Fields', 'Basalt Point', 'Gym');
  await sees(phone.page, 'Takes the Red Line to Cedar Row, then the Green Line, 6 stops.');
  await soundInAll(phone.page, '03-new-route');
  // Picking a station lets go of its field, and once also of the next one when the person was already there.
  await phone.page.getByRole('combobox', { name: 'Get on' }).fill('Prairie Fields');
  const field = await phone.page.getByRole('option', { name: 'Prairie Fields', exact: true }).evaluate(async (option) => {
    const next = document.getElementById('to');
    option.click();
    next.focus();
    await new Promise((r) => setTimeout(r));
    const { id } = document.activeElement;
    next.blur();
    return id;
  });
  assert.equal(field, 'to', 'the next field keeps the keyboard');
  await save(phone.page);
  await shows(phone.page, 'Gym. Red Line to Oak Gate, 14 minutes, then 25 and 46 minutes. Prairie Fields to Basalt Point, change at Cedar Row for Green.');
  await sees(phone.page, 'Elevator out at Cedar Row');
  await sees(phone.page, /Updated \d+ seconds? ago/);
  const saves = () => counted.filter(({ event }) => event === 'setup_finished').length;
  await until(() => saves() === 1, 'a saved route is counted');
  await soundInAll(phone.page, '04-routes');

  await route(phone.page, /^Gym/).click();
  await sees(phone.page, 'Red to Oak Gate, 8 cars');
  // Metro's times follow this train to the change only. Where you get off, its usual travel time is all there is.
  await told(phone.page, (saved) => (saved.travel = { minutes: 25, offPeakFare: 2.25, peakFare: 3 }));
  await phone.page.locator('#live .train').nth(1).waitFor({ timeout: 10_000 });
  await soundInAll(phone.page, '05-live');
  const due = (stop) => phone.page.locator('#live .strip li').filter({ hasText: stop }).locator('small').textContent();
  assert.match(await due('Cedar Row'), /^\d+:\d\d$/, 'a time Metro gave is told as it is');
  assert.match(await due('Basalt Point'), /^about \d+:\d\d$/, 'a time worked out from the usual ride is about');
  await phone.page.getByRole('button', { name: 'Turn around' }).click();
  await sees(phone.page, 'Gym. Green Line to Opal Terrace, 5 minutes, then 32 and 57 minutes. Basalt Point to Prairie Fields, change at Cedar Row for Red.');
  await phone.page.goBack();
  await shows(phone.page, /^Gym/);

  // Trains glide from one read to the next, unless the person asked their phone for less motion.
  const glide = () => phone.page.locator('.train').first().evaluate((train) => getComputedStyle(train).transitionDuration);
  assert.equal(await glide(), '0.6s');
  await phone.page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await glide(), '0s');
  await phone.page.emulateMedia({ reducedMotion: null });

  // The lines stand out from the page. Words are measured by the accessibility check; a drawing is not.
  for (const colorScheme of ['light', 'dark']) {
    await phone.page.emulateMedia({ colorScheme });
    const ratios = await phone.page.evaluate(() => {
      const light = (color) => {
        const probe = document.body.appendChild(document.createElement('i'));
        probe.style.color = color;
        const [r, g, b] = getComputedStyle(probe).color.match(/\d+/g).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
        probe.remove();
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      // Yellow is drawn over a wider dark edge, which is what stands out.
      return ['RD', 'OR', 'SV', 'BL', 'YL-edge', 'GR', 'none'].map((line) => {
        const [high, low] = [light(`var(--line-${line})`), light('var(--paper)')].sort((a, b) => b - a);
        return [line, (high + 0.05) / (low + 0.05)];
      });
    });
    assert.deepEqual(ratios.filter(([, ratio]) => ratio < 3), [], `each line has 3 to 1 in ${colorScheme}`);
  }

  await told(phone.page, (saved) => {
    saved.delays = [{ lines: ['RD'], description: 'Red Line: Trains are running late in both directions due to a signal problem at Cobalt Row.' }];
  });
  await shows(phone.page, /^Delays on the Red Line\. Gym/);
  assert.ok((await phone.page.locator('li.route [stroke-dasharray]').count()) > 0, 'the line itself is broken');
  await soundInAll(phone.page, '06-delayed');
  await told(phone.page, (saved) => Object.assign(saved, { trains: [], trips: [], moving: [], delays: [], outages: [] }));
  await shows(phone.page, 'Gym. Red Line, no trains running now. Prairie Fields to Basalt Point, change at Cedar Row for Green.');
  assert.equal(await phone.page.locator('.train').count(), 0);
  await soundInAll(phone.page, '07-no-trains');
  // The most a big number can need: three digits and "about", on the narrowest phone.
  await told(phone.page, (saved) => saved.trains.forEach((train) => (train.min = String(Number(train.min) + 114))));
  await shows(phone.page, /Red Line to Oak Gate, 128 minutes, then 139 and 160 minutes/);
  await phone.page.setViewportSize({ width: 320, height: 700 });
  await phone.context.setOffline(true);
  await shows(phone.page, /Red Line to Oak Gate, about 12[78] minutes/);
  await soundInAll(phone.page, '07-narrow-signal-lost');
  await phone.context.setOffline(false);
  await phone.page.setViewportSize({ width: 390, height: 844 });
  await untold(phone.page);
  await phone.page.reload();

  await phone.page.getByRole('link', { name: 'Settings' }).click();
  await sees(phone.page.locator('#settings'), 'subject to change without notice');
  await phone.page.locator('#passkeys li').waitFor();
  await soundInAll(phone.page, '09-settings');
  await phone.page.getByRole('link', { name: 'Back to routes' }).click();

  await phone.page.reload();
  await shows(phone.page, /Prairie Fields to Basalt Point/);

  // A republish: the Worker restarts over the same stored data.
  await stop();
  await serve({ WMATA_API_KEY: KEY, SETUP_CODE: CODE });
  await phone.page.reload();
  await shows(phone.page, /Prairie Fields to Basalt Point/);

  // Opened again while signed in, the app never shows the landing page, however long the check of the sign-in takes.
  const again = await phone.context.newPage();
  await again.addInitScript(() => {
    const look = () => {
      if (document.getElementById('landing')?.checkVisibility()) window.landed = true;
      requestAnimationFrame(look);
    };
    look();
  });
  await again.route('**/api/auth/status', async (request) => {
    await new Promise((r) => setTimeout(r, 500));
    await request.continue();
  });
  await again.goto(origin);
  await shows(again, /Prairie Fields to Basalt Point/);
  assert.equal(await again.evaluate(() => 'landed' in window), false, 'someone signed in never sees the landing page');
  await again.close();

  const mac = await device(MAC, await phone.passkey());
  await mac.page.goto(origin);
  await signIn(mac.page).first().waitFor();
  await soundInAll(mac.page, '10-signed-out');
  // The narrowest phone, and the narrowest window with two columns.
  for (const width of [320, 900]) {
    await mac.page.setViewportSize({ width, height: 844 });
    await soundInAll(mac.page, `10-signed-out-${width}`);
  }
  await mac.page.setViewportSize({ width: 390, height: 844 });
  // The nearer bus is the nearer to the stop, which is at the right.
  const buses = mac.page.locator('#landing .lp-road .train.bus');
  await buses.nth(1).waitFor();
  const placed = await buses.evaluateAll((all) => all.map((bus) => [bus.getBoundingClientRect().left, bus.textContent]));
  assert.deepEqual(placed.sort(([a], [b]) => a - b).map(([, number]) => number), ['D5X', 'D50']);

  // A visit of its own, from a link on another site, read to its end.
  // The typeface is late, as on a first visit, so the page stands undrawn for a while.
  await mac.page.addInitScript(() => {
    const load = document.fonts.load.bind(document.fonts);
    document.fonts.load = (font) => new Promise((resolve) => setTimeout(resolve, 500)).then(() => load(font));
  });
  await mac.page.goto(origin, { referer: 'http://www.example.com/a-page?with=words' });
  await signIn(mac.page).first().waitFor();
  const reached = () => visitOf(counted.findLast(({ event, properties }) => event === 'landing_opened' && properties.from_site)?.distinct_id)
    .filter(([event]) => event === 'section_reached')
    .map(([, properties]) => properties.section);
  // Longer than a batch waits: nothing below the first screen is read before anyone scrolls.
  await new Promise((r) => setTimeout(r, 2500));
  assert.deepEqual(reached(), [], 'no section is reached before scrolling');
  const height = await mac.page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < height; y += 400)
    await mac.page.evaluate(async (top) => {
      window.scrollTo(0, top);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }, y);

  const counts = (minutes) => mac.page.waitForFunction((n) => document.querySelector('#landing .lp-num b').textContent === n, minutes, { timeout: 5_000 });
  const scrollTo = (y) => mac.page.evaluate((top) => window.scrollTo(0, top), y);
  /** Where the six trains have come to a stand. One that is still on its way moves within the time between two looks. */
  const standing = async () => {
    const look = () => mac.page.locator('#landing .lp-lines .train').evaluateAll((trains) => trains.map((train) => getComputedStyle(train).transform));
    let before;
    let now = await look();
    for (let i = 0; i < 20 && String(now) !== String(before); i++) {
      before = now;
      await new Promise((r) => setTimeout(r, 300));
      now = await look();
    }
    assert.equal(now.length, 6);
    assert.deepEqual(now, before, 'the trains come to a stand');
    return now;
  };
  await scrollTo(0);
  await counts('3');
  await standing();
  await scrollTo(500);
  await counts('1');
  await mac.page.emulateMedia({ reducedMotion: 'reduce' });
  await counts('3');
  const still = await standing();
  await scrollTo(1_500);
  assert.deepEqual(await standing(), still, 'no train moves for a person who asked for less motion');
  await mac.page.emulateMedia({ reducedMotion: null });

  // Safari, unlike Chrome, does not by itself hold the view still while the page changes above it.
  await mac.page.evaluate(() => (document.documentElement.style.overflowAnchor = 'none'));
  await scrollTo(100_000);
  await standing();
  await mac.page.route('**/api/auth/login/options', (request) => request.abort());
  const pressed = await signIn(mac.page).last().boundingBox();
  await signIn(mac.page).last().click();
  await mac.page.locator('#sign-in').getByText('No answer').waitFor();
  await standing();
  assert.deepEqual(await signIn(mac.page).last().boundingBox(), pressed, 'the button stays where it was pressed when its answer appears');
  await mac.page.unroute('**/api/auth/login/options');

  await signIn(mac.page).first().click();
  await shows(mac.page, /Prairie Fields to Basalt Point/);

  const landed = () => counted.find(({ event, properties }) => event === 'landing_opened' && properties.from_site)?.distinct_id;
  await until(() => visitOf(landed()).some(([event]) => event === 'screen_opened'), 'the visit that signed in was sent');
  const visit = visitOf(landed());
  const of = (name, key) => visit.filter(([event]) => event === name).map(([, properties]) => properties[key]);
  assert.deepEqual(visit.find(([event]) => event === 'landing_opened')[1], { from_site: 'www.example.com', device: 'computer' });
  assert.deepEqual(of('section_reached', 'section').sort(), ['ads', 'delays', 'rides', 'sign-in', 'signal', 'trips']);
  assert.deepEqual(of('sign_in_pressed', 'button'), ['bottom', 'top']);
  assert.deepEqual(of('sign_in_ended', 'result'), ['no_answer', 'worked']);
  assert.deepEqual(of('app_opened', 'opened_from'), ['browser']);
  assert.deepEqual(of('screen_opened', 'screen'), ['routes']);
  assert.equal(of('landing_opened', 'device').length, 1);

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
  await shows(mac.page, /Prairie Fields to Basalt Point/);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(await after(20_000), 0);
  assert.equal(await after(6_000), 1, 'reads again after 25 seconds');
  await visibility('hidden');
  assert.equal(await after(120_000), 0, 'reads nothing while hidden');
  const before = reads;
  await visibility('visible');
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(reads - before, 1, 'reads at once when shown again');

  // Without a signal the numbers are only about right, and after 5 minutes the clock times are the last known.
  // The open route tells each train's time in the big number and in the list, which must agree. Its first train
  // is given an end of its own, so that naming it once it has left shows.
  await told(mac.page, (saved) => saved.turned && (saved.trains[0].destination = 'Nimbus Hill'));
  await route(mac.page, /^Gym/).click();
  await mac.page.getByRole('button', { name: 'Turn around' }).click();
  await sees(mac.page, /Green Line to Nimbus Hill, 5 minutes, then 32 and 57 minutes/);
  const times = () =>
    mac.page.locator('#live').evaluate((live) => {
      const number = live.querySelector('.lead b');
      const rows = [...live.querySelectorAll('.next strong')];
      const color = (node) => getComputedStyle(node).color;
      return { number: number.textContent, rows: rows.map((row) => row.textContent), alike: rows.every((row) => color(row) === color(number)) };
    });
  await mac.context.setOffline(true);
  await sees(mac.page, /No signal\. Last updated \d+:\d\d [AP]M\./);
  const lost = await times();
  assert.match(lost.rows.join(), /^about [45] min,about 3[12] min,about 5[67] min$/);
  assert.equal(lost.rows[0], `about ${lost.number} min`);
  assert.ok(lost.alike, 'old minutes are as gray as the big number');
  await soundInAll(mac.page, '11-live-signal-lost');
  // Two reads fail for want of a signal, which is one spell, told once the signal is back.
  const failed = () => counted.filter(({ event }) => event === 'times_failed');
  const before_ = failed().length;
  await after(26_000);
  await after(60_000);
  await mac.page.goBack();
  await shows(mac.page, /Red Line to Oak Gate, about 1[1-4] minutes/);
  assert.equal(await mac.page.locator('.hollow .train').count(), await mac.page.locator('.train').count(), 'old trains are hollow');
  await soundInAll(mac.page, '11-signal-lost');
  await mac.page.clock.runFor(5 * 60_000);
  await sees(mac.page, /No signal for \d minutes\. Showing the last known times\./);
  await shows(mac.page, /Red Line to Oak Gate, \d+:\d\d, the last known time/);
  await soundInAll(mac.page, '12-last-known');
  await mac.page.goForward();
  await mac.page.clock.runFor(2 * 60_000);
  await sees(mac.page, /Green Line to Opal Terrace, \d+:\d\d, the last known time/);
  const last = await times();
  assert.match(last.rows.join(), /^\d+:\d\d,\d+:\d\d$/, 'the train that was 5 minutes away has left the list');
  assert.equal(last.rows[0], last.number);
  assert.ok(last.alike);
  await soundInAll(mac.page, '12-live-last-known');
  await mac.page.goBack();
  assert.equal(failed().length, before_, 'nothing leaves without a signal');
  await mac.context.setOffline(false);
  await shows(mac.page, /Red Line to Oak Gate, 14 minutes/);
  await until(() => failed().length > before_, 'the failure is sent once the signal is back');
  await new Promise((r) => setTimeout(r, 500));
  assert.deepEqual(failed().slice(before_).map(({ properties }) => properties.reason), ['no_signal']);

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
  await phone.hold(await mac.passkey());
  await mac.context.close();

  // No signal: first with the page open, then opening it afresh.
  await phone.page.evaluate(() => navigator.serviceWorker.ready);
  await phone.page.reload();
  // With its times, since an answer still on its way when the signal drops is shown as new for one more read.
  await shows(phone.page, /Red Line to Oak Gate, 14 minutes.* Prairie Fields to Basalt Point/);
  await phone.context.setOffline(true);
  await sees(phone.page, 'No signal.');
  await shot(phone.page, '13-signal-lost');
  await phone.page.clock.install();
  await phone.page.reload();
  await sees(phone.page, 'No signal.');
  await phone.page.getByRole('heading', { name }).waitFor();
  assert.equal(await phone.page.getByRole('button').count(), 0, 'offers no sign-in before knowing that it is needed');
  await soundInAll(phone.page, '14-opened-offline');
  await phone.context.setOffline(false);
  // Chrome sends no "online" event to a page loaded offline, so this runs on to the first retry.
  await phone.page.clock.runFor(50_000);
  await shows(phone.page, /Prairie Fields to Basalt Point/);

  await add(phone.page, 'Prairie Fields', 'Nimbus Hill');
  await save(phone.page);
  await shows(phone.page, /Oak Gate, 14 minutes.* Prairie Fields to Nimbus Hill/);
  // The clock here is the test's, so it has to be run on for the batch to leave.
  await phone.page.clock.runFor(2_000);
  await until(() => saves() === 2, 'each saved route is counted');
  const doomed = route(phone.page, /Prairie Fields to Nimbus Hill/);
  await doomed.click();
  await phone.page.locator('#live .train').first().waitFor({ timeout: 10_000 });
  assert.match(await due('Nimbus Hill'), /^\d+:\d\d$/, 'Metro gave the time where you get off, so it is told as it is');
  await phone.page.goBack();

  // Deleting while WMATA's data cannot be read removes that route and keeps the other's old times.
  await stop();
  await serve({ SETUP_CODE: CODE });
  await doomed.click();
  await phone.page.getByRole('button', { name: 'Delete route' }).click();
  await doomed.waitFor({ state: 'detached', timeout: 10_000 });
  await shows(phone.page, /Red Line to Oak Gate, about 1[34] minutes.* Prairie Fields to Basalt Point/);

  await phone.page.reload();
  await sees(phone.page, 'The Metro data key is not set up yet');
  await shows(phone.page, 'Gym. Saved route Prairie Fields to Basalt Point. No train times.');
  await shot(phone.page, '15-missing-key');

  await phone.page.getByRole('link', { name: 'Settings' }).click();
  await phone.page.getByRole('button', { name: 'Sign out this device' }).click();
  await signIn(phone.page).first().waitFor();
  assert.equal(await phone.page.locator('#route-list li').count(), 0, 'signing out clears the saved routes');

  // The phone need not hold an earlier passkey: a new setup code adds one for another device.
  await stop();
  await serve({ WMATA_API_KEY: KEY, SETUP_CODE: `${CODE}-2` });
  const tablet = await device(IPAD);
  await tablet.page.goto(origin);
  await signIn(tablet.page).first().waitFor();
  await shot(tablet.page, '16-second-device');
  await tablet.page.getByRole('button', { name: 'Use a setup code' }).click();
  await tablet.page.getByLabel('Setup code').fill('mistyped');
  await tablet.page.getByRole('button', { name: 'Create passkey' }).click();
  await sees(tablet.page, 'That setup code is wrong or already used.');
  // Coming back after copying the code again rechecks the sign-in, which clears the message.
  await tablet.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await tablet.page.locator('#landing').getByText('That setup code is wrong or already used.').waitFor({ state: 'hidden' });
  await tablet.page.getByLabel('Setup code').fill(`${CODE}-2`, { timeout: 5_000 });
  await shot(tablet.page, '17-second-device-code');
  await tablet.page.getByRole('button', { name: 'Create passkey' }).click();
  await shows(tablet.page, /Prairie Fields to Basalt Point/);

  // The phone is lost while signed in. Being shown again makes a page read at once.
  const wake = ({ page }) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const faceId = () => signIn(phone.page).first();
  await phone.page.reload();
  await faceId().click();
  await shows(phone.page, /Prairie Fields to Basalt Point/);
  await tablet.page.getByRole('link', { name: 'Settings' }).click();
  const rows = (list) => tablet.page.locator(`#${list} li > span`).evaluateAll((spans) => spans.map((span) => [...span.children].map((part) => part.textContent)));
  await tablet.page.locator('#devices li').nth(2).waitFor();
  assert.deepEqual(await rows('devices'), [['This device', 'iPad'], ['iPhone', 'Last used today'], ['Mac or iPad', 'Last used today']]);
  assert.deepEqual(await rows('passkeys'), [['Used on iPhone', 'Last sign-in today.'], ['Used on iPad', 'Last sign-in today. This device uses it.']]);
  await soundInAll(tablet.page, '18-devices');
  await tablet.page.setViewportSize({ width: 320, height: 700 });
  await soundInAll(tablet.page, '18-narrow-devices');
  await tablet.page.setViewportSize({ width: 390, height: 844 });
  await tablet.page.getByRole('button', { name: 'Sign out iPhone' }).click();
  await tablet.page.getByRole('button', { name: 'Sign out iPhone' }).waitFor({ state: 'detached' });
  await wake(phone);
  await faceId().waitFor();
  assert.equal(await phone.page.locator('#route-list li').count(), 0, 'a phone signed out from elsewhere shows no routes');

  // Signing out alone does not stop Face ID. Removing the passkey does.
  await faceId().click();
  await shows(phone.page, /Prairie Fields to Basalt Point/);
  await wake(tablet);
  await tablet.page.getByRole('button', { name: 'Sign out iPhone' }).waitFor();
  const question = tablet.page.getByRole('alertdialog', { name: 'Remove this passkey?' });
  await tablet.page.getByRole('button', { name: 'Remove passkey: Used on iPhone' }).click();
  await question.getByText('2 other devices will be signed out: iPhone, and Mac or iPad.').waitFor();
  assert.equal(await question.getByText('This device').count(), 0);
  await soundInAll(tablet.page, '19-remove-passkey');
  await question.getByRole('button', { name: 'Keep it' }).click();
  assert.equal(await tablet.page.locator('#passkeys li').count(), 2, 'nothing is removed before the answer');
  // Held a moment too long, Enter also presses whatever the question opens on. If that removed the passkey, the question
  // would be gone from the next step.
  await tablet.page.getByRole('button', { name: 'Remove passkey: Used on iPhone' }).focus();
  await tablet.page.keyboard.down('Enter');
  await question.waitFor();
  await tablet.page.keyboard.down('Enter');
  await tablet.page.keyboard.up('Enter');
  await question.getByRole('button', { name: 'Keep it' }).click();
  // A removal that never got through is not sent again, so the lost phone keeps its access until the person asks again.
  await tablet.page.route('**/api/auth/passkeys/*', (request) => request.abort());
  await tablet.page.getByRole('button', { name: 'Remove passkey: Used on iPhone' }).click();
  await question.getByRole('button', { name: 'Remove passkey' }).click();
  await sees(tablet.page, 'may not have been done');
  await soundInAll(tablet.page, '19-removal-unanswered');
  await tablet.page.unroute('**/api/auth/passkeys/*');
  await tablet.page.getByRole('button', { name: 'Remove passkey: Used on iPhone' }).click();
  await question.getByRole('button', { name: 'Remove passkey' }).click();
  await tablet.page.locator('#devices li').nth(1).waitFor({ state: 'detached' });
  assert.deepEqual(await rows('passkeys'), [['Used on iPad', 'Last sign-in today. This device uses it.']]);
  await shot(tablet.page, '20-passkey-removed');
  await wake(phone);
  await faceId().click();
  await sees(phone.page, 'This passkey no longer works here. Use a setup code to make a new one.');
  await soundInAll(phone.page, '21-passkey-refused');

  // The passkey in hand may be the lost phone's too, when iCloud shares it. On the smallest phone the largest text makes
  // this question taller than the screen. Opened on its last button, it hid its own heading.
  await tablet.page.setViewportSize({ width: 320, height: 568 });
  await tablet.page.evaluate(() => (document.documentElement.style.fontSize = '34px'));
  await tablet.page.getByRole('button', { name: 'Remove passkey: Used on iPad' }).click();
  await question.getByText('This device uses it too. It stays signed in now, but signing in here again will need a new setup code.').waitFor();
  assert.ok(await question.evaluate((sheet) => sheet.querySelector('h2').getBoundingClientRect().top >= sheet.getBoundingClientRect().top), 'the question opens on its heading');
  await soundInAll(tablet.page, '22-narrow-remove-own-passkey');
  await tablet.page.setViewportSize({ width: 390, height: 844 });
  await soundInAll(tablet.page, '22-remove-own-passkey');
  await question.getByRole('button', { name: 'Remove passkey' }).click();
  await sees(tablet.page, 'There are none left. The next sign-in needs a new setup code.');
  await soundInAll(tablet.page, '23-no-passkeys');
  for (let i = 0; (await tablet.passkey()) && i < 50; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(await tablet.passkey(), undefined, 'the device itself forgets the removed passkey');
  await tablet.page.getByRole('link', { name: 'Back to routes' }).click();
  await tablet.page.reload();
  await shows(tablet.page, /Prairie Fields to Basalt Point/);
  await tablet.page.getByRole('link', { name: 'Settings' }).click();
  await tablet.page.getByRole('button', { name: 'Sign out this device' }).click();
  await tablet.page.getByLabel('Setup code').waitFor();
  assert.equal(await signIn(tablet.page).count(), 0, 'no Face ID button once no passkey is left');
  // Longer than a batch waits, so that whatever this signed-out page counted has been sent.
  await new Promise((r) => setTimeout(r, 2500));

  // A visit sends what it has counted as soon as it is hidden, unless the person asked not to be tracked.
  for (const [asked, batches] of [[false, 1], [true, 0]]) {
    const other = await device(MAC);
    await other.page.addInitScript((value) => Object.defineProperty(navigator, 'globalPrivacyControl', { get: () => value }), asked);
    let sent = 0;
    other.context.on('request', (request) => request.url().endsWith('/api/count') && sent++);
    await other.page.goto(origin);
    await other.page.getByLabel('Setup code').waitFor();
    await other.page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(sent, batches, `batches sent when tracking is ${asked ? 'refused' : 'not refused'}`);
    await other.context.close();
  }

  const events = ['app_opened', 'landing_opened', 'screen_opened', 'section_reached', 'setup_finished', 'sign_in_ended', 'sign_in_pressed', 'times_failed'];
  assert.deepEqual([...new Set(counted.map(({ event }) => event))].sort(), events);
  assert.equal(saves(), 2, 'one for each route saved');
  // A sign-out and a new sign-in on the same page are neither another visitor nor another open of the app.
  for (const events of Object.values(Object.groupBy(counted, ({ distinct_id }) => distinct_id))) {
    const names = events.map(({ event }) => event);
    assert.ok(names.filter((name) => name === 'app_opened').length <= 1, 'the app is opened once a visit');
    const opened = names.indexOf('app_opened');
    assert.ok(opened < 0 || !names.includes('landing_opened', opened), 'a sign-out is not another visitor');
  }
  const screens = new Set(counted.filter(({ event }) => event === 'screen_opened').map(({ properties }) => properties.screen));
  assert.deepEqual([...screens].sort(), ['add', 'live', 'routes', 'settings']);
  // No station, route name, code, key, cookie or browser name in anything sent.
  assert.doesNotMatch(requests.join(), /Prairie|Basalt|Nimbus|Cedar|Gym|E2E-CODE|e2e-metro-key|cookie|session=|Mozilla|a-page|with=words/i);

  // Bus stops, beside the route saved before. From here the made-up Metro is told what to leave unanswered.
  await stop();
  await serve({ WMATA_API_KEY: KEY, SETUP_CODE: `${CODE}-3` });
  const metro = (what = '') => fetch(`${origin}/made-up?${what}`);
  const rider = await device(IPHONE);
  const { page } = rider;
  /** The name and value of each count this page sends. */
  const sent = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/count')) sent.push(...JSON.parse(request.postData()).n.map(([name, value]) => `${name} ${value}`));
  });
  await page.clock.install();
  let ahead = 0;
  /** Lets time go by, for the page and for the Worker, with Metro as `what` has it from then on. */
  const pass = async (ms, what = '') => {
    ahead += ms;
    await metro(`${what}&ahead=${ahead}`);
    await page.clock.fastForward(ms);
  };
  await page.goto(origin);
  await page.getByRole('button', { name: 'Set up sign-in' }).click();
  await page.getByLabel('Setup code').fill(`${CODE}-3`);
  await page.getByRole('button', { name: 'Create passkey' }).click();
  await shows(page, /^Gym/);

  const finder = page.getByRole('dialog', { name: 'Find a bus stop' });
  const box = page.getByRole('combobox', { name: 'Corner, bus or stop number' });
  const stopSheet = page.locator('#stop-sheet');
  const addStop = async () => {
    await page.getByRole('button', { name: 'Add a route or a bus stop' }).click();
    await page.getByRole('button', { name: /^A bus stop/ }).click();
  };
  const pick = async (words, corner) => {
    await box.fill(words);
    await page.getByRole('option', { name: corner }).click();
  };
  const southbound = stopSheet.getByRole('button', { name: /^Southbound/ });
  const saveStop = page.getByRole('button', { name: 'Save stop' });
  const notDone = 'No answer, so that may not have been done.';

  await page.getByRole('button', { name: 'Add a route or a bus stop' }).click();
  await soundInAll(page, '24-what-to-add');
  await metro('down=/jStops');
  await page.getByRole('button', { name: /^A bus stop/ }).click();
  await sees(stopSheet, 'Metro’s bus list is not answering. Try again in a minute.');
  await page.setViewportSize({ width: 320, height: 700 });
  await soundInAll(page, '25-narrow-no-stop-list');
  await page.setViewportSize({ width: 390, height: 844 });
  await pass(60_000);
  await stopSheet.getByRole('button', { name: 'Try again' }).click();
  await box.fill('zebra');
  await sees(stopSheet, 'No stop matches. Try one street name, or a bus number.');
  await box.fill('rain');
  await page.getByRole('option', { name: 'Meadow Ln and Rain St M20 M22 M24' }).waitFor();
  await soundInAll(page, '25-find-a-stop');

  // The next buses are told only while they are read, and a side without a bus to board is not offered.
  await pass(0, 'down=bus-gtfsrt');
  await pick('cloud', /^Cloud Ave and Rain St NW/);
  await sees(stopSheet, 'Live times are not available now.');
  assert.doesNotMatch(await southbound.textContent(), /min|No live bus/, 'an unread bus is not said to be missing');
  await stopSheet.getByRole('button', { name: 'Back' }).click();
  await pass(60_000);
  await pick('cloud', /^Cloud Ave and Rain St NW/);
  await stopSheet.getByRole('button', { name: /^Southbound D70 to Archives [56] min D74 to Harbor Point Stop 9000005$/ }).waitFor();
  await sees(stopSheet, 'No bus to board on this side.');
  assert.equal(await stopSheet.locator('#stop-sides').getByRole('button').count(), 2);
  await soundInAll(page, '26-which-way');

  await southbound.click();
  await sees(stopSheet, 'Which buses can you take southbound?');
  for (const tick of await stopSheet.getByRole('checkbox').all()) await tick.uncheck();
  assert.ok(await page.getByRole('button', { name: 'Pick a bus' }).isDisabled());
  for (const tick of await stopSheet.getByRole('checkbox').all()) await tick.check();
  await soundInAll(page, '27-which-buses');
  await rider.context.setOffline(true);
  await saveStop.click();
  await sees(stopSheet, notDone);
  await rider.context.setOffline(false);
  await saveStop.click();
  // Of the two buses chosen one is live, and the other is not left out unsaid.
  const CLOUD = 'Cloud Avenue and Rain Street NW, southbound\\.$';
  const TIME = '\\d+:\\d\\d [AP]M';
  await shows(page, new RegExp(`^Cloud Avenue bus\\. D70 to Archives, [56] minutes, then D70 in 1[78] minutes\\. No live D74\\. Timetable ${TIME}\\. ${CLOUD}`));

  await addStop();
  await pick('14 park', /^14th St and Park Rd NW/);
  await southbound.click();
  await saveStop.click();
  await shows(page, /^14th Street bus\. D50 to Archives, [34] minutes, then D5X in [89] minutes and D50 in 1[67] minutes\. 14th Street and Park Road NW, southbound\.$/);
  // A corner with one stop has no side to pick.
  await addStop();
  await pick('meadow', /^Meadow Ln/);
  await sees(stopSheet, 'M22 only ends here, so you cannot board it.');
  await saveStop.click();
  await shows(page, new RegExp(`^Meadow Lane bus\\. By the timetable, M20 to Meadow Hill at ${TIME}, then M20 at ${TIME} and M20 at ${TIME}\\. No live bus yet\\. No more M24 to(day|night)\\.`));
  // Nobody can board where every bus ends its trip, so there is nothing to save.
  await addStop();
  await pick('harbor', /^Harbor Point/);
  await sees(stopSheet, 'Every bus only ends its trip here, so there is none to board.');
  assert.equal(await saveStop.count(), 0);
  await stopSheet.getByRole('button', { name: 'Find another stop' }).click();
  await pick('9000100', /^Orchard Rd and Gate 1/);
  await sees(stopSheet, 'is the only bus here, with no trips today.');
  await saveStop.click();
  await shows(page, /^Orchard Road bus\. No more buses to(day|night)\. Orchard Road and Gate 1\.$/);
  // Saved behind the route, and in the order saved.
  assert.deepEqual(await page.locator('#route-list a').evaluateAll((links) => links.map((link) => link.textContent.split('.')[0])),
    ['Gym', 'Cloud Avenue bus', '14th Street bus', 'Meadow Lane bus', 'Orchard Road bus']);
  await soundInAll(page, '28-routes-and-stops');
  await page.setViewportSize({ width: 320, height: 700 });
  await soundInAll(page, '28-narrow-routes-and-stops');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await page.locator('.bus').first().evaluate((drawn) => getComputedStyle(drawn).transitionDuration), '0s', 'no bus glides for a person who asked for less motion');
  await page.emulateMedia({ reducedMotion: null });

  await route(page, /^14th Street bus/).click();
  await sees(page, 'Stop 9000001, southbound.');
  /** The open stop's list: each bus with its minutes and clock time, and whether the first agrees with the big number. */
  const next = async () => {
    await page.locator('#stop-body .road-down').waitFor();
    return page.locator('#stop-body').evaluate((open) => ({
      number: open.querySelector('.lead b').textContent,
      rows: [...open.querySelectorAll('.road-down li')].map((row) => row.innerText.replace(/\s+/g, ' ').trim()),
    }));
  };
  const open = await next();
  assert.match(open.rows.join('|'), /^D50 to Archives [34] min \d+:\d\d\|D5X to McPherson Sq [89] min \d+:\d\d\|D50 to L'Enfant Plaza 1[67] min \d+:\d\d(\|D\w\w to [^|]+ \d\d min \d+:\d\d){3}$/);
  assert.ok(open.rows[0].includes(` ${open.number} min`));
  await soundInAll(page, '29-stop');
  await page.getByRole('button', { name: 'Change buses' }).click();
  await stopSheet.getByRole('checkbox', { name: /^D5X/ }).uncheck();
  await stopSheet.getByLabel('Name').fill('Work');
  await soundInAll(page, '29-change-buses');
  await stopSheet.getByRole('button', { name: 'Save changes' }).click();
  await sees(page.locator('#stop-body'), /^Work\. D50 to Archives, [34] minutes, then D50 in 1[67] minutes and D50 in 2[56] minutes\./);
  await page.goBack();

  // The bus times stop alone: the trains stay as they are, and only the bus blocks say what is wrong.
  await pass(60_000, 'down=bus-gtfsrt');
  await shows(page, new RegExp(`^Cloud Avenue bus\\. Bus times from \\d+:\\d\\d\\. Metro’s bus list is not answering\\. D70 to Archives, about [345] minutes, then D70 in about 1[567] minutes\\. D74 by the timetable: ${TIME}\\. ${CLOUD}`));
  await shows(page, /^Meadow Lane bus\. Metro’s bus list is not answering\. These are timetable times\. By the timetable, M20/);
  await shows(page, /^Gym\. Red Line to Oak Gate, 14 minutes/);
  assert.equal((await page.locator('#message').textContent()).trim(), '', 'the page as a whole reports nothing wrong');
  await soundInAll(page, '30-bus-list-down');
  await pass(6 * 60_000, 'down=bus-gtfsrt');
  await shows(page, new RegExp(`^Cloud Avenue bus\\. Last known bus times\\. Metro’s bus list is not answering\\. D70 to Archives, ${TIME}, the last known time`));
  await soundInAll(page, '30-bus-list-long-down');

  // The trains stop alone.
  await pass(60_000);
  await shows(page, /^Work\. D50 to Archives, [34] minutes/);
  const trainsDown = 'down=StationPrediction,rail-gtfsrt';
  const failures = () => sent.filter((one) => one.startsWith('times_failed'));
  const earlier = failures().length;
  await pass(60_000, trainsDown);
  await sees(page, /Metro’s train times are not answering\. Last updated \d+:\d\d [AP]M\./);
  await shows(page, /^Gym\. Red Line to Oak Gate, about 1[1-4] minutes/);
  await shows(page, /^Work\. D50 to Archives, [34] minutes/);
  await soundInAll(page, '31-trains-down');
  // The trains are not this screen's matter.
  await route(page, /^Work/).click();
  await sees(page, 'Stop 9000001, southbound.');
  assert.equal((await page.locator('#message').textContent()).trim(), '', 'an open stop says nothing of the trains');
  // A fault once seen: with only the trains failing, its times grew minutes old and still looked live.
  for (let failed = 2; failed <= 5; failed++) {
    await pass(26_000, trainsDown);
    await sees(page.locator('#stop-body'), /^Updated (1?\d|2[0-4]) seconds? ago$/);
  }
  await until(() => failures().length > earlier, 'the failure is counted');
  assert.deepEqual(failures().slice(earlier), ['times_failed unavailable'], 'failed reads in a row are one spell, though the buses still answer');
  await page.goBack();

  // No signal: about, then after 5 minutes the last known times. The open stop agrees with itself.
  await pass(60_000);
  await shows(page, /^Gym\. Red Line to Oak Gate, 14 minutes/);
  await rider.context.setOffline(true);
  await shows(page, /^Cloud Avenue bus\. D70 to Archives, about [456] minutes/);
  assert.deepEqual([await page.locator('#route-list .hollow .bus').count(), await page.locator('#route-list .bus').count()], [4, 4], 'every bus on the roads is hollow');
  await soundInAll(page, '32-signal-lost');
  await route(page, /^Work/).click();
  const unheard = await next();
  assert.match(unheard.rows[0], /^D50 to Archives about [234] min \d+:\d\d$/);
  assert.ok(unheard.rows[0].includes(` about ${unheard.number} min`));
  await soundInAll(page, '32-stop-signal-lost');
  await page.setViewportSize({ width: 320, height: 700 });
  await soundInAll(page, '32-narrow-stop-signal-lost');
  await page.setViewportSize({ width: 390, height: 844 });
  await pass(7 * 60_000);
  await sees(page, /No signal for \d minutes\. Showing the last known times\./);
  await sees(page.locator('#stop-body'), new RegExp(`^Work\\. D50 to L'Enfant Plaza, ${TIME}, the last known time`));
  const lastKnown = await next();
  assert.match(lastKnown.rows[0], /^D50 to L'Enfant Plaza \d+:\d\d$/);
  assert.ok(lastKnown.rows[0].endsWith(` ${lastKnown.number}`));
  await soundInAll(page, '33-stop-last-known');
  await page.goBack();
  await shows(page, new RegExp(`^Work\\. D50 to L'Enfant Plaza, ${TIME}, the last known time`));
  await soundInAll(page, '33-last-known');

  // Metro drops a stop from its list. The answer that finds the list a day old still comes from it, and the new one is
  // read meanwhile.
  await rider.context.setOffline(false);
  await pass(26 * 3_600_000, 'gone=9000005');
  const listed = () => page.evaluate(async () => (await (await fetch('/api/bus/stops')).text()).includes('9000005'));
  for (let i = 0; (await listed()) && i < 50; i++) await new Promise((r) => setTimeout(r, 100));
  await page.reload();
  await route(page, /^Cloud Avenue bus\. No longer listed\./).click();
  await page.getByRole('button', { name: 'Find another stop' }).waitFor();
  await soundInAll(page, '34-no-longer-listed');
  assert.equal(await page.getByRole('button', { name: 'Change buses' }).count(), 0);
  await page.getByRole('button', { name: 'Find another stop' }).click();
  await finder.getByRole('button', { name: 'Cancel' }).click();
  await rider.context.setOffline(true);
  await page.getByRole('button', { name: 'Remove stop' }).click();
  await sees(page, notDone);
  await rider.context.setOffline(false);
  await page.getByRole('button', { name: 'Remove stop' }).click();
  await shows(page, /^Work/);
  assert.equal(await route(page, /^Cloud Avenue bus/).count(), 0);

  // Twenty stops are the most.
  await page.evaluate(async () => {
    for (let gate = 1; gate <= 17; gate++)
      await fetch('/api/bus/saved', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ stop: String(9_000_100 + gate), buses: ['C99'], name: `Gate ${gate}` }) });
  });
  await addStop();
  await pick('cloud station', /^Cloud Station/);
  await saveStop.click();
  await sees(stopSheet, 'Remove a bus stop before saving another.');
  await stopSheet.getByRole('button', { name: 'Cancel' }).click();

  // Bus stops alone are a list, not an empty one.
  await route(page, /^Gym/).click();
  await page.getByRole('button', { name: 'Delete route' }).click();
  await route(page, /^Gym/).waitFor({ state: 'detached' });
  await shows(page, /^Work\. D50 to Archives/);
  assert.equal(await page.locator('#empty').isVisible(), false);

  // The owner's private link. The browser's own share sheet and clipboard are the computer's, so what they are given is kept.
  await page.addInitScript(() => {
    window.given = [];
    navigator.share = async ({ url }) => void window.given.push(url);
    navigator.clipboard.writeText = async (words) => void window.given.push(words);
  });
  await pass(60_000);
  await page.reload();
  await page.getByRole('link', { name: 'Settings' }).click();
  const sharing = page.getByRole('region', { name: 'Share with a friend' });
  const handOut = async () => {
    for (const way of ['Share link', 'Copy link']) await sharing.getByRole('button', { name: way }).click();
    await sees(sharing, 'Copied. Paste it in a message to your friend.');
    const [shared, copied] = await page.evaluate(() => window.given.splice(0));
    assert.equal(copied, shared);
    return shared;
  };
  await sharing.getByRole('button', { name: 'Make a link' }).click();
  const link = await handOut();
  assert.match(link, new RegExp(`^${origin}/friend#[\\w-]{43}$`));
  await soundInAll(page, '35-link-made');
  await page.setViewportSize({ width: 320, height: 700 });
  await soundInAll(page, '35-narrow-link-made');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  assert.equal(await handOut(), link, 'the link can be sent to the next friend too');

  /** A friend's iPhone, in a tab of Safari or opened from the Home Screen, each with a storage of its own. */
  const friendly = async (standalone) => {
    const phone = await device(IPHONE);
    const asked = [];
    phone.page.on('request', (request) => {
      const { pathname, search } = new URL(request.url());
      asked.push(`${pathname}${search}${pathname === '/api/count' ? request.postData() : ''}`);
    });
    await phone.page.addInitScript((opened) => {
      Object.defineProperty(navigator, 'standalone', { value: opened });
      Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 });
    }, standalone);
    await phone.page.clock.install({ time: Date.now() + ahead });
    await phone.page.goto(link);
    return { ...phone, asked };
  };
  const tab = await friendly(false);
  const homeFirst = tab.page.getByRole('heading', { name: 'First, put this app on your Home Screen' });
  await homeFirst.waitFor();
  assert.equal(await tab.page.getByRole('button', { name: 'Add a route' }).count(), 0, 'asks for the Home Screen before the first save');
  await soundInAll(tab.page, '36-friend-in-safari');
  await tab.page.setViewportSize({ width: 320, height: 700 });
  await soundInAll(tab.page, '36-narrow-friend-in-safari');
  await tab.page.getByRole('button', { name: 'Use it in Safari anyway' }).click();
  await tab.page.getByRole('button', { name: 'Add a route' }).waitFor();
  assert.equal(await homeFirst.isVisible(), false);
  await tab.context.close();

  const friend = await friendly(true);
  await sees(friend.page, 'Save your first route');
  await sees(friend.page, 'This app is not made or endorsed by WMATA.');
  await soundInAll(friend.page, '37-friend-first-visit');
  await add(friend.page, 'Prairie Fields', 'Basalt Point', 'Class');
  await save(friend.page);
  const CLASS = /^Class\. Red Line to Oak Gate, 14 minutes, then 25 and 46 minutes\. Prairie Fields to Basalt Point, change at Cedar Row for Green\./;
  const PARK = /^14th Street bus\. D50 to .*, \d+ minutes?, .* 14th Street and Park Road NW, southbound\.$/;
  await shows(friend.page, CLASS);
  await friend.page.getByRole('button', { name: 'Add a route or a bus stop' }).click();
  await friend.page.getByRole('button', { name: /^A bus stop/ }).click();
  await friend.page.getByRole('combobox', { name: 'Corner, bus or stop number' }).fill('14 park');
  await friend.page.getByRole('option', { name: /^14th St and Park Rd NW/ }).click();
  await friend.page.locator('#stop-sheet').getByRole('button', { name: /^Southbound/ }).click();
  await friend.page.getByRole('button', { name: 'Save stop' }).click();
  await shows(friend.page, PARK);
  await route(friend.page, CLASS).click();
  await friend.page.locator('#live .train').first().waitFor();
  await soundInAll(friend.page, '38-friend-route');
  await friend.page.goBack();
  await friend.page.reload();
  const theirs = () => friend.page.locator('#route-list a').evaluateAll((links) => links.map((one) => one.textContent.split('.')[0]));
  await shows(friend.page, CLASS);
  await shows(friend.page, PARK);
  assert.deepEqual(await theirs(), ['Class', '14th Street bus'], 'what the friend saved, and none of the owner’s');
  assert.equal(friend.page.url(), link, 'the Home Screen keeps the address, so the secret stays in it');

  // Ended by the owner, the link gives no more times, and what the friend saved stays.
  const ending = page.getByRole('alertdialog', { name: 'End this link?' });
  await sharing.getByRole('button', { name: 'End link' }).click();
  await soundInAll(page, '39-end-the-link');
  await ending.getByRole('button', { name: 'End link' }).click();
  await sharing.getByRole('button', { name: 'Make a link' }).waitFor();
  await wake(friend);
  await sees(friend.page, 'This link has ended, so there are no times.');
  await shows(friend.page, 'Class. Saved route Prairie Fields to Basalt Point. No train times.');
  await shows(friend.page, '14th Street bus. No bus times. 14th Street and Park Road NW, southbound.');
  assert.equal(await friend.page.getByRole('button', { name: 'Add a route' }).count(), 0, 'nothing can be added without a link');
  await soundInAll(friend.page, '40-link-ended');
  await friend.page.setViewportSize({ width: 320, height: 700 });
  await soundInAll(friend.page, '40-narrow-link-ended');
  await friend.page.setViewportSize({ width: 390, height: 844 });
  const paste = async (words) => {
    await friend.page.getByLabel('Private link').fill(words);
    await friend.page.getByRole('button', { name: 'Use this link' }).click();
  };
  await paste(link.slice(0, -1));
  await sees(friend.page, 'That is not the whole link.');
  await sharing.getByRole('button', { name: 'Make a link' }).click();
  const second = await handOut();
  assert.notEqual(second, link);
  await paste(second);
  await shows(friend.page, CLASS);
  // The icon on the Home Screen goes on opening the first link's address.
  await friend.page.goto('about:blank');
  await friend.page.goto(link);
  await shows(friend.page, CLASS);
  await route(friend.page, CLASS).click();
  await friend.page.getByRole('button', { name: 'Delete route' }).click();
  await route(friend.page, /^Class/).waitFor({ state: 'detached' });
  await friend.page.reload();
  await shows(friend.page, PARK);
  assert.deepEqual(await theirs(), ['14th Street bus']);

  await friend.page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const asked = friend.asked.join('\n');
  assert.match(asked, /api\/count.*screen_opened/);
  for (const one of [link, second]) assert.ok(!asked.includes(one.split('#')[1]), 'the secret is in no address and no count');
  assert.doesNotMatch(asked, /api\/(?!friend\/|count)/, 'a friend’s page asks nothing of the owner’s addresses');
  assert.doesNotMatch(friend.asked.filter((one) => one.startsWith('/api/count')).join(), /Class|Prairie|Basalt|stop|bus|street|friend/i, 'no count tells what they saved, or that they came by the link');
  assert.deepEqual(await friend.context.cookies(), [], 'a friend has no sign-in');
  await page.getByRole('link', { name: 'Back to routes' }).click();

  // A sign-in that ended while a stop is open leaves none of it behind.
  await route(page, /^Work/).click();
  await sees(page, 'Stop 9000001, southbound.');
  await rider.context.clearCookies();
  await wake(rider);
  await signIn(page).first().waitFor();
  assert.equal(await page.locator('#route-list li, #stop-body > *').count(), 0, 'no saved stop is left on the page');
  assert.doesNotMatch(sent.join(), /stop|bus|\bwork\b|cloud|street|lane|road|\d/i, 'no count tells that a bus stop was saved or opened, or which');

  assert.ok(bodies.length > 10);
  assert.ok(bodies.every((body) => !body.includes(KEY)), 'no response carries the Metro key');
  console.log('e2e passed');
} finally {
  await browser.close();
  await stop();
  posthog.closeAllConnections();
  posthog.close();
  rmSync(state, { recursive: true, force: true });
}

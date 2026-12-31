// Routes and sign-in half of the browser journey. Intent: passkey sign-in works with a one-time setup code, routes
// survive a republish and match on a second device, a stranger gets no page data, a missing key and no signal each show
// a plain message, and the key is never sent to the browser. From the approved map design: each route is told by line,
// minutes and stations, delays and old times are told in words and by the line and trains, nothing is cut off at the
// largest text, colors and labels pass an accessibility check, and trains do not glide for a person who asked for less
// motion. From the ask to end a lost phone's sign-in: another device signs the phone out, removes its passkey so that it
// cannot come back, and stays signed in itself. From the iPhone app's plan: its sign-in page asks for the passkey and
// sends a code to the app alone, and Settings lists the app and ends its sign-in. From the approved landing page:
// whoever is not signed in gets it, ready for a first passkey or an earlier one, whoever is signed in never sees it,
// its trains keep up with the reader, or stand still for a person who asked for less motion, and a button answers where
// it was pressed. From the ask that the landing page say the app shows buses: it draws a saved bus stop's road with its
// buses. From the ask for analytics: each listed count arrives, once for what happens once, holding nothing of a trip;
// a person who asked not to be tracked is not counted; and the app works while PostHog does not answer.
// Runs the Worker locally on made-up test responses, in Chrome with a virtual passkey device, and a stand-in
// for PostHog that takes each request and never answers it. Shared helpers are in test/e2e-support.mjs.
// Set E2E_SHOTS to a folder to keep screenshots.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { wrong } from '../scripts/live.mjs';
import { KEY, CODE, origin, counted, requests, until, visitOf, serve, stop, bodies, IPHONE, IPAD, MAC, device, shot, signIn, sees, route, shows, add, save, soundInAll, untold, told, close, wake } from './e2e-support.mjs';

try {
  // A first install, before the key is set.
  await serve({ SETUP_CODE: CODE });

  const stranger = await fetch(`${origin}/api/board`);
  assert.equal(stranger.status, 401);
  assert.deepEqual(await stranger.json(), { error: 'signed_out' });
  // The check that runs after each publish must agree that this app is well.
  assert.equal(await wrong(origin), undefined);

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
  // With its times: the saved route alone shows while the trains are still being read, and running the clock then
  // would time that read out.
  await shows(mac.page, /Red Line to Oak Gate, 14 minutes.* Prairie Fields to Basalt Point/);
  assert.equal(await after(20_000), 0);
  assert.equal(await after(6_000), 1, 'reads again after 25 seconds');
  await visibility('hidden');
  assert.equal(await after(120_000), 0, 'reads nothing while hidden');
  const before = reads;
  const shown = mac.page.waitForResponse('**/api/board*');
  await visibility('visible');
  await (await shown).finished();
  // A read that running the clock timed out leaves its notice up until this answer is on screen.
  await mac.page.getByText('No signal.').waitFor({ state: 'hidden' });
  assert.equal(reads - before, 1, 'reads at once when shown again');

  // From a failed check run: an answer whose status arrives and whose body does not was taken as an empty one, and the
  // page stopped at "Invalid time value", showing no notice and reading no more.
  const errors = [];
  const noted = (error) => errors.push(error.message);
  mac.page.on('pageerror', noted);
  await mac.page.route('**/api/board*', (request) => request.fulfill({ contentType: 'application/json', body: '{"routes":[' }));
  await wake(mac);
  await sees(mac.page, /No signal\. Last updated \d+:\d\d [AP]M\./);
  await untold(mac.page);
  assert.equal(await after(61_000), 1, 'goes on reading by itself, after longer for the failed read');
  await mac.page.getByText('No signal.').waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
  mac.page.off('pageerror', noted);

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

  // The iPhone app signs in: its page asks for the passkey by itself and sends the code to the app, whatever other
  // address is asked for. Without the app's half, it offers nothing. The page has a browser of its own, as in Apple's
  // sheet, closed when the code is sent: Chrome on Linux then asks whether to open the app, and until that is answered
  // no press reaches the page.
  const sheet = await device(IPHONE, await phone.passkey());
  await sheet.page.goto(`${origin}/iphone`);
  await sees(sheet.page, 'Open the app and sign in there.');
  assert.equal(await signIn(sheet.page).count(), 0);
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const page = `${origin}/iphone?challenge=${challenge}&redirect_uri=https://other.example/`;
  await sheet.page.route('**/api/auth/iphone/code', (request) => request.abort());
  await sheet.page.goto(page);
  await sees(sheet.page, 'No signal. Connect to the internet, then try again.');
  await soundInAll(sheet.page, '27-iphone-app');
  await sheet.page.unroute('**/api/auth/iphone/code');
  await signIn(sheet.page).click();
  await until(() => sheet.sentTo.length, 'the page sent the code somewhere');
  const [, code] = sheet.sentTo.join(' ').match(/^com\.korabeland\.two-minutes-out:\/\/signed-in\?code=([\w-]+)$/);
  const traded = await fetch(`${origin}/api/auth/iphone/session`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', 'user-agent': 'iPhone app' },
    body: JSON.stringify({ code, verifier }),
  });
  const appCookie = traded.headers.get('set-cookie').split(';')[0];
  const appReads = async () => (await fetch(`${origin}/api/board`, { headers: { cookie: appCookie } })).status;
  assert.equal(await appReads(), 200);
  await phone.hold(await sheet.passkey());
  await sheet.context.close();

  // The phone is lost while signed in. Being shown again makes a page read at once.
  const faceId = () => signIn(phone.page).first();
  await phone.page.reload();
  await faceId().click();
  await shows(phone.page, /Prairie Fields to Basalt Point/);
  await tablet.page.getByRole('link', { name: 'Settings' }).click();
  const rows = (list) => tablet.page.locator(`#${list} li > span`).evaluateAll((spans) => spans.map((span) => [...span.children].map((part) => part.textContent)));
  await tablet.page.locator('#devices li').nth(3).waitFor();
  assert.deepEqual(await rows('devices'), [['This device', 'iPad'], ['iPhone', 'Last used today'], ['iPhone app', 'Last used today'], ['Mac or iPad', 'Last used today']]);
  assert.deepEqual(await rows('passkeys'), [['Used on iPhone', 'Last sign-in today.'], ['Used on iPad', 'Last sign-in today. This device uses it.']]);
  await soundInAll(tablet.page, '18-devices');
  await tablet.page.setViewportSize({ width: 320, height: 700 });
  await soundInAll(tablet.page, '18-narrow-devices');
  await tablet.page.setViewportSize({ width: 390, height: 844 });
  await tablet.page.getByRole('button', { name: 'Sign out iPhone app' }).click();
  await tablet.page.getByRole('button', { name: 'Sign out iPhone app' }).waitFor({ state: 'detached' });
  assert.equal(await appReads(), 401, 'the iPhone app signed out from Settings reads no trains');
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
  assert.ok(bodies.length > 10);
  assert.ok(bodies.every((body) => !body.includes(KEY)), 'no response carries the Metro key');
  console.log('routes and sign-in passed');
} finally {
  await close();
}

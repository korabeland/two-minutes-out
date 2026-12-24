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
import { readFileSync } from 'node:fs';
import { KEY, CODE, shots, state, freePort, port, inspector, origin, counted, requests, posthog, counting, until, visitOf, serve, stop, browser, bodies, IPHONE, IPAD, MAC, device, shot, signIn, sees, route, shows, add, save, axe, sound, soundInAll, untold, told, close } from './e2e-support.mjs';

try {
  // Bus stops, beside the route saved before. From here the made-up Metro is told what to leave unanswered.
  await serve({ WMATA_API_KEY: KEY, SETUP_CODE: `${CODE}-3` });
  const metro = (what = '') => fetch(`${origin}/made-up?${what}`);
  const wake = ({ page }) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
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
  await add(page, 'Prairie Fields', 'Basalt Point', 'Gym');
  await save(page);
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
  console.log('buses passed');
} finally {
  await close();
}

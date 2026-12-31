import { addSheet } from './add.js';
import { kindSheet, stopSheet } from './add-stop.js';
import { countApp, countLanding, send, tally } from './count.js';
import { accessLists } from './devices.js';
import { friend } from './friend.js';
import { across, draw } from './line.js';
import { age, delayAfter } from './refresh.js';
import { fillArt, routeBlock, routeScreen } from './screens.js';
import { linkForFriends } from './share.js';
import { stopBlock, stopScreen } from './stop-screens.js';
import { stopView, unanswered } from './stops.js';
import { clock, coming, LAST_KNOWN_AFTER, lead, untimed } from './trains.js';
import { count, notices } from './words.js';

// A friend's page has no sign-in, and none of its parts.
const { sendSignal, startAuthentication, startRegistration } = window.SimpleWebAuthnBrowser ?? {};
const $ = (id) => document.getElementById(id);
const MESSAGES = {
  offline: 'No signal. Connect to the internet and this page will try again.',
  missing_key: 'The Metro data key is not set up yet, so there are no train times.',
  rejected_key: 'Metro refused the data key, so there are no train times.',
  unavailable: 'Metro’s data is not answering. The page will try again.',
  unanswered: 'No answer, so that may not have been done. Check your signal and this page, then try again.',
  no_code: 'Enter the setup code first.',
  wrong_code: 'That setup code is wrong or already used.',
  passkey_refused: 'The passkey was not accepted. Try again.',
  unknown_passkey: 'This passkey no longer works here. Use a setup code to make a new one.',
  same_station: 'Pick two different stations.',
  no_stations: 'Pick both stations from the list.',
  no_way: 'No way between those two stations was found.',
  long_name: 'Use a shorter name.',
  too_many_routes: 'Delete a route before saving another.',
  unknown_stop: 'Metro no longer lists this stop. Find another one.',
  unknown_bus: 'Metro no longer lists one of these buses at this stop. Find the stop again.',
  bad_name: 'Give the stop a name of up to 18 characters.',
  too_many_stops: 'Remove a bus stop before saving another.',
  cancelled: 'Sign-in was cancelled.',
  signed_out: 'This device was signed out.',
  no_link: 'This page needs the private link a friend sent you. Open that link, or paste it here.',
  link_ended: 'This link has ended, so there are no times. What you saved is still on this phone. Ask whoever sent you the link for a new one, then paste it here.',
  bad_link: 'That is not the whole link. Copy all of it, then paste it here.',
  not_kept: 'This browser did not let the page save that. Allow it to keep website data, then try again.',
};
/** What stopped the reads, in front of when the last one was. */
const CAUSES = {
  offline: 'No signal',
  missing_key: 'The Metro data key is not set up yet',
  rejected_key: 'Metro refused the data key',
  unavailable: 'Metro’s data is not answering',
};
const explain = (error) => MESSAGES[error] ?? 'Something went wrong. Try again.';

let failures = 0;
let timer;
/** Counts reads, so that a slow answer never replaces a newer one. */
let reads = 0;
let readAt = null;
/** When the open route's times were received; its trains count their seconds from here. */
let base = 0;
let routes = [];
/** What Metro last said, by route id, and for the open route in the direction asked. */
let board = new Map();
let live = null;
/** Why the last read failed, or null. */
let trouble = null;
let stops = [];
/**
 * The bus part of the last answer, which fails apart from the trains: when Metro made its live times, null without
 * any; why the newest ones could not be read; whether the saved stops are known, and when they were last asked for.
 */
let bus = { readAt: null, unread: null, known: false, asked: 0 };
let stationsLoaded = false;
/** Whether the app is open: to the person signed in, or on a friend's page. */
let signedIn = false;
// Outlasts each sign-in check: leaving the app to copy the code must not take the form away.
let wantsCode = false;

const landing = $('landing');
/** Where the landing page answers: beside the button last pressed. */
let answers = landing?.querySelector('.lp-note');

/** The outcome of something the person did, until the next read or try. */
let told = null;
function say(error) {
  told = error ?? null;
  tell();
}

/** Whether the screen shows buses and no trains. */
const onlyBuses = () => screen?.name === 'stop' || (!routes.length && stops.length > 0);
/**
 * When the times on the screen were made, and what stopped the reads of them. A stop says itself what is wrong
 * with the bus times, so for buses alone that leaves a phone with no signal.
 */
const shownTimes = () =>
  onlyBuses() ? { at: bus.readAt, stopped: trouble === 'offline' || friend?.shut || !bus.known ? trouble : null } : { at: readAt, stopped: trouble };

/** The one notice at the top: what the person's last step led to, else why the times are old. */
function tell() {
  const now = Date.now();
  const { at, stopped } = shownTimes();
  const gone = at !== null && now - at > LAST_KNOWN_AFTER && !(onlyBuses() && bus.unread && !stopped);
  const last = at !== null && ` Last updated ${clock(at, true)}.`;
  // With buses on the page, "Metro's data" would be said of times that may still be good.
  const trains = stopped === 'unavailable' && stops.length > 0 && 'Metro’s train times are not answering';
  let [cause, since] = ['', ''];
  if (told) cause = explain(told);
  else if (stopped && (!last || !(stopped in CAUSES))) cause = trains ? `${trains}. The page will try again.` : explain(stopped);
  else if (stopped && gone) {
    cause = trains || CAUSES[stopped];
    since = ` for ${count(Math.floor((now - at) / 60_000), 'minute')}. Showing the last known times.`;
  } else if (stopped) [cause, since] = [`${trains || CAUSES[stopped]}.`, last];
  else if (gone) since = `Showing the last known times.${last}`;
  // Only the cause is announced, so a screen reader is not told each minute how long it has been.
  if ($('cause').textContent !== cause) $('cause').textContent = cause;
  $('since').textContent = since;
  $('message').classList.toggle('aloud', !cause && !since);
  $('message').classList.toggle('signal', !told && stopped === 'offline');
  if (!landing) return;
  // The part last used may be hidden by now.
  const [top, ...rest] = landing.querySelectorAll('.lp-note');
  const place = answers.closest('[hidden]') ? top : answers;
  for (const note of [top, ...rest]) {
    const words = note === place && told && !landing.hidden ? cause : '';
    if (note.textContent !== words) note.textContent = words;
  }
}

async function request(path, method = 'GET', body, { read = method === 'GET', headers, ...how } = {}) {
  // The page repeats its reads by itself, but never what the person asked for, which may be done although no answer came.
  let response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      body: body && JSON.stringify(body),
      headers: { ...headers, ...(body && { 'content-type': 'application/json' }) },
      ...how,
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error(read ? 'offline' : 'unanswered');
  }
  const data = await response.json().catch(() => null);
  if (response.status === 401) showSignIn(true);
  if (!response.ok) throw Object.assign(new Error(data?.error ?? (read ? 'unavailable' : 'unanswered')), { data });
  // The status can arrive and the body not, on a weak signal or past the time limit. Taken as an empty answer, it
  // leaves a read time that is not a number, which stops the page from showing or reading anything more.
  if (data === null) throw new Error(read ? 'offline' : 'unanswered');
  return data;
}

const api = friend ? friend.through(request) : request;

/** Shows one of three: the landing page, the app, or why neither could be opened. A friend's page has only the app. */
function reveal(shown) {
  for (const id of ['landing', 'closed', 'app']) if ($(id)) $(id).hidden = id !== shown;
  $('inside').hidden = shown === 'landing';
}

/** Forgets all that only the person signed in may see. */
function leave(shown) {
  signedIn = false;
  clearTimeout(timer);
  readAt = null;
  routes = [];
  board = new Map();
  live = null;
  stops = [];
  bus = { readAt: null, unread: null, known: false, asked: 0 };
  trouble = null;
  routesKnown = false;
  blocks.clear();
  $('route-list').replaceChildren();
  $('live-body').replaceChildren();
  $('stop-body').replaceChildren();
  screen = null;
  for (const open of [sheet, kinds, stopFinder]) open.close();
  access.clear();
  reveal(shown);
}

function showSignIn(hasPasskey) {
  const already = !landing.hidden;
  leave('landing');
  share.forget();
  countLanding(landing);
  for (const button of landing.querySelectorAll('.login')) button.hidden = !hasPasskey;
  $('to-code').hidden = hasPasskey;
  $('set-up').hidden = hasPasskey && !wantsCode;
  $('sign-in').hidden = !$('set-up').hidden;
  if (already) return;
  // Opened at its top, where what ended the sign-in must be told too.
  answers = landing.querySelector('.lp-note');
  scrolled = 0;
  window.scrollTo(0, 0);
}

const blocks = new Map();
const openRoute = routeScreen();
const openStop = stopScreen();
let screen = null;
/** Until the saved routes are read, an empty list does not say there are none. */
let routesKnown = false;

/** The address names the screen, so the phone's own back gesture works. */
function address() {
  const hash = friend ? friend.place() : location.hash;
  const [, id, back] = /^#route-(\d+)(-back)?$/.exec(hash) ?? [];
  if (id) return { name: 'live', id: Number(id), turned: Boolean(back) };
  const [, stop] = /^#stop-(\d+)$/.exec(hash) ?? [];
  if (stop) return { name: 'stop', id: stop };
  return { name: hash === '#settings' ? 'settings' : 'routes' };
}

const large = () => parseFloat(getComputedStyle(document.documentElement).fontSize) / 17 > 1.2;

/** A route as the screens need it at this moment. */
function view(route, { at = readAt, since = base, turned = false, waiting = false, shown } = {}) {
  const now = Date.now();
  const gone = readAt !== null && now - readAt > LAST_KNOWN_AFTER;
  const stale = trouble !== null || gone;
  const trains = route.trains ? coming(route.trains, at, now, shown) : [];
  return {
    route,
    trains,
    /** Every train still to come, those without a time last. Only `route` holds what was read, trains that have left included. */
    next: [...trains, ...untimed(route.trains ?? [])],
    turned,
    waiting,
    stale,
    gone,
    now,
    base: since,
    notices: notices(route),
    lead: lead(trains, { stale, gone }),
  };
}

/** A saved route with nothing read about it still shows, opens and can be deleted. */
const unread = ({ id, name, fromName, toName }) => ({ id, name, from: fromName, to: toName, legs: [], endsLine: false, trains: null });

/** A saved bus stop as the screens need it at this moment. */
const busView = (stop, shown) =>
  stopView(stop, { readAt: bus.readAt, unread: bus.unread, offline: trouble === 'offline' || Boolean(friend?.shut), now: Date.now(), shown });

/** What is saved, in the order it was. A stop stands after the last route that was there before it. */
const saved = () =>
  [
    ...routes.map((route) => ({ id: route.id, at: route.id, make: routeBlock })),
    ...stops.map((stop) => ({ id: stop.stop, at: stop.after + 0.5, make: stopBlock })),
  ].sort((a, b) => a.at - b.at);

function paintRoutes() {
  const shape = large();
  const width = $('route-list').clientWidth;
  const all = saved();
  for (const [id, block] of blocks) if (block.large !== shape || !all.some((one) => one.id === id)) blocks.delete(id);
  const nodes = all.map(({ id, make }) => {
    let block = blocks.get(id);
    if (!block) blocks.set(id, (block = { ...make(shape), large: shape }));
    return block.node;
  });
  const list = $('route-list');
  if (nodes.length !== list.children.length || nodes.some((node, i) => list.children[i] !== node)) list.replaceChildren(...nodes);
  for (const saved of routes) {
    const block = blocks.get(saved.id);
    const now = view(board.get(saved.id) ?? unread(saved), { shown: block.trains });
    block.trains = now.trains;
    block.show(now, width);
  }
  for (const stop of stops) {
    const block = blocks.get(stop.stop);
    const now = busView(stop, block.live);
    block.live = now.live;
    block.show(now, width);
  }
  const nothing = !all.length && routesKnown && bus.known && !friend?.shut;
  const home = nothing && Boolean(friend?.wantsHome);
  $('empty').hidden = !nothing || home;
  if (friend) {
    $('to-home').hidden = !home;
    $('about').hidden = all.length > 0 || !routesKnown;
  }
  $('add-open').hidden = !all.length || !stationsLoaded || Boolean(friend?.shut);
  $('add-first').hidden = !stationsLoaded;
  if (!$('empty').hidden) fillArt($('empty').querySelector('.art'), width || $('empty').clientWidth);
}

/** What is known of the open route before its own answer comes. */
function known({ id, turned }) {
  if (live?.id === id && live.turned === turned) return { route: live };
  const route = board.get(id) ?? unread(routes.find((saved) => saved.id === id));
  if (!turned) return { route };
  const legs = route.legs.map((leg) => ({ ...leg, stops: [...leg.stops].reverse() })).reverse();
  return {
    waiting: !trouble,
    route: { ...route, from: route.to, to: route.from, legs, changes: [...(route.changes ?? [])].reverse(), trains: null, delays: null, outages: null, travel: null, endsLine: false },
  };
}

function paintLive() {
  const { route, waiting } = known(screen);
  const body = $('live-body');
  if (!openRoute.node.isConnected) body.replaceChildren(openRoute.node);
  const trips = route.trips ?? [];
  const now = view({ ...route, trains: route.trains?.map((train, i) => ({ ...train, trip: trips[i] })) ?? null }, { turned: screen.turned, waiting, shown: openRoute.trains });
  openRoute.trains = now.trains;
  $('live').querySelector('h1').textContent = route.name ?? route.to;
  openRoute.show(now);
}

function paintStop() {
  const stop = stops.find((one) => one.stop === screen.id);
  if (!openStop.node.isConnected) $('stop-body').replaceChildren(openStop.node);
  const now = busView(stop, openStop.id === stop.stop ? openStop.live : []);
  Object.assign(openStop, { id: stop.stop, live: now.live });
  $('stop').querySelector('h1').textContent = stop.name;
  $('stop-change').hidden = !stop.listed;
  $('stop-another').hidden = stop.listed;
  openStop.show(now, large());
}

const EXAMPLE = { legs: [{ lines: ['RD'], stops: Array(7).fill('') }], trains: [{ id: 'example', minutes: 5 }] };
function paint() {
  if (!friend && !$('closed').hidden) draw($('closed-line'), across(EXAMPLE, $('closed').clientWidth));
  if (!signedIn || !screen) return;
  if (screen.name === 'routes') paintRoutes();
  if (screen.name === 'live') paintLive();
  if (screen.name === 'stop') paintStop();
  if (friend) $('relink').hidden = !friend.shut;
  tell();
  showAge();
}

let scrolled = 0;
/** Shows the screen the address names. `moved` says the person went there, so it starts at its top. */
function go(moved = true) {
  if (!signedIn) return;
  let next = address();
  const missing =
    next.name === 'live' ? !routes.some(({ id }) => id === next.id) : next.name === 'stop' && !stops.some(({ stop }) => stop === next.id);
  if (missing) {
    // Before the first read the route or stop may still turn out to exist.
    if (next.name === 'live' ? routesKnown : bus.known) history.replaceState(null, '', '#routes');
    next = { name: 'routes' };
  }
  if (screen?.name === 'routes') scrolled = window.scrollY;
  // The counts are a fixed list, and hold nothing of a bus stop.
  if (screen?.name !== next.name && next.name !== 'stop') tally('screen_opened', next.name);
  screen = next;
  for (const section of $('app').querySelectorAll('.screen')) section.hidden = section.id !== next.name;
  const section = $(next.name);
  section.querySelector('header').after($('message'));
  if (friend) $('message').after($('relink'));
  say();
  paint();
  if (!moved) return;
  window.scrollTo(0, next.name === 'routes' ? scrolled : 0);
  section.querySelector('h1').focus({ preventScroll: true });
}

/** The open route has its own times, and Settings its lists, which the last read may not hold. An open route's reads leave out the buses. */
const needsRead = () =>
  screen?.name === 'settings' ||
  (screen?.name === 'live' ? !(live?.id === screen.id && live.turned === screen.turned) : Date.now() - bus.asked > delayAfter(0));

function showAge() {
  const now = Date.now();
  const { at, stopped } = shownTimes();
  const words = at === null ? '' : `Updated ${age(Math.floor((now - at) / 1000))} ago`;
  // Once the times are old, the notice above says since when.
  const old = stopped || (onlyBuses() && bus.unread) || now - at > LAST_KNOWN_AFTER;
  $('age').textContent = old || !(routes.length || stops.length) ? '' : words;
  openRoute.age.textContent = openStop.age.textContent = words;
}

async function loadStations() {
  sheet.fill((await api('stations')).stations);
  stationsLoaded = true;
}

/** The address may name a stop that was not known until now, or one that is gone. */
function follow() {
  if ((address().name === 'stop') !== (screen.name === 'stop') || (screen.name === 'stop' && !stops.some(({ stop }) => stop === screen.id))) go(false);
}
/** Takes the bus part of an answer, which also comes with a failed read of the trains. */
function takeBuses({ stops: all, ageSeconds, unread }) {
  stops = all;
  bus = { ...bus, readAt: ageSeconds === null ? null : Date.now() - ageSeconds * 1000, unread, known: true };
  follow();
}

/** Whether a read failed since the last good one. Apart from `failures`, which stays at 0 while only the trains fail. */
let failing = false;
function countFailure(reason) {
  if (!failing) tally('times_failed', reason);
  failing = true;
}

/** With the friend's link ended, what they saved stays without its times, and nothing more is read until a new link comes. */
function endTimes() {
  trouble = friend.shut;
  told = null;
  readAt = null;
  board = new Map();
  live = null;
  bus = { ...bus, readAt: null, unread: null };
  stops = stops.map(({ stop, buses, name, after, corner, direction }) => unanswered({ stop, buses, name, after, corner, direction }));
}

async function refresh() {
  clearTimeout(timer);
  if (!signedIn || document.visibilityState !== 'visible') return;
  const mine = ++reads;
  const stands = () => signedIn && mine === reads;
  let buses = false;
  try {
    const saved = await api('routes');
    if (!stands()) return;
    routes = saved.routes;
    // The owner's come with the times; a friend's are on the phone, also when no times can be had.
    if (friend) keepStops(saved.stops);
    const first = !routesKnown;
    routesKnown = true;
    if (first || (screen.name === 'live' && !routes.some(({ id }) => id === screen.id))) go(false);
    // Before anything of Metro's, which may not answer while a lost phone has to be signed out.
    if (screen.name === 'settings' && !friend) {
      const [lists, link] = await Promise.all([api('auth/devices'), api('share')]);
      if (!stands()) return;
      share.show(link);
      access.show(lists);
    }
    // Only adding needs the stations, so without them the times still show.
    let stations = null;
    if (!stationsLoaded) await loadStations().catch((error) => (stations = error));
    if (stations?.message === 'offline') throw stations;
    const { name, id, turned } = screen;
    buses = name !== 'live';
    if (buses) bus.asked = Date.now();
    const answer = await api(name === 'live' ? `board?live=${id}${turned ? '&turned' : ''}` : 'board');
    // A page signed out while this was in flight must not repaint or reschedule.
    if (!stands()) return;
    base = Date.now();
    readAt = base - answer.ageSeconds * 1000;
    board = new Map(answer.routes.map((route) => [route.id, route]));
    live = answer.live;
    trouble = null;
    told = null;
    send();
    failures = 0;
    failing = false;
    if (answer.buses) takeBuses(answer.buses);
    if (stations && !routes.length && !stops.length) throw stations;
  } catch (error) {
    if (!stands()) return;
    if (friend?.shut) {
      endTimes();
      return paint();
    }
    countFailure(error.message);
    trouble = error.message;
    const brought = error.data?.buses;
    if (brought) takeBuses(brought);
    else if (buses && trouble !== 'offline') bus.unread = 'unanswered';
    // Bus times that were read show as live, so they must not grow old while only the trains fail.
    failures = brought?.stops.length && !brought.unread ? 0 : failures + 1;
  }
  paint();
  if (document.visibilityState === 'visible') {
    clearTimeout(timer);
    timer = setTimeout(refresh, delayAfter(failures));
  }
}

async function attempt(work) {
  say();
  try {
    await work();
  } catch (error) {
    say(error.name === 'NotAllowedError' ? 'cancelled' : error.message);
  }
}

async function start() {
  clearTimeout(timer);
  if (friend) {
    signedIn = true;
    countApp();
    reveal('app');
    go(false);
    return refresh();
  }
  // A hidden page asks nothing; being shown starts this again.
  if (document.visibilityState !== 'visible') return;
  try {
    const status = await api('auth/status');
    say();
    if (!status.signedIn) return showSignIn(status.hasPasskey);
    const signedInHere = !landing.hidden;
    signedIn = true;
    wantsCode = false;
    countApp();
    reveal('app');
    go(signedInHere);
    await refresh();
  } catch (error) {
    // Opened with no signal: the name and why there is nothing more, but no way to sign in, which may not be needed.
    if (landing.hidden && $('app').hidden) {
      leave('closed');
      $('closed').querySelector('header').after($('message'));
      paint();
    }
    say(error.message);
    if (landing.hidden) countFailure(error.message);
    timer = setTimeout(start, delayAfter(++failures));
  }
}

const sheet = addSheet({
  api,
  explain,
  save: async (route) => {
    routes = (await api('routes', 'POST', route)).routes;
    paint();
    tally('setup_finished');
    refresh();
  },
  // The page shows and reads out the route just saved; its times follow.
  saved: ({ from, to }) => blocks.get(routes.find((route) => route.from === from && route.to === to)?.id)?.node.querySelector('a').focus(),
});

/** Takes the saved stops as the server now has them. What was read of a stop holds while its buses are the same. */
function keepStops(records, side) {
  stops = records.map((record) => {
    const before = stops.find(({ stop }) => stop === record.stop);
    if (before && before.buses.join() === record.buses.join()) return { ...before, ...record };
    const { corner = null, direction = null } = side?.stop === record.stop ? side : (before ?? {});
    return unanswered({ corner, direction, ...record });
  });
  bus.known = true;
}
const stopFinder = stopSheet({
  api,
  explain,
  known: (id) => stops.find(({ stop }) => stop === id),
  save: async (stop, side) => {
    keepStops((await api('bus/saved', 'POST', stop)).stops, side);
    follow();
    paint();
    refresh();
  },
  saved(stop, changed) {
    if (changed) return;
    if (screen.name !== 'routes') {
      history.replaceState(null, '', '#routes');
      go();
    }
    blocks.get(stop)?.node.querySelector('a').focus();
  },
});
const kinds = kindSheet({ route: () => sheet.open(), stop: () => stopFinder.open() });

/** Asks the server to change what Settings lists, and shows what it is now. */
async function change(show, path, method, body) {
  await attempt(async () => {
    await show(await api(path, method, body));
    // An answer asked for earlier may still list what is gone; this read replaces it.
    refresh();
  });
  if (told) $('message').scrollIntoView({ block: 'nearest' });
}
const access =
  !friend &&
  accessLists({
    signOut: (id) => change(access.show, `auth/devices/${id}`, 'DELETE'),
    remove: async (id) => {
      await change(access.show, `auth/passkeys/${id}`, 'DELETE');
      // Lets the phone's own list of passkeys drop it. Only a hint: some browsers lack it, and some never answer.
      if (!told) sendSignal({ signalName: 'unknownCredential', rpID: location.hostname, credentialID: id }).catch(() => {});
    },
  });
const share =
  !friend &&
  linkForFriends({
    make: () => change(share.show, 'share', 'POST', {}),
    end: () => change(share.show, 'share', 'DELETE'),
  });

$('add-open').onclick = $('add-first').onclick = () => {
  tally('screen_opened', 'add');
  kinds.open();
};
$('stop-change').onclick = () => stopFinder.change(screen.id);
$('stop-another').onclick = () => stopFinder.open();
$('stop-remove').onclick = async () => {
  await attempt(async () => {
    keepStops((await api(`bus/saved/${screen.id}`, 'DELETE')).stops);
    history.replaceState(null, '', '#routes');
    go();
    await refresh();
  });
  if (told) $('message').scrollIntoView({ block: 'nearest' });
};

$('turn').onclick = () => {
  history.replaceState(null, '', `#route-${screen.id}${screen.turned ? '' : '-back'}`);
  go(false);
  refresh();
};

$('delete').onclick = () =>
  attempt(async () => {
    routes = (await api(`routes/${screen.id}`, 'DELETE')).routes;
    history.replaceState(null, '', '#routes');
    go();
    await refresh();
  });

if (friend) {
  // The welcome's words stay readable once something is saved.
  $('settings-about').append(...[...$('about').querySelectorAll('p')].map((words) => words.cloneNode(true)));
  $('stay').onclick = () => {
    friend.stay();
    paint();
    $('add-first').focus();
  };
  $('relink').onsubmit = (event) => {
    event.preventDefault();
    attempt(async () => {
      friend.paste($('new-link').value);
      $('new-link').value = '';
      trouble = null;
      go(false);
      await refresh();
    });
  };
} else {
  /** Tries to sign in, and answers beside the button that was pressed. */
  function attemptAt(button, work) {
    answers = button.closest('.lp-hero, .lp-stop').querySelector('.lp-note');
    return attempt(work);
  }

  for (const button of landing.querySelectorAll('.login'))
    button.onclick = () =>
      attemptAt(button, async () => {
        tally('sign_in_pressed', button.closest('.lp-hero') ? 'top' : 'bottom');
        try {
          const optionsJSON = await api('auth/login/options', 'POST', {});
          const response = await startAuthentication({ optionsJSON });
          await api('auth/login/verify', 'POST', { response });
        } catch (error) {
          tally('sign_in_ended', error.name === 'NotAllowedError' ? 'cancelled' : error.message === 'unanswered' ? 'no_answer' : 'refused');
          throw error;
        }
        tally('sign_in_ended', 'worked');
        await start();
      });

  function askForCode() {
    $('code').focus({ preventScroll: true });
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    $('setup').scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
  }
  $('to-code').onclick = askForCode;
  $('use-code').onclick = () => {
    wantsCode = true;
    say();
    showSignIn(true);
    askForCode();
  };

  $('setup').onsubmit = (event) => {
    event.preventDefault();
    attemptAt(event.target, async () => {
      const code = $('code').value.trim();
      if (!code) {
        $('code').focus();
        throw new Error('no_code');
      }
      const optionsJSON = await api('auth/register/options', 'POST', { code });
      const response = await startRegistration({ optionsJSON });
      await api('auth/register/verify', 'POST', { code, response });
      $('code').value = '';
      await start();
    });
  };

  $('logout').onclick = () =>
    attempt(async () => {
      await api('auth/logout', 'POST', {});
      history.replaceState(null, '', '#routes');
      showSignIn(true);
      // Whether any passkey is left to sign in with.
      await start();
    });
}

window.addEventListener('hashchange', () => {
  const link = friend?.link;
  go();
  // The address may have brought a friend another link.
  if (needsRead() || friend?.link !== link) refresh();
});
document.addEventListener('visibilitychange', () => {
  clearTimeout(timer);
  if (document.visibilityState === 'visible') signedIn ? refresh() : start();
});
window.addEventListener('online', () => (signedIn ? refresh() : start()));
window.addEventListener('offline', () => {
  if (!signedIn) return say('offline');
  trouble = 'offline';
  paint();
});
// The size of the text decides between the two layouts, and can change while the page is open.
new ResizeObserver(() => {
  document.documentElement.classList.toggle('large', large());
  paint();
}).observe($('ruler'));
window.addEventListener('resize', paint);
const dark = matchMedia('(prefers-color-scheme: dark)');
const theme = () => document.documentElement.classList.toggle('dark', dark.matches);
dark.addEventListener('change', theme);
theme();
setInterval(showAge, 1000);
// Between reads the trains move on and the minutes fall.
setInterval(paint, 10_000);
navigator.serviceWorker?.register('/sw.js');
start();

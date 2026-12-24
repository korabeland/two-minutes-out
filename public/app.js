import { addSheet } from './add.js';
import { count, countOnce, hasCounted, send } from './count.js';
import { accessLists } from './devices.js';
import './landing.js';
import { across, draw } from './line.js';
import { age, delayAfter } from './refresh.js';
import { fillArt, routeBlock, routeScreen } from './screens.js';
import { clock, coming, LAST_KNOWN_AFTER, lead, untimed } from './trains.js';
import { count as plural, notices } from './words.js';

const { sendSignal, startAuthentication, startRegistration } = window.SimpleWebAuthnBrowser;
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
  cancelled: 'Sign-in was cancelled.',
  signed_out: 'This device was signed out.',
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
let stationsLoaded = false;
let signedIn = false;
// Outlasts each sign-in check: leaving the app to copy the code must not take the form away.
let wantsCode = false;

const landing = $('landing');
/** Where the landing page answers: beside the button last pressed. */
let answers = landing.querySelector('.lp-note');

/** The outcome of something the person did, until the next read or try. */
let told = null;
function say(error) {
  told = error ?? null;
  tell();
}

/** The one notice at the top: what the person's last step led to, else why the times are old. */
function tell() {
  const now = Date.now();
  const gone = readAt !== null && now - readAt > LAST_KNOWN_AFTER;
  const last = readAt !== null && ` Last updated ${clock(readAt, true)}.`;
  let [cause, since] = ['', ''];
  if (told) cause = explain(told);
  else if (trouble && (!last || !(trouble in CAUSES))) cause = explain(trouble);
  else if (trouble && gone) {
    cause = CAUSES[trouble];
    since = ` for ${plural(Math.floor((now - readAt) / 60_000), 'minute')}. Showing the last known times.`;
  } else if (trouble) [cause, since] = [`${CAUSES[trouble]}.`, last];
  else if (gone) since = `Showing the last known times.${last}`;
  // Only the cause is announced, so a screen reader is not told each minute how long it has been.
  if ($('cause').textContent !== cause) $('cause').textContent = cause;
  $('since').textContent = since;
  $('message').classList.toggle('aloud', !cause && !since);
  $('message').classList.toggle('signal', !told && trouble === 'offline');
  // The part last used may be hidden by now.
  const [top, ...rest] = landing.querySelectorAll('.lp-note');
  const place = answers.closest('[hidden]') ? top : answers;
  for (const note of [top, ...rest]) {
    const words = note === place && told && !landing.hidden ? cause : '';
    if (note.textContent !== words) note.textContent = words;
  }
}

async function api(path, method = 'GET', body) {
  // The page repeats its reads by itself, but never what the person asked for, which may be done although no answer came.
  const read = method === 'GET';
  let response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      body: body && JSON.stringify(body),
      headers: body && { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error(read ? 'offline' : 'unanswered');
  }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) showSignIn(true);
  if (!response.ok) throw new Error(data.error ?? (read ? 'unavailable' : 'unanswered'));
  return data;
}

/** Shows one of three: the landing page, the app, or why neither could be opened. */
function reveal(shown) {
  for (const id of ['landing', 'closed', 'app']) $(id).hidden = id !== shown;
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
  trouble = null;
  routesKnown = false;
  blocks.clear();
  $('route-list').replaceChildren();
  $('live-body').replaceChildren();
  screen = null;
  if ($('add').open) sheet.close();
  access.clear();
  reveal(shown);
}

function showSignIn(hasPasskey) {
  const already = !landing.hidden;
  leave('landing');
  // A sign-out is not another visitor.
  if (!hasCounted('app_opened')) {
    const site = document.referrer ? new URL(document.referrer).hostname : '';
    countOnce('landing_opened', [site === location.hostname ? '' : site, matchMedia('(pointer: coarse)').matches ? 'phone' : 'computer']);
  }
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
let screen = null;
/** Until the saved routes are read, an empty list does not say there are none. */
let routesKnown = false;

/** The address names the screen, so the phone's own back gesture works. */
function address() {
  const [, id, back] = /^#route-(\d+)(-back)?$/.exec(location.hash) ?? [];
  if (id) return { name: 'live', id: Number(id), turned: Boolean(back) };
  return { name: location.hash === '#settings' ? 'settings' : 'routes' };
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

function paintRoutes() {
  const shape = large();
  const width = $('route-list').clientWidth;
  for (const [id, block] of blocks) if (block.large !== shape || !routes.some((route) => route.id === id)) blocks.delete(id);
  const nodes = routes.map((saved) => {
    let block = blocks.get(saved.id);
    if (!block) blocks.set(saved.id, (block = { ...routeBlock(shape), large: shape }));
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
  $('empty').hidden = routes.length > 0 || !routesKnown;
  $('add-open').hidden = !routes.length || !stationsLoaded;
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

const EXAMPLE = { legs: [{ lines: ['RD'], stops: Array(7).fill('') }], trains: [{ id: 'example', minutes: 5 }] };
function paint() {
  if (!$('closed').hidden) draw($('closed-line'), across(EXAMPLE, $('closed').clientWidth));
  if (!signedIn || !screen) return;
  if (screen.name === 'routes') paintRoutes();
  if (screen.name === 'live') paintLive();
  tell();
  showAge();
}

let scrolled = 0;
/** Shows the screen the address names. `moved` says the person went there, so it starts at its top. */
function go(moved = true) {
  if (!signedIn) return;
  let next = address();
  if (next.name === 'live' && !routes.some(({ id }) => id === next.id)) {
    // Before the first read the route may still turn out to exist.
    if (routesKnown) history.replaceState(null, '', '#routes');
    next = { name: 'routes' };
  }
  if (screen?.name === 'routes') scrolled = window.scrollY;
  if (screen?.name !== next.name) count('screen_opened', next.name);
  screen = next;
  for (const section of $('app').querySelectorAll('.screen')) section.hidden = section.id !== next.name;
  const section = $(next.name);
  section.querySelector('header').after($('message'));
  say();
  paint();
  if (!moved) return;
  window.scrollTo(0, next.name === 'routes' ? scrolled : 0);
  section.querySelector('h1').focus({ preventScroll: true });
}

/** The open route has its own times, and Settings its lists, which the last read may not hold. */
const needsRead = () =>
  screen?.name === 'settings' || (screen?.name === 'live' && !(live?.id === screen.id && live.turned === screen.turned));

function showAge() {
  const now = Date.now();
  const words = readAt === null ? '' : `Updated ${age(Math.floor((now - readAt) / 1000))} ago`;
  // Once the times are old, the notice above says since when.
  $('age').textContent = trouble || !routes.length || now - readAt > LAST_KNOWN_AFTER ? '' : words;
  openRoute.age.textContent = words;
}

async function loadStations() {
  sheet.fill((await api('stations')).stations);
  stationsLoaded = true;
}

async function refresh() {
  clearTimeout(timer);
  if (!signedIn || document.visibilityState !== 'visible') return;
  const mine = ++reads;
  const stands = () => signedIn && mine === reads;
  try {
    const saved = await api('routes');
    if (!stands()) return;
    routes = saved.routes;
    const first = !routesKnown;
    routesKnown = true;
    if (first || (screen.name === 'live' && !routes.some(({ id }) => id === screen.id))) go(false);
    // Before anything of Metro's, which may not answer while a lost phone has to be signed out.
    if (screen.name === 'settings') {
      const lists = await api('auth/devices');
      if (!stands()) return;
      access.show(lists);
    }
    if (!stationsLoaded) await loadStations();
    const { name, id, turned } = screen;
    const answer = await api(name === 'live' ? `board?live=${id}${turned ? '&turned' : ''}` : 'board');
    // A page signed out while this was in flight must not repaint or reschedule.
    if (!stands()) return;
    base = Date.now();
    readAt = base - answer.ageSeconds * 1000;
    board = new Map(answer.routes.map((route) => [route.id, route]));
    live = answer.live;
    trouble = null;
    told = null;
    if (failures) send();
    failures = 0;
  } catch (error) {
    if (!stands()) return;
    if (!failures++) count('times_failed', error.message);
    trouble = error.message;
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
  // A hidden page asks nothing; being shown starts this again.
  if (document.visibilityState !== 'visible') return;
  try {
    const status = await api('auth/status');
    say();
    if (!status.signedIn) return showSignIn(status.hasPasskey);
    const signedInHere = !landing.hidden;
    signedIn = true;
    wantsCode = false;
    countOnce('app_opened', navigator.standalone || matchMedia('(display-mode: standalone)').matches ? 'home_screen' : 'browser');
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
    if (!failures && landing.hidden) count('times_failed', error.message);
    timer = setTimeout(start, delayAfter(++failures));
  }
}

const sheet = addSheet({
  api,
  explain,
  save: async (route) => {
    routes = (await api('routes', 'POST', route)).routes;
    paint();
    count('setup_finished');
    refresh();
  },
  // The page shows and reads out the route just saved; its times follow.
  saved: ({ from, to }) => blocks.get(routes.find((route) => route.from === from && route.to === to)?.id)?.node.querySelector('a').focus(),
});
/** Asks the server to end a sign-in or a passkey, and shows what is left. */
async function end(what) {
  await attempt(async () => {
    access.show(await api(`auth/${what}`, 'DELETE'));
    // An answer asked for earlier may still list what is gone; this read replaces it.
    refresh();
  });
  if (told) $('message').scrollIntoView({ block: 'nearest' });
}
const access = accessLists({
  signOut: (id) => end(`devices/${id}`),
  remove: async (id) => {
    await end(`passkeys/${id}`);
    // Lets the phone's own list of passkeys drop it. Only a hint: some browsers lack it, and some never answer.
    if (!told) sendSignal({ signalName: 'unknownCredential', rpID: location.hostname, credentialID: id }).catch(() => {});
  },
});

$('add-open').onclick = $('add-first').onclick = () => {
  count('screen_opened', 'add');
  sheet.open();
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

/** Tries to sign in, and answers beside the button that was pressed. */
function attemptAt(button, work) {
  answers = button.closest('.lp-hero, .lp-stop').querySelector('.lp-note');
  return attempt(work);
}

for (const button of landing.querySelectorAll('.login'))
  button.onclick = () =>
    attemptAt(button, async () => {
      count('sign_in_pressed', button.closest('.lp-hero') ? 'top' : 'bottom');
      try {
        const optionsJSON = await api('auth/login/options', 'POST', {});
        const response = await startAuthentication({ optionsJSON });
        await api('auth/login/verify', 'POST', { response });
      } catch (error) {
        const result = error.name === 'NotAllowedError' ? 'cancelled' : error.message === 'unanswered' ? 'no_answer' : 'refused';
        count('sign_in_ended', result);
        throw error;
      }
      count('sign_in_ended', 'worked');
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

const reading = new IntersectionObserver(
  (entries) => {
    for (const { isIntersecting, target } of entries)
      if (isIntersecting) {
        reading.unobserve(target);
        count('section_reached', target.getAttribute('aria-labelledby').slice(3));
      }
  },
  { rootMargin: '0px 0px -15% 0px' },
);
// From the first drawing on: before it, the first section stands higher than it will.
const watch = () => {
  if (hasCounted('landing_opened')) for (const section of landing.querySelectorAll('section[aria-labelledby]')) reading.observe(section);
};
landing.querySelector('.lp-page').addEventListener('drawn', watch, { once: true });

window.addEventListener('hashchange', () => {
  go();
  if (needsRead()) refresh();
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

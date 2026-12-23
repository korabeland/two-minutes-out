import { age, delayAfter } from './refresh.js';
import * as rides from './rides.js';

const { startAuthentication, startRegistration } = window.SimpleWebAuthnBrowser;
const $ = (id) => document.getElementById(id);
const LINES = { RD: 'Red', OR: 'Orange', SV: 'Silver', BL: 'Blue', YL: 'Yellow', GR: 'Green' };
const MESSAGES = {
  offline: 'No signal. Connect to the internet and this page will try again.',
  missing_key: 'The Metro data key is not set up yet, so there are no train times.',
  rejected_key: 'Metro refused the data key, so there are no train times.',
  unavailable: 'Metro’s data is not answering. The page will try again.',
  wrong_code: 'That setup code is wrong or already used.',
  passkey_refused: 'The passkey was not accepted. Try again.',
  same_station: 'Pick two different stations.',
  too_many_routes: 'Delete a route before saving another.',
  cancelled: 'Sign-in was cancelled.',
  no_train: 'Metro’s live data does not show that train. Try another one.',
  ride_running: 'A ride is already being followed. Stop it first.',
};

let failures = 0;
let timer;
let readAt = null;
let routes = [];
let stationsLoaded = false;
let signedIn = false;
// Outlasts each sign-in check: leaving the app to copy the code must not take the form away.
let wantsCode = false;

function say(error) {
  $('message').textContent = error ? (MESSAGES[error] ?? 'Something went wrong. Try again.') : '';
  $('message').hidden = !error;
}

async function api(path, method = 'GET', body) {
  let response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      body: body && JSON.stringify(body),
      headers: body && { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error('offline');
  }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) showSignIn(true);
  if (!response.ok) throw new Error(data.error ?? 'unavailable');
  return data;
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function showSignIn(hasPasskey) {
  signedIn = false;
  clearTimeout(timer);
  readAt = null;
  $('routes').replaceChildren();
  rides.clear();
  $('app').hidden = true;
  $('signin').hidden = false;
  $('login').hidden = !hasPasskey;
  $('use-code').hidden = !hasPasskey || wantsCode;
  $('setup').hidden = hasPasskey && !wantsCode;
}

const minutes = (min) => (min === 'BRD' ? 'Boarding' : min === 'ARR' ? 'Arriving' : min === null ? 'No time' : `${min} min`);
const money = (value) => `$${value.toFixed(2)}`;

function removeButton(id) {
  const button = element('button', 'Delete route');
  button.type = 'button';
  button.onclick = () =>
    attempt(async () => {
      routes = (await api(`routes/${id}`, 'DELETE')).routes;
      await refresh();
    });
  return button;
}

function routeCard(route) {
  const card = element('article');
  card.dataset.id = route.id;
  card.append(element('h3', `${route.from} to ${route.to}`));
  if (route.changes.length) card.append(element('div', `Change at ${route.changes.join(', then ')}`, 'quiet'));
  if (route.travel)
    card.append(
      element(
        'div',
        `About ${route.travel.minutes} min. ${money(route.travel.offPeakFare)} off-peak, ${money(route.travel.peakFare)} peak.`,
        'quiet',
      ),
    );
  const list = element('ul');
  for (const train of route.trains) {
    const row = element('li');
    const where = `${LINES[train.line] ?? 'Line not given'} to ${train.destination ?? 'destination not given'}`;
    const cars = train.cars ? `, ${train.cars} cars` : '';
    const short = train.endsBefore ? `, ends before ${train.endsBefore}` : '';
    row.append(element('span', `${where}${cars}${short}${train.sure ? '' : ' (check the sign)'}`), element('strong', minutes(train.min)));
    row.append(rides.rideButton(route.id, train));
    list.append(row);
  }
  if (!route.trains.length) list.append(element('li', 'No trains listed right now.'));
  card.append(list);
  if (!route.delays) card.append(element('div', 'Delays and alerts could not be read.', 'notice'));
  if (!route.outages) card.append(element('div', 'Elevator outages could not be read.', 'notice'));
  for (const delay of route.delays ?? [])
    card.append(element('div', `Delay or alert (${delay.lines.map((l) => LINES[l] ?? l).join(', ')}): ${delay.description}`, 'notice'));
  for (const outage of route.outages ?? [])
    card.append(element('div', `Elevator out at ${outage.station}: ${outage.location}`, 'notice'));
  card.append(removeButton(route.id));
  return card;
}

// Saved routes stay listed, and can be deleted, when Metro's data cannot be read.
function savedCard(route) {
  const card = element('article');
  card.dataset.id = route.id;
  card.append(element('h3', `Saved route ${route.fromName} to ${route.toName}`), removeButton(route.id));
  return card;
}

// Without a new read, cards keep their old times but still match what is saved.
function showSaved() {
  const shown = new Map([...$('routes').querySelectorAll('article')].map((card) => [Number(card.dataset.id), card]));
  $('routes').replaceChildren(...routes.map((route) => shown.get(route.id) ?? savedCard(route)));
}

function showAge() {
  $('age').textContent = readAt === null ? '' : `Updated ${age(Math.floor((Date.now() - readAt) / 1000))} ago`;
}

async function loadStations() {
  const { stations } = await api('stations');
  for (const select of [$('from'), $('to')]) {
    const choose = new Option('Choose a station', '');
    select.replaceChildren(choose, ...stations.map((s) => new Option(s.name, s.code)));
  }
  stationsLoaded = true;
  $('add').hidden = false;
}

async function refresh() {
  clearTimeout(timer);
  if (!signedIn || document.visibilityState !== 'visible') return;
  try {
    routes = (await api('routes')).routes;
    // Read first, so the ride still shows when Metro's data cannot be read.
    await rides.refresh();
    if (!stationsLoaded) await loadStations();
    const board = await api('board');
    // A page signed out while this was in flight must not repaint or reschedule.
    if (!signedIn) return;
    readAt = Date.now() - board.ageSeconds * 1000;
    $('routes').replaceChildren(
      ...(board.routes.length ? board.routes.map(routeCard) : [element('p', 'No saved routes yet.')]),
    );
    failures = 0;
    say();
  } catch (error) {
    if (!signedIn) return;
    failures++;
    say(error.message);
    showSaved();
  }
  showAge();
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
    signedIn = true;
    wantsCode = false;
    $('signin').hidden = true;
    $('app').hidden = false;
    await refresh();
  } catch (error) {
    say(error.message);
    timer = setTimeout(start, delayAfter(++failures));
  }
}

$('login').onclick = () =>
  attempt(async () => {
    const optionsJSON = await api('auth/login/options', 'POST', {});
    const response = await startAuthentication({ optionsJSON });
    await api('auth/login/verify', 'POST', { response });
    await start();
  });

$('use-code').onclick = () => {
  wantsCode = true;
  showSignIn(true);
};

$('setup').onsubmit = (event) => {
  event.preventDefault();
  attempt(async () => {
    const code = $('code').value;
    const optionsJSON = await api('auth/register/options', 'POST', { code });
    const response = await startRegistration({ optionsJSON });
    await api('auth/register/verify', 'POST', { code, response });
    $('code').value = '';
    await start();
  });
};

$('add').onsubmit = (event) => {
  event.preventDefault();
  attempt(async () => {
    routes = (await api('routes', 'POST', { from: $('from').value, to: $('to').value })).routes;
    $('add').reset();
    await refresh();
  });
};

$('logout').onclick = () =>
  attempt(async () => {
    await api('auth/logout', 'POST', {});
    showSignIn(true);
  });

document.addEventListener('visibilitychange', () => {
  clearTimeout(timer);
  if (document.visibilityState === 'visible') signedIn ? refresh() : start();
});
rides.setUp({ api, attempt, element });
window.addEventListener('online', () => (signedIn ? refresh() : start()));
window.addEventListener('offline', () => say('offline'));
setInterval(showAge, 1000);
navigator.serviceWorker?.register('/sw.js');
start();

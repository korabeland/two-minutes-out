// The ride being followed and the saved ride audits.
import { age } from './refresh.js';

const LINES = { RD: 'Red', OR: 'Orange', SV: 'Silver', BL: 'Blue', YL: 'Yellow', GR: 'Green' };
const REASONS = {
  lost: 'The train dropped out of Metro’s data before it arrived.',
  stopped: 'You stopped the ride before it arrived.',
  time_limit: 'Following stops after 3 hours.',
};
const FIELDS = [
  ['promisedDeparture', 'Promised departure'],
  ['actualDeparture', 'Actual departure'],
  ['promisedArrival', 'Promised arrival'],
  ['actualArrival', 'Actual arrival'],
  ['train', 'Train'],
  ['cars', 'Cars'],
];

const $ = (id) => document.getElementById(id);
let api;
let attempt;
let element;
let shownAudits;
let running = null;

const time = (seconds) =>
  seconds === null ? 'not known' : new Date(seconds * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** The value a date-and-time field takes, in this device's time zone. */
function field(seconds) {
  if (seconds === null) return '';
  const local = new Date(seconds * 1000 - new Date(seconds * 1000).getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 19);
}

function button(label, work) {
  const node = element('button', label);
  node.type = 'button';
  node.onclick = () => attempt(work);
  return node;
}

export function setUp(tools) {
  ({ api, attempt, element } = tools);
  setInterval(showAge, 1000);
}

export function clear() {
  shownAudits = undefined;
  running = null;
  $('riding').replaceChildren();
  $('audits').replaceChildren();
}

/** The button on a listed train that starts following it. */
export function rideButton(route, train) {
  const { line, destination, min, cars } = train;
  const node = button('Ride', async () => {
    node.disabled = true;
    try {
      show((await api('rides', 'POST', { route, line, destination, min, cars })).rides);
      $('riding').scrollIntoView();
    } finally {
      node.disabled = false;
    }
  });
  return node;
}

export async function refresh() {
  show((await api('rides')).rides);
}

function showAge() {
  const node = $('ride-age');
  if (node && running)
    node.textContent = `Last reading ${age(Math.max(0, Math.floor((Date.now() - running.readAt) / 1000)))} ago`;
}

function show(rides) {
  running = rides.find((r) => r.status === 'running') ?? null;
  $('riding').replaceChildren(...(running ? [rideCard(running)] : []));
  showAge();
  const done = rides.filter((r) => r.status !== 'running');
  // Redrawn only on a change, so a correction being typed is not lost.
  const now = JSON.stringify(done);
  if (now === shownAudits) return;
  shownAudits = now;
  if (!done.length) return $('audits').replaceChildren();
  const download = element('a', 'Export as spreadsheet (CSV)');
  download.href = '/api/rides.csv';
  download.download = 'ride-audits.csv';
  $('audits').replaceChildren(element('h2', 'Ride audits'), ...done.map(auditCard), download);
}

function rideCard(ride) {
  const card = element('article');
  card.append(element('h2', 'Riding'), element('h3', `${ride.from} to ${ride.to}`));
  card.append(element('div', `${LINES[ride.line] ?? 'Train'} train ${ride.train}${ride.cars ? `, ${ride.cars} cars` : ''}`));
  card.append(element('div', `Promised: leave ${time(ride.promisedDeparture)}, arrive ${time(ride.promisedArrival)}`));
  const last = element('div', '', 'quiet');
  last.id = 'ride-age';
  card.append(last);
  if (ride.missing) card.append(element('div', 'This train is missing from Metro’s data right now.', 'notice'));
  card.append(
    element('div', 'The ride is followed even with this page closed.', 'quiet'),
    button('Stop ride', async () => show((await api(`rides/${ride.id}/stop`, 'POST', {})).rides)),
  );
  return card;
}

function auditCard(ride) {
  const card = element('article');
  card.dataset.id = ride.id;
  const date = new Date(ride.startedAt * 1000).toLocaleDateString([], { month: 'short', day: 'numeric' });
  card.append(element('h3', `${date}: ${ride.from} to ${ride.to}`));
  const late = ride.minutesLate;
  card.append(
    element(
      'strong',
      ride.status !== 'arrived' ? 'Incomplete' : late === null ? 'Arrived' : late === 0 ? 'On time' : `${late} min late`,
    ),
  );
  if (ride.status === 'incomplete' && ride.reason) card.append(element('div', REASONS[ride.reason]));
  card.append(
    element('div', `Departure: promised ${time(ride.promisedDeparture)}, actual ${time(ride.actualDeparture)}`),
    element('div', `Arrival: promised ${time(ride.promisedArrival)}, actual ${time(ride.actualArrival)}`),
    element('div', `Train ${ride.train ?? 'not known'}, ${ride.cars ?? 'unknown number of'} cars`, 'quiet'),
    correction(ride),
    button('Delete audit', async () => {
      if (confirm('Delete this ride audit? This cannot be undone.'))
        show((await api(`rides/${ride.id}`, 'DELETE')).rides);
    }),
  );
  return card;
}

function correction(ride) {
  const details = element('details');
  const form = element('form');
  const inputs = FIELDS.map(([name, label]) => {
    const input = element('input');
    const isTime = name !== 'train' && name !== 'cars';
    if (isTime) Object.assign(input, { type: 'datetime-local', step: 1 });
    else input.maxLength = 20;
    const before = isTime ? field(ride[name]) : (ride[name] ?? '');
    input.value = before;
    // Compared with what the field took, which a browser may write differently.
    const taken = input.value;
    const wrapper = element('label', label);
    wrapper.append(input);
    form.append(wrapper);
    return () => {
      if (input.value === taken) return [];
      if (input.value === '') return [[name, null]];
      return [[name, isTime ? Math.floor(new Date(input.value).getTime() / 1000) : input.value]];
    };
  });
  form.append(element('button', 'Save correction'));
  form.onsubmit = (event) => {
    event.preventDefault();
    attempt(async () => {
      const changes = Object.fromEntries(inputs.flatMap((read) => read()));
      const { rides } = await api(`rides/${ride.id}`, 'PATCH', changes);
      // Forces a redraw, only once saved, so a failed save leaves what was typed.
      shownAudits = undefined;
      show(rides);
    });
  };
  details.append(element('summary', 'Correct'), form);
  return details;
}

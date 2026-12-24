// The saved routes and one open route, as the page shows them. Each part is made once and then filled again,
// because a train glides only while its drawing stays in the page.
import { across, blank, draw, LINES, strip, upright } from './line.js';
import { clock, guessed, listed, whereabouts } from './trains.js';
import { changes, count, either, spoken, takes } from './words.js';

export function element(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}
export const drawing = () => document.createElementNS('http://www.w3.org/2000/svg', 'svg');
export function icon(name) {
  const svg = drawing();
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.append(use);
  return svg;
}
const place = (node, sizes) => {
  for (const [name, value] of Object.entries(sizes)) node.style.setProperty(`--${name}`, `${value}px`);
};

function lineName() {
  const bars = element('span', 'bars');
  const words = element('span');
  const node = element('p', 'takes', bars, words);
  return {
    node,
    show(view) {
      const { lines, words: text } = takes(view);
      bars.replaceChildren(
        ...lines.map((line) => {
          const bar = element('i', line === 'YL' ? 'edged' : '');
          bar.style.background = `var(--line-${line})`;
          return bar;
        }),
      );
      words.textContent = text;
      node.hidden = !text;
    },
  };
}

export function bigNumber() {
  const node = element('div', 'lead');
  return {
    node,
    show(lead, none) {
      node.classList.toggle('old', Boolean(lead?.old));
      node.classList.toggle('none', !lead);
      if (!lead) return node.replaceChildren(...none.map((words) => element('p', '', words)));
      node.replaceChildren(
        ...(lead.about ? [element('span', 'about', 'about')] : []),
        element('b', lead.clock ? 'clock' : lead.big === 'Now' ? 'word' : '', lead.big),
        element(
          'span',
          'rest',
          ...(lead.unit ? [element('span', 'unit', lead.unit)] : []),
          ...(lead.then.length ? [element('span', lead.then.at(-1) === 'now' ? 'then bare' : 'then', `then ${lead.then.join(', ')}`)] : []),
        ),
      );
    },
  };
}

export const note = (className, name, words) => element('p', `note ${className}`, ...(name ? [icon(name)] : []), element('span', '', words));

/** Why there is no number, in words that claim no more than what was read. */
function without({ route, waiting }) {
  if (waiting) return ['Reading the times'];
  if (!route.trains) return ['No train times'];
  if (!route.trains.length) return ['No trains running now', 'Metro lists none for this route.'];
  return ['No later times known'];
}

const picture = ({ route, notices, stale }, trains) => ({
  legs: route.legs.length ? route.legs : [{ lines: [], stops: [route.from, route.to] }],
  endsLine: route.endsLine,
  broken: notices.broken,
  quiet: !route.trains?.length,
  hollow: stale,
  trains,
});

/** One saved route as a piece of map. Its link is laid over the whole block and says it in one sentence. */
export function routeBlock(large) {
  const words = element('span', 'aloud');
  const link = element('a', 'whole', words);
  const name = element('p', 'name');
  const line = lineName();
  const lead = bigNumber();
  const svg = drawing();
  const notes = element('div', 'notes');
  const look = element('div', 'look', name, line.node);
  look.setAttribute('aria-hidden', 'true');
  const node = element('li', 'route', link, look);

  const start = element('p', 'from');
  const end = element('p', 'to');
  const below = element('p', 'below');
  const map = element('div', large ? 'stations' : 'map', svg);
  if (large) look.append(lead.node, map, notes);
  else {
    map.append(end, lead.node, below);
    look.append(start, map, notes);
  }

  function fillAcross(view, width) {
    const { route } = view;
    const drawn = across(picture(view, view.trains), width);
    const { from, to, slope, ring } = drawn.at;
    draw(svg, drawn);
    start.textContent = route.from;
    end.textContent = route.to;
    place(look, {
      'to-y': to[1] - ring - 5,
      'lead-y': from[1] + ring + 9,
      'below-y': to[1] + ring + 1,
      'map-height': to[1] + 38,
      // A long name moves left, over its ring still, rather than off the screen.
      'from-x': Math.max(20, Math.min(from[0] - ring - 2, width - 20 - start.offsetWidth)),
    });
    const roomy = end.offsetWidth <= width - 20 - slope + 4;
    end.style.visibility = roomy ? '' : 'hidden';
    below.replaceChildren(
      ...(roomy ? [] : [element('b', '', route.to)]),
      ...(changes(route) ? [element('span', '', changes(route))] : []),
    );
    // A wide number would run into the slope of the line, so it goes under it.
    const bend = slope - (to[1] - from[1]);
    map.classList.toggle('under', lead.node.offsetLeft + lead.node.offsetWidth > bend + 10);
    map.classList.add('low');
    map.classList.toggle('low', below.offsetWidth > width - 50 - lead.node.offsetWidth);
  }

  function fillUpright(view) {
    const { route } = view;
    const stops = [
      element('p', '', route.from),
      ...(route.changes ?? []).map((_, i) => element('p', 'change', changes({ changes: [route.changes[i]], legs: route.legs.slice(i) }))),
      element('p', '', route.to),
    ];
    map.replaceChildren(svg, ...stops);
    const rows = stops.map((stop) => stop.offsetTop + parseFloat(getComputedStyle(stop).lineHeight) / 2);
    draw(svg, upright(picture(view, []), rows, map.offsetHeight));
  }

  return {
    node,
    show(view, width) {
      const { route } = view;
      link.href = `#route-${route.id}`;
      words.textContent = spoken(view);
      name.textContent = route.name ?? route.to;
      line.show(view);
      lead.show(view.lead, without(view).slice(0, 1));
      const { slow, other } = view.notices;
      const outages = [...new Set((route.outages ?? []).map(({ station }) => station))];
      notes.replaceChildren(
        ...(slow ? [note('slow', 'slow', slow.title)] : []),
        ...(other ? [note('quiet', null, other.title)] : []),
        ...outages.map((station) => note('quiet', null, `Elevator out at ${station}`)),
        ...unread(route),
      );
      if (large) fillUpright(view);
      else fillAcross(view, width);
    },
  };
}

const unread = (route) => [
  ...(route.trains && !route.delays ? [note('quiet', null, 'Delays and alerts could not be read.')] : []),
  ...(route.trains && !route.outages ? [note('quiet', null, 'Elevator outages could not be read.')] : []),
];

const money = (value) => `$${value.toFixed(2)}`;

/** The open route, station by station. */
export function routeScreen() {
  const says = element('p', 'aloud');
  const slowNote = element('div');
  const line = lineName();
  const lead = bigNumber();
  const svg = drawing();
  const stations = element('ol');
  const list = element('ul', 'next');
  const age = element('p', 'fine');
  const facts = element('div', 'facts');
  const strips = element('div', 'strip', svg, stations);
  for (const node of [line.node, lead.node]) node.setAttribute('aria-hidden', 'true');
  const node = element('div', '', slowNote, says, line.node, lead.node, strips, element('h2', '', 'Next trains'), list, age, facts);
  let shape;

  const row = (className, name, extra) => element('li', className, element('span', 'stop', name, ...(extra ?? [])), element('small'));

  /** The stations stay the same from one read to the next; only their times change. */
  function fillStations({ route, turned }) {
    const key = JSON.stringify([route.id, turned, route.from, route.legs, route.before, route.after]);
    if (key === shape) return;
    shape = key;
    const outside = (names) =>
      (names ?? []).map((name) => {
        const item = row('outside', name);
        item.setAttribute('aria-hidden', 'true');
        return item;
      });
    const legs = route.legs.length ? route.legs : [{ lines: [], stops: [route.from, route.to] }];
    const own = legs.flatMap((leg, i) =>
      leg.stops.slice(i ? 1 : 0).map((name, n, stops) => {
        const first = i === 0 && n === 0;
        const last = n === stops.length - 1;
        if (first) return row('end', name, [element('span', 'aloud', ', you get on here')]);
        if (last && i === legs.length - 1) return row('end', name, [element('span', 'aloud', ', you get off here')]);
        if (last) return row('change', name, [element('em', '', `Change to the ${either(legs[i + 1].lines)}`)]);
        return row('', name);
      }),
    );
    stations.replaceChildren(...outside(route.before), ...own, ...outside(route.after));
  }

  function fillTimes({ route, trains, stale, notices, base }) {
    const start = route.before?.length ?? 0;
    const items = [...stations.children];
    const [first] = trains;
    const times = new Map();
    const calls = first && route.moving?.find(({ id }) => id === first.trip)?.calls;
    const end = items.length - 1 - (route.after?.length ?? 0);
    if (first) times.set(start, first.at);
    if (first && route.travel) times.set(end, first.at + route.travel.minutes * 60_000);
    // Metro's usual travel time, until the train's own times reach that far: no connecting train is known.
    const guess = new Set([end]);
    for (const [station, seconds] of calls ?? []) {
      if (station < start || station > end) continue;
      times.set(station, base + seconds * 1000);
      guess.delete(station);
    }
    const about = stale || notices.slow;
    items.forEach((item, i) => {
      const at = times.get(i);
      item.lastChild.textContent = at === undefined ? '' : `${about || guess.has(i) ? 'about ' : ''}${clock(at)}`;
    });
  }

  function fillDrawing(view) {
    const { route, trains, base, now } = view;
    const start = route.before?.length ?? 0;
    const elapsed = (now - base) / 1000;
    const known = (route.moving ?? []).map(({ id, calls }) => ({ id, row: whereabouts(calls, elapsed) }));
    const guesses = trains.filter(({ trip }) => !trip).map(({ id, minutes }) => ({ id, row: guessed(minutes, start) }));
    // The ring stands beside the station's name, not between it and the words about the change.
    const rows = [...stations.children].map(({ firstChild: stop }) => {
      const extra = stop.querySelector('em')?.offsetHeight ?? 0;
      return stop.offsetTop + (stop.offsetHeight - extra) / 2;
    });
    draw(
      svg,
      strip(picture(view, [...known, ...guesses].filter(({ row }) => row !== null)), rows, start, stations.offsetHeight),
    );
  }

  return {
    node,
    age,
    show(view) {
      const { route, notices, next } = view;
      const { slow, other } = notices;
      says.textContent = spoken(view);
      slowNote.replaceChildren(...(slow ? [note('slow', 'slow', `${slow.title}. ${slow.details.join(' ')}`)] : []));
      line.show(view);
      lead.show(view.lead, without(view));
      fillStations(view);
      fillTimes(view);
      fillDrawing(view);
      list.replaceChildren(
        ...(next.length ? [] : [element('li', '', without(view)[0])]),
        ...next.map((train) => {
          const where = `${LINES[train.line] ?? 'Line not given'} to ${train.destination ?? 'destination not given'}`;
          const cars = train.cars ? `, ${train.cars} cars` : '';
          const short = train.endsBefore ? `, ends before ${train.endsBefore}` : '';
          return element(
            'li',
            '',
            element('span', '', `${where}${cars}${short}${train.sure ? '' : ' (check the sign)'}`),
            element('strong', view.stale ? 'old' : '', listed(train, view)),
          );
        }),
      );
      facts.replaceChildren(
        ...(route.travel
          ? [
              element('h2', '', 'Time and fare'),
              element('p', '', `About ${count(route.travel.minutes, 'minute')}. ${money(route.travel.offPeakFare)} off-peak, ${money(route.travel.peakFare)} peak.`),
            ]
          : []),
        ...(other ? [element('h2', '', other.title), ...other.details.map((words) => element('p', '', words))] : []),
        ...(route.outages?.length
          ? [element('h2', '', 'Elevators out'), ...route.outages.map(({ station, location }) => element('p', '', `${station}: ${location}`))]
          : []),
        ...unread(route),
      );
    },
  };
}

/** The gray line of an empty screen, with its two labels over the rings. */
export function fillArt(art, width) {
  const drawn = blank(width);
  draw(art.querySelector('svg'), drawn);
  place(art, { 'on-x': drawn.at.on[0], 'on-y': drawn.at.on[1], 'off-x': drawn.at.off[0], 'off-y': drawn.at.off[1] });
}

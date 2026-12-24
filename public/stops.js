// What a saved bus stop says at one moment: its big number, its next buses, what is not known, and the sentence
// a screen reader says.
import { clock, LAST_KNOWN_AFTER, SAME } from './trains.js';
import { aloud, count, list } from './words.js';

const MINUTE = 60_000;
/** A bus is still shown this long after it was due, so that it does not leave the page before it leaves the stop. */
const STANDS = 30_000;

/** "southbound", or nothing for a loop or a stop whose direction is not known. */
export const way = (direction) => (/^(north|south)?(east|west)?$/i.test(direction ?? '') && direction ? `${direction.toLowerCase()}bound` : '');

/** The buses still to come. Each keeps the id it had in `before`, so that its drawing can move. */
function soon(buses, now, before = []) {
  const free = [...before];
  return buses
    .map((bus) => ({ ...bus, at: bus.at * 1000 }))
    .filter(({ at }) => at > now - STANDS)
    .map((bus) => {
      const near = free
        .filter((old) => old.bus === bus.bus && Math.abs(old.at - bus.at) <= SAME)
        .sort((a, b) => Math.abs(a.at - bus.at) - Math.abs(b.at - bus.at))[0];
      if (near) free.splice(free.indexOf(near), 1);
      return { ...bus, minutes: Math.max(0, Math.floor((bus.at - now) / MINUTE)), id: near?.id ?? `bus-${++made}` };
    });
}
let made = 0;

/** The evening goes on past midnight, until the first buses of the morning. */
const tonight = (now) => {
  const hour = new Date(now).getHours();
  return hour >= 17 || hour < 4 ? 'tonight' : 'today';
};

const WHY = {
  unavailable: 'Metro’s bus list is not answering.',
  missing_key: 'The Metro data key is not set up yet.',
  rejected_key: 'Metro refused the data key for buses.',
};
/** Why there are no newer bus times. */
export const whyUnread = (reason) => WHY[reason] ?? 'The bus times could not be read.';

const full = (at) => clock(at, true);
const names = (buses, last) => list(buses.map(({ bus }) => bus), last);

/** The first bus large, and the two after it, with their numbers only where the three differ. */
function lead([first, ...rest], { stale, gone, timetable }) {
  if (!first) return null;
  const later = rest.slice(0, 2);
  const mixed = later.some(({ bus }) => bus !== first.bus);
  const then = (say) => later.map((bus) => `${mixed ? `${bus.bus}\u00a0` : ''}${say(bus)}`);
  if (gone || timetable)
    return { big: clock(first.at), unit: timetable ? 'timetable' : 'last known', then: then(({ at }) => clock(at)), old: true, clock: true };
  const now = first.minutes === 0;
  return {
    big: now ? 'Now' : String(first.minutes),
    unit: now ? '' : 'min',
    then: then(({ minutes }) => (minutes === 0 ? 'now' : String(minutes))),
    old: stale,
    about: stale,
  };
}

/** Why there is no number, in words that claim no more than what was read. */
function without(stop, { stale, now }) {
  if (!stop.listed) return ['No longer listed', 'Metro’s list of stops no longer has this stop, so it has no bus times.'];
  if (stop.waiting && !stale) return ['Reading the times'];
  if (stop.quiet.length && stop.quiet.length === stop.buses.length && stop.quiet.every(({ ends }) => ends)) return ['No bus to board here'];
  if (stop.arrivals.length || stop.timetable?.length) return ['No later times known'];
  if (stop.timetable) return [stale ? 'No more buses in the timetable' : `No more buses ${tonight(now)}`];
  return stale ? ['No bus times'] : ['No live bus now', 'The timetable could not be read, so a later bus is not known.'];
}

/** The chosen buses that the numbers leave out, so that none is missing with nothing said. */
function missing(stop, { live, planned, stale, now }) {
  // With no number at all, the words in its place already speak for every bus.
  const rest = live.length || planned.length ? stop.quiet.filter(({ ends }) => !ends) : [];
  const next = ({ bus }) => planned.find((one) => one.bus === bus);
  const timed = live.length ? rest.filter(next) : [];
  const times = timed.map((quiet) => `${timed.length > 1 ? `${quiet.bus} ` : ''}${full(next(quiet).at).replace(' ', '\u00a0')}`).join(', ');
  const passed = ({ bus }) => stop.timetable?.some((one) => one.bus === bus);
  const late = rest.filter((quiet) => !next(quiet) && passed(quiet));
  const none = rest.filter((quiet) => !next(quiet) && !passed(quiet));
  const ends = stop.quiet.filter((quiet) => quiet.ends);
  const nothing = () => {
    if (stop.timetable) return `No more ${names(none, 'or')} ${stale ? 'in the timetable' : tonight(now)}.`;
    return stale ? `No times for ${names(none, 'or')}.` : `No live ${names(none, 'or')} now. The timetable could not be read.`;
  };
  const later = [
    ...(timed.length && !stale ? [`No live ${names(timed, 'or')}. Timetable${timed.length > 1 ? ':' : ''} ${times}.`] : []),
    ...(timed.length && stale ? [timed.length > 1 ? `By the timetable: ${times}.` : `${timed[0].bus} by the timetable: ${times}.`] : []),
  ];
  const never = [
    ...(late.length ? [`No later time known for ${names(late, 'or')}.`] : []),
    ...(none.length ? [nothing()] : []),
    ...(ends.length ? [`${names(ends)} only ${ends.length > 1 ? 'end' : 'ends'} here, so you cannot board ${ends.length > 1 ? 'them' : 'it'}.`] : []),
  ];
  return { later, never };
}

/** Why the live times are old, or that there are none, in front of the numbers. */
function trouble(stop, { live, planned, unread, offline, gone, readAt }) {
  if (!unread || offline || !stop.listed) return null;
  const from = gone ? 'Last known bus times.' : `Bus times from ${clock(readAt)}.`;
  return [live.length ? from : '', whyUnread(unread), !live.length && planned.length ? 'These are timetable times.' : ''].filter(Boolean).join(' ');
}

const to = ({ bus, destination }) => `${bus}${destination ? ` to ${destination}` : ''}`;

function says({ live, planned, stale, gone, none }) {
  const [first, ...rest] = live.length ? live : planned;
  if (!first) return none.map((words) => (/\.$/.test(words) ? words : `${words}.`)).join(' ');
  const about = stale ? 'about ' : '';
  const timed = gone || !live.length;
  const then = rest.slice(0, 2).map((bus) => {
    if (timed) return `${bus.bus} at ${full(bus.at)}`;
    return bus.minutes ? `${bus.bus} in ${about}${count(bus.minutes, 'minute')}` : `${bus.bus} now`;
  });
  const after = then.length ? `, then ${list(then)}` : '';
  if (!live.length) return `By the timetable, ${to(first)} at ${full(first.at)}${after}.${stale ? '' : ' No live bus yet.'}`;
  if (gone) return `${to(first)}, ${full(first.at)}, the last known time${after}.`;
  return `${to(first)}, ${first.minutes ? `${about}${count(first.minutes, 'minute')}` : stale ? 'about now' : 'arriving now'}${after}.`;
}

const WAYS = { Blvd: 'Boulevard', Cir: 'Circle', Ct: 'Court', Dr: 'Drive', Hwy: 'Highway', Ln: 'Lane', Pkwy: 'Parkway', Pl: 'Place', Ter: 'Terrace' };
/** "St" is a street unless a name follows it, as in "St Elizabeths". */
const streets = (words) => aloud(words).replace(/(?<=\w )St\b\.?(?! [A-Z][a-z])/g, 'Street').replace(/\b(Blvd|Cir|Ct|Dr|Hwy|Ln|Pkwy|Pl|Ter)\b\.?/g, (_, short) => WAYS[short]);

/** The time of one bus of the list under the big number, told as the big number tells it. */
export function timed(bus, { stale, gone }) {
  if (gone) return '';
  if (!bus.minutes) return stale ? 'about now' : 'Now';
  return `${stale ? 'about ' : ''}${bus.minutes} min`;
}

/**
 * A saved stop as the screens need it. `readAt` is when Metro made the live times that `stop` holds, null when
 * there were none; `unread` is why the newest read of them failed; `offline` says the phone has no signal.
 */
export function stopView(stop, { readAt, unread, offline, now, shown }) {
  const gone = readAt !== null && now - readAt > LAST_KNOWN_AFTER;
  const stale = offline || Boolean(unread) || gone;
  const live = soon(stop.arrivals, now, shown);
  const planned = soon(stop.timetable ?? [], now);
  const known = { live, planned, unread, offline, stale, gone, readAt, now };
  const none = without(stop, known);
  const note = trouble(stop, known);
  const quiet = missing(stop, known);
  const where = `${stop.corner ?? `Stop ${stop.stop}`}${way(stop.direction) ? `, ${way(stop.direction)}` : ''}.`;
  return {
    stop,
    ...known,
    none,
    note,
    missing: [...quiet.later, ...quiet.never],
    never: quiet.never,
    first: live[0] ?? planned[0] ?? null,
    lead: live.length ? lead(live, { stale, gone }) : lead(planned, { timetable: true }),
    spoken: streets([`${stop.name}.`, note, says({ ...known, none }), ...quiet.later, ...quiet.never, where].filter(Boolean).join(' ')),
  };
}

/** What a newly saved stop is until Metro's first answer about it. */
export const unanswered = (saved) => ({
  corner: null, direction: null, listed: true, arrivals: [], quiet: [], timetable: null, ...saved, waiting: true,
});

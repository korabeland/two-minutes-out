// The words of a route: its line, its delays, and the sentence a screen reader says.
import { LINES } from './line.js';

export const list = (words, last = 'and') =>
  words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} ${last} ${words.at(-1)}`;
export const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const names = (lines) => lines.map((line) => LINES[line]).filter(Boolean);
/** "Orange or Silver Line" */
export const either = (lines) => (names(lines).length ? `${list(names(lines), 'or')} Line` : 'Line not given');
/** "Orange and Silver Lines" */
const both = (lines) => `${list(names(lines))} Line${lines.length > 1 ? 's' : ''}`;

/** Which line to take, as "Red Line to Glenmont", from the lines of the ride and the first train still to come. */
export function takes({ route, next: [next] }) {
  const lines = route.legs[0]?.lines ?? [];
  if (lines.length !== 1 || !next?.sure || !next.destination || !LINES[next.line])
    return { lines, words: lines.length ? either(lines) : '' };
  return { lines: [next.line], words: `${either([next.line])} to ${next.destination}` };
}

/** Where to change, and for which line, so that no change is told by color alone. */
export const changes = (route) =>
  route.changes?.length
    ? `Change at ${route.changes.map((at, i) => `${at} for ${list(names(route.legs[i + 1].lines), 'or')}`).join(', then ')}`
    : '';

const LATE = /(?<!\bno )\bdelay|\brunning (late|behind)/i;
const STOPPED =
  /\b(suspend|single.?track|shar\w+ (one|a|the same) track|no (rail |train )?(service|trains)|not (running|stopping)|by-?pass|clos(ed|ure)|shuttle|disabled|disrupt|stopped|holding)/i;

/** WMATA's notices about a route, those that hold trains up apart from the rest. */
export function notices({ delays, legs, trains }) {
  if (!delays) return { slow: null, other: null, broken: [] };
  const mine = new Set([...legs.flatMap((leg) => leg.lines), ...(trains ?? []).map((train) => train.line)]);
  const lines = (some) => [...new Set(some.flatMap((delay) => delay.lines))].filter((line) => mine.has(line));
  const slow = delays.filter(({ description }) => LATE.test(description) || STOPPED.test(description));
  const other = delays.filter((delay) => !slow.includes(delay));
  const words = (some, title) => some.length && { title, details: some.map((delay) => plain(delay)) };
  const late = slow.some(({ description }) => LATE.test(description));
  return {
    slow: words(slow, `${late ? 'Delays' : 'Service disrupted'} on the ${both(lines(slow))}`) || null,
    other: words(other, `Alert for the ${both(lines(other))}`) || null,
    broken: lines(slow),
  };
}

/** WMATA starts most notices with the lines they are for, which the title already says. */
const plain = ({ description }) => description.replace(/^[A-Za-z/, ]{2,40}\bLines?:\s*/, '');

const minutes = (lead) => {
  if (lead.clock) return `${lead.big}, the last known time`;
  const then = lead.then.filter((min) => min !== 'now');
  const first = lead.big === 'Now' ? `${lead.unit} now` : `${lead.about ? 'about ' : ''}${count(Number(lead.big), 'minute')}`;
  return then.length ? `${first}, then ${list(then)} ${then.at(-1) === '1' ? 'minute' : 'minutes'}` : first;
};

export const aloud = (words) => words.replace(/\bAve?\b\.?/g, 'Avenue').replace(/\bSq\b\.?/g, 'Square').replace(/\bRd\b\.?/g, 'Road');

/** A route in one sentence: line, minutes, stations. */
export function spoken({ route, lead, next, notices: { slow } }) {
  const says = lead ? minutes(lead) : route.trains && !route.trains.length ? 'no trains running now' : 'no train times';
  const line = takes({ route, next }).words;
  const parts = [
    slow && `${slow.title}. `,
    route.name && `${route.name}. `,
    route.trains ? `${line ? `${line}, ${says}` : `${says[0].toUpperCase()}${says.slice(1)}`}. ` : 'Saved route ',
    `${route.from} to ${route.to}`,
    changes(route) && `, ${changes(route).replace('Change', 'change')}`,
    '.',
    !route.trains && ' No train times.',
  ];
  return aloud(parts.filter(Boolean).join(''));
}

/** What a new route takes: "Takes the Red Line to Metro Center, then the Silver Line, 20 stops, about 64 minutes." */
export function journey({ legs, travel }) {
  const stops = legs.reduce((sum, leg) => sum + leg.stops.length - 1, 0);
  const rides = legs.map((leg, i) => `the ${either(leg.lines)}${i < legs.length - 1 ? ` to ${leg.stops.at(-1)}` : ''}`);
  const time = travel ? `, about ${count(travel.minutes, 'minute')}` : '';
  return `Takes ${rides.join(', then ')}, ${count(stops, 'stop')}${time}.`;
}

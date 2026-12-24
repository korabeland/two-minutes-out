// What the times of a route say at one moment: the minutes to show, and where each train is.

/** After this long without a new read, minutes give way to the last known clock times. */
export const LAST_KNOWN_AFTER = 5 * 60_000;

const MINUTE = 60_000;
/** Two reads may put the same train this far apart. */
export const SAME = 90_000;

const due = ({ min }, readAt) => {
  if (min === 'BRD' || min === 'ARR') return readAt;
  return min === null || Number.isNaN(Number(min)) ? null : readAt + Number(min) * MINUTE;
};

/**
 * The trains with a time that have not passed, soonest first. Each keeps the id it had in `before`, the
 * last answer of this function, so that its drawing can move instead of being drawn anew.
 */
export function coming(trains, readAt, now, before = []) {
  const free = [...before];
  return trains
    .flatMap((train) => {
      const at = due(train, readAt);
      return at === null ? [] : [{ ...train, at, minutes: Math.round((at - readAt) / MINUTE) - Math.floor((now - readAt) / MINUTE) }];
    })
    .filter((train) => train.minutes >= 0)
    .map((train) => {
      const near = free
        .filter((old) => old.line === train.line && Math.abs(old.at - train.at) <= SAME)
        .sort((a, b) => Math.abs(a.at - train.at) - Math.abs(b.at - train.at))[0];
      if (near) free.splice(free.indexOf(near), 1);
      return { ...train, id: near?.id ?? `train-${++made}` };
    });
}
let made = 0;

/** The trains Metro gives no time for, which never count down and so never leave. */
export const untimed = (trains) => trains.filter((train) => due(train, 0) === null);

/** 8:47, in the time zone of the device. */
export function clock(at, suffix = false) {
  const words = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(at);
  return suffix ? words.replace(/\s/g, ' ') : words.replace(/\s.*/, '');
}

/** The big number of a route, or null when no coming train has a time. */
export function lead(trains, { stale, gone }) {
  const [first, ...rest] = trains;
  if (!first) return null;
  const later = rest.slice(0, 2);
  if (gone) return { big: clock(first.at), unit: 'last known', then: later.map((t) => clock(t.at)), old: true, clock: true };
  const now = first.minutes === 0;
  return {
    big: now ? 'Now' : String(first.minutes),
    unit: now ? (first.min === 'BRD' ? 'boarding' : 'arriving') : 'min',
    then: later.map((t) => (t.minutes === 0 ? 'now' : String(t.minutes))),
    old: stale,
    about: stale && !now,
  };
}

/** The time of one train of the list under the big number, told as the big number tells it. */
export function listed(train, { stale, gone }) {
  if (train.at === undefined) return 'No time';
  if (gone) return clock(train.at);
  if (train.minutes === 0) return train.min === 'BRD' ? 'Boarding' : 'Arriving';
  return `${stale ? 'about ' : ''}${train.minutes} min`;
}

/** Seconds between two stations when the times do not say. */
const HOP = 120;
/** A train is still drawn at a station this long after it was due there. */
const STANDS = 20;

/**
 * Where a train is among the stations of the drawing, as 2.5 between the third and the fourth, or null
 * outside them. `calls` are the stations it has still to reach, each with its seconds from the answer's time;
 * station -1 is the last one before the drawing.
 */
export function whereabouts(calls, elapsed) {
  const i = calls.findIndex(([, seconds]) => seconds + STANDS >= elapsed);
  if (i < 0) return null;
  const [station, seconds] = calls[i];
  if (station < 0) return null;
  const left = Math.max(0, seconds - elapsed);
  const previous = calls[i - 1];
  // Where the drawing begins there is no station behind the train to hold it back, so it may be further away.
  if (!previous && station === 0) return -left / HOP;
  const share = Math.min(1, left / Math.max(1, previous ? seconds - previous[1] : HOP));
  return station - share * (previous ? station - previous[0] : 1);
}

/** Where to draw a train that is known only by its minutes to the station in row `start`. */
export const guessed = (minutes, start) => start - minutes * 0.5 - 0.12;

// The search for a bus stop: which corners match the words typed, best first. It compares words and nothing else.
//
// A corner is [name, [[stop number, [buses]], ...]], one entry for each side of the street.

/** The spellings of one word count as one. */
const SAME = {
  street: 'st', avenue: 'av', ave: 'av', road: 'rd', boulevard: 'bl', blvd: 'bl', place: 'pl', circle: 'cir', drive: 'dr',
  lane: 'ln', parkway: 'pkwy', highway: 'hwy', court: 'ct', terrace: 'ter', square: 'sq', north: 'n', south: 's', east: 'e', west: 'w',
  northwest: 'nw', northeast: 'ne', southwest: 'sw', southeast: 'se',
};
/** They join two streets, or say what every entry of the list is. */
const IGNORED = new Set(['and', 'at', '&', '+', 'the', 'stop', 'bus']);

const words = (text) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9&+ -]/g, '')
    .split(/[\s-]+/)
    .map((word) => word.replace(/^(\d+)(st|nd|rd|th)$/, '$1'))
    .map((word) => (Object.hasOwn(SAME, word) ? SAME[word] : word))
    .filter((word) => word && !IGNORED.has(word));

/** The corners with their words worked out once, since each letter typed searches them all. */
export const index = (corners) =>
  corners.map(([name, sides]) => ({
    name,
    buses: [...new Set(sides.flatMap(([, buses]) => buses))],
    stops: sides.map(([stop]) => stop),
    words: [...words(name), ...sides.flatMap(([stop, buses]) => [stop, ...buses.map((bus) => bus.toLowerCase())])],
  }));

/**
 * The corners that hold every word typed, whole or as the beginning of one of theirs, or null while no word is
 * typed. A whole word counts for more, and so does one in the first street of the name.
 */
export function find(indexed, typed) {
  const wanted = words(typed);
  if (!wanted.length) return null;
  return indexed
    .flatMap((corner) => {
      let rank = 0;
      for (const word of wanted) {
        const whole = corner.words.indexOf(word);
        const at = whole < 0 ? corner.words.findIndex((own) => own.startsWith(word)) : whole;
        if (at < 0) return [];
        rank += (whole < 0 ? 0 : 2) + 3 - Math.min(at, 3);
      }
      return [{ corner, rank }];
    })
    .sort((a, b) => b.rank - a.rank)
    .map(({ corner }) => corner);
}

/** The longest name a saved stop may have, as the server has it. */
export const LONGEST = 18;
/** A name to begin with: the first street of the corner, without its house number and quadrant, and "bus". */
export function nameFor(corner) {
  const street = corner
    .split(/ and |,/)[0]
    .replace(/^\d{3,} /, '')
    .replace(/ (NW|NE|SW|SE)$/, '');
  const room = LONGEST - ' bus'.length;
  const short = street.length <= room ? street : street.slice(0, room + 1).replace(/\s*\S*$/, '') || street.slice(0, room);
  return `${short} bus`;
}

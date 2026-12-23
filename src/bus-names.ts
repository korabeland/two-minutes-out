// WMATA's stop names and destinations, made readable.

const QUADRANT = / (NW|NE|SW|SE)$/;
/** A bay is one letter or a number, never a word, so that a street such as Bay Harbor Dr is not one. */
const BAY = String.raw`Bay (?=(?:[A-Z]\d{0,2}|\d{1,3})(?![A-Za-z0-9]))`;
/** Written in capitals however the rest of a name is written. */
const CAPITALS = new Set([
  'NW', 'NE', 'SW', 'SE', 'DC', 'MD', 'VA', 'US', 'USDA', 'ICC', 'NIH', 'NASA', 'NOAA', 'FDA', 'FBI', 'CIA', 'VRE',
  'MARC', 'GW', 'UMD', 'II', 'III', 'IV',
]);
const SPELT: Record<string, string> = { LEDROIT: 'LeDroit' };

/** A name written all in capitals, in ordinary case; any other name unchanged. */
export function recase(name: string): string {
  if (/[a-z]/.test(name)) return name;
  return name
    .split(/([\s\-/(),.&+]+)/)
    .map((word) => {
      if (CAPITALS.has(word)) return word;
      if (SPELT[word]) return SPELT[word];
      const lower = word.toLowerCase();
      if (/^\d/.test(word)) return lower;
      const prefixed = /^(mc|[lod]['’])(.+)$/.exec(lower);
      const title = (part: string) => part.charAt(0).toUpperCase() + part.slice(1);
      return prefixed ? title(prefixed[1]!) + title(prefixed[2]!) : title(lower);
    })
    .join('');
}

/** A stop's name as shown, and the key that is the same for the other sides of its corner. */
export function stopName(raw: string): { name: string; corner: string } {
  // A park and ride's plus is part of one name, not a joint of two streets.
  const parts = recase(raw.replace(/\bP\+R\b/gi, 'P&R'))
    .replace(/\bP&[Rr]\b/g, 'P+R__')
    // A bay is written "Bay A" or "Bus Bay 12", joined to the station by a plus or not at all.
    .replace(new RegExp(String.raw`\s*\+?\s*\b(?:Bus )?${BAY}`, 'gi'), '+Bay ')
    .split(/\+(?!R__)/)
    .map((part) =>
      part
        .replace(/P\+R__/g, 'P+R')
        .replace(/\bMas{1,2}ach?u ?s{1,2}et{1,2}e?s?\b/gi, 'Massachusetts')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean);
  let number = '';
  const streets: string[] = [];
  for (const part of parts) {
    const house = /#\s*(\d+)/.exec(part);
    if (house) number = house[1]!;
    const rest = part.replace(/#\s*\d+/, '').trim();
    if (rest) streets.push(rest);
  }
  const bay = new RegExp(`^${BAY}`, 'i');
  const bays = streets.filter((s) => bay.test(s));
  const roads = streets.filter((s) => !bay.test(s));
  const shared = roads.length > 1 ? QUADRANT.exec(roads[0]!)?.[1] : undefined;
  const short =
    shared && roads.every((r) => r.endsWith(` ${shared}`))
      ? roads.map((r, i) => (i < roads.length - 1 ? r.replace(QUADRANT, '') : r))
      : roads;
  const name = [[number, short.join(' and ')].filter(Boolean).join(' '), ...bays].filter(Boolean).join(', ');
  const corner = [number, ...[...streets].sort()].join('|').toLowerCase();
  return { name: name || raw, corner };
}

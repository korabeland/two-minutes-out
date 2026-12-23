// Which way a saved route goes, and which of the trains at its start will serve it.
import type { LineStations, Prediction, Station } from './wmata';

export interface Leg {
  from: string;
  to: string;
  /** Lines that run the whole leg. */
  lines: string[];
}

/** A change of train costs about as much as this many stops. */
const CHANGE_COST = 4;

/** Stations WMATA's line lists leave out, each with the two it sits between. */
const UNLISTED = [{ code: 'C11', between: ['C10', 'C12'] }];

export class Network {
  private readonly byCode: Map<string, Station>;
  private readonly lines: { line: string; places: string[] }[];

  constructor(stations: Station[], lineStations: LineStations[]) {
    this.byCode = new Map(stations.map((s) => [s.code, s]));
    this.lines = lineStations.map((l) => ({ line: l.line, places: l.codes.map((c) => this.place(c)) }));
    for (const { code, between } of UNLISTED) {
      if (!this.byCode.has(code) || this.lines.some((l) => l.places.includes(code))) continue;
      const [a, b] = between.map((c) => this.place(c)) as [string, string];
      for (const { places } of this.lines) {
        const at = places.indexOf(a);
        const other = places.indexOf(b);
        if (at >= 0 && Math.abs(at - other) === 1) places.splice(Math.max(at, other), 0, code);
      }
    }
  }

  station(code: string): Station | undefined {
    return this.byCode.get(code);
  }

  name(code: string): string {
    return this.byCode.get(code)?.name ?? code;
  }

  /** One id for a physical station, whichever of its codes was given. */
  place(code: string): string {
    return this.codes(code).sort()[0]!;
  }

  codes(code: string): string[] {
    return [code, ...(this.byCode.get(code)?.together ?? [])];
  }

  private servesLeg(line: { places: string[] }, path: string[]): boolean {
    const at = path.map((p) => line.places.indexOf(p));
    if (at.some((i) => i < 0)) return false;
    const step = Math.sign(at[1]! - at[0]!);
    return at.every((i, n) => n === 0 || i - at[n - 1]! === step);
  }

  /** A line's stations from one end to the other, in the direction a leg rides it. */
  private along(line: string, leg: Leg): string[] {
    const { places } = this.lines.find(
      (l) => l.line === line && l.places.includes(leg.from) && l.places.includes(leg.to),
    )!;
    return places.indexOf(leg.from) < places.indexOf(leg.to) ? places : [...places].reverse();
  }

  /** The stations of a leg in order, both ends included. */
  stops(leg: Leg): string[] {
    const places = this.along(leg.lines[0]!, leg);
    return places.slice(places.indexOf(leg.from), places.indexOf(leg.to) + 1);
  }

  /** Up to `count` stations just outside one end of a leg, in riding order, as long as all its lines share them. */
  beside(leg: Leg, end: 'from' | 'to', count: number): string[] {
    const step = end === 'from' ? -1 : 1;
    const found: string[] = [];
    while (found.length < count) {
      const next = new Set(
        leg.lines.map((line) => {
          const places = this.along(line, leg);
          return places[places.indexOf(leg[end]) + step * (found.length + 1)];
        }),
      );
      const [place] = next;
      if (next.size !== 1 || !place) break;
      found.push(place);
    }
    return step < 0 ? found.reverse() : found;
  }

  /** Whether every line of a leg stops running where the leg ends. */
  endsLine(leg: Leg): boolean {
    return leg.lines.every((line) => this.along(line, leg).at(-1) === leg.to);
  }

  /** Where a train's sign says it ends, if that can be told. */
  heading(train: Prediction): string | null {
    return this.destination(train, this.lines.filter((l) => l.line === train.line).flatMap((l) => l.places));
  }

  /** The legs of the cheapest way from one station to another, or null when there is none. */
  legs(from: string, to: string): Leg[] | null {
    const start = this.place(from);
    const path = this.way(start, this.place(to));
    return path && this.split(start, path);
  }

  /** Each stop of the cheapest way between two places, with the line taken to it. */
  private way(start: string, goal: string): { place: string; line: string }[] | null {
    interface Node {
      place: string;
      line: string | null;
      cost: number;
      path: { place: string; line: string }[];
    }
    const queue: Node[] = [{ place: start, line: null, cost: 0, path: [] }];
    const seen = new Set<string>();
    while (queue.length) {
      queue.sort((a, b) => a.cost - b.cost);
      const node = queue.shift()!;
      if (node.place === goal) return node.path;
      const id = `${node.place}/${node.line}`;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const { line, places } of this.lines) {
        const at = places.indexOf(node.place);
        if (at < 0) continue;
        for (const next of [places[at - 1], places[at + 1]]) {
          if (!next) continue;
          const change = node.line !== null && node.line !== line ? CHANGE_COST : 0;
          queue.push({ place: next, line, cost: node.cost + 1 + change, path: [...node.path, { place: next, line }] });
        }
      }
    }
    return null;
  }

  // Cuts the path only where no single line can carry on, so shared track never counts as a change.
  private split(start: string, path: { place: string; line: string }[]): Leg[] {
    const legs: Leg[] = [];
    let stops = [start];
    let lines = this.lines;
    for (const { place } of path) {
      const still = lines.filter((l) => this.servesLeg(l, [...stops, place]));
      if (still.length === 0) {
        legs.push({ from: stops[0]!, to: stops[stops.length - 1]!, lines: lines.map((l) => l.line) });
        stops = [stops[stops.length - 1]!, place];
        lines = this.lines.filter((l) => this.servesLeg(l, stops));
      } else {
        stops.push(place);
        lines = still;
      }
    }
    if (stops.length > 1) legs.push({ from: stops[0]!, to: stops[stops.length - 1]!, lines: lines.map((l) => l.line) });
    return legs;
  }

  /** Whether every line here ends here. Fort Totten is one line's end, but another runs on through it. */
  private lineEnd(code: string): boolean {
    const place = this.place(code);
    const mine = this.lines.filter((l) => l.places.includes(place));
    return mine.length > 0 && mine.every(({ places }) => places[0] === place || places[places.length - 1] === place);
  }

  /**
   * The same trains, each once. Where a line ends, WMATA may list one waiting train under both platforms, or a
   * different train under each. Rows there that differ only in platform are taken as one train. Two real trains
   * alike in line, destination, minute and length therefore show as one: the rows cannot tell them apart.
   * Alike rows on one platform all stay, as does everything at other stations, where another platform is
   * another track. In live readings, alike rows on one platform between line ends were sometimes two trains
   * minutes apart, and sometimes only one train came. Neither the rows nor the trip feed told which in time, so
   * leaving one out would hide real trains.
   */
  eachOnce(trains: Prediction[]): Prediction[] {
    const onPlatform = new Map<string, number>();
    const kept = new Map<string, number>();
    return trains.filter((train) => {
      if (!this.lineEnd(train.station)) return true;
      const alike = JSON.stringify({ ...train, platform: null });
      const row = JSON.stringify(train);
      const nth = (onPlatform.get(row) ?? 0) + 1;
      onPlatform.set(row, nth);
      if (nth <= (kept.get(alike) ?? 0)) return false;
      kept.set(alike, nth);
      return true;
    });
  }

  /** The place a destination sign such as "NewCrlton" means on a line, if it can be told. */
  private destination(train: Prediction, places: string[]): string | null {
    if (train.destinationCode) return this.place(train.destinationCode);
    const sign = letters(train.destinationName ?? '');
    if (!sign) return null;
    const among = (candidates: string[]) =>
      new Set(
        candidates.filter((place) =>
          this.codes(place).some((code) => abbreviates(sign, this.byCode.get(code)?.name ?? '')),
        ),
      );
    // The line's own stations first, so a short sign is not confused with a station elsewhere.
    let matches = among(places);
    if (!matches.size) matches = among(this.lines.flatMap((l) => l.places));
    return matches.size === 1 ? [...matches][0]! : null;
  }

  /**
   * Whether a train at the leg's start reaches the leg's end.
   * "short" heads that way and ends before it; "unknown" is a passenger train whose sign names no station.
   */
  serves(leg: Leg, train: Prediction): 'yes' | 'short' | 'no' | 'unknown' {
    // WMATA writes an empty train as "No Passenger" or, cut short, "ssenger".
    if (/ssenger/i.test(train.destinationName ?? '')) return 'no';
    const mine = this.lines.filter((l) => (train.line ? l.line === train.line : leg.lines.includes(l.line)));
    const destination = this.destination(train, mine.flatMap((l) => l.places));
    if (destination === null) return !train.line || leg.lines.includes(train.line) ? 'unknown' : 'no';

    // Where the line's list holds both ends of the trip, its order and its line decide: a Blue train is
    // no use for a part only Yellow runs directly.
    const listed = mine.filter((l) => l.places.includes(leg.from) && l.places.includes(destination));
    if (listed.length) {
      let short = false;
      for (const { line, places } of listed) {
        if (!leg.lines.includes(line)) continue;
        const from = places.indexOf(leg.from);
        const to = places.indexOf(leg.to);
        const end = places.indexOf(destination);
        if (Math.sign(end - from) !== Math.sign(to - from)) continue;
        if (Math.abs(end - from) >= Math.abs(to - from)) return 'yes';
        short = true;
      }
      return short ? 'short' : 'no';
    }

    // Some trains run past their line's usual ends, where its list says nothing: judged across the whole network.
    const way = this.way(leg.from, destination);
    if (!way) return 'unknown';
    if (way.some((stop) => stop.place === leg.to)) return 'yes';
    return this.way(leg.from, leg.to)!.some((stop) => stop.place === destination) ? 'short' : 'no';
  }
}

const letters = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');

/** True when the sign's letters appear in order in the name, starting at the start of a word. */
function abbreviates(sign: string, name: string): boolean {
  const words = name.toLowerCase().split(/[^a-z0-9']+/).filter(Boolean);
  return words.some((_, first) => {
    const rest = letters(words.slice(first).join(''));
    if (rest[0] !== sign[0]) return false;
    let at = 0;
    for (const letter of rest) if (letter === sign[at]) at++;
    return at === sign.length;
  });
}

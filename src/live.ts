// Where the trains of the one open route are, from WMATA's trip times.
import type { Leg, Network } from './routes';
import type { Prediction, TripUpdate } from './wmata';

/** A train at the route's start, and whether it goes far enough. */
export interface Coming {
  train: Prediction;
  serves: 'yes' | 'short' | 'no' | 'unknown';
}

export interface Moving {
  id: string;
  /**
   * The train's coming calls: which station of the drawing, and in how many seconds.
   * Station -1 is the last one before the drawing starts.
   */
  calls: [station: number, seconds: number][];
}

/** Stations drawn before the start, so that a coming train is seen moving. */
const BEFORE = 4;
/** How far apart, in seconds, WMATA's two feeds may put the same train. */
const SLACK = 150;
const HOP = 120;

export function follow(
  network: Network,
  legs: Leg[],
  coming: Coming[],
  trips: TripUpdate[] | null,
  readAt: number,
  now: number,
) {
  const [first] = legs;
  if (!first) return { before: [], after: [], trips: [], moving: [] };
  const before = network.beside(first, 'from', BEFORE);
  const after = network.beside(legs.at(-1)!, 'to', 1);
  // Trains of a later leg are left out: which one the rider meets there is not known yet.
  const drawn = [...before, ...network.stops(first), ...(legs.length === 1 ? after : [])];
  const start = before.length;
  const end = start + network.stops(first).length - 1;

  const running = (trips ?? []).flatMap((trip) => {
    const calls = trip.stops.flatMap((stop) => {
      const at = stop.arrival ?? stop.departure;
      if (at === null) return [];
      const seconds = (unix: number) => unix - now / 1000;
      return [
        { at: drawn.indexOf(network.place(stop.station)), due: seconds(at), leaves: seconds(stop.departure ?? at) },
      ];
    });
    const inside = calls.filter((c) => c.at >= 0);
    // The other direction calls at the same stations in reverse.
    if (!inside.length || inside.some((c, i) => i > 0 && c.at <= inside[i - 1]!.at)) return [];
    // One station of several: a train of the other direction about to leave the drawing.
    if (inside.length === 1 && calls.length > 1) return [];
    return [{ id: trip.tripId, calls, inside, last: network.place(trip.stops.at(-1)!.station) }];
  });

  const free = new Set(running);
  const matched = coming.map(({ train }) => {
    if (train.min === null) return null;
    const due = (readAt - now) / 1000 + (/^\d+$/.test(train.min) ? Number(train.min) * 60 : 0);
    const last = network.heading(train);
    let best: { trip: (typeof running)[number]; off: number } | null = null;
    for (const trip of free) {
      if (last && trip.last !== last) continue;
      const here = trip.inside.find((c) => c.at === start);
      const next = trip.inside.find((c) => c.at > start);
      // A train at the platform may already have dropped this station from its times.
      const at = here ? here.due : next?.at === start + 1 && trip.inside[0] === next ? next.due - HOP : null;
      if (at === null) continue;
      const off = due - at;
      if (Math.abs(off) <= SLACK && (!best || Math.abs(off) < Math.abs(best.off))) best = { trip, off };
    }
    if (best) free.delete(best.trip);
    return best;
  });
  const shift = new Map(matched.flatMap((m) => (m ? [[m.trip, m.off] as const] : [])));

  const moving: Moving[] = running
    .filter((trip) => shift.has(trip) || trip.inside.some((c) => c.at === end))
    .flatMap((trip) => {
      // Moved to agree with the minutes shown, so one screen never gives a train two times.
      const off = shift.get(trip) ?? 0;
      const ahead = trip.calls.filter((c) => c.leaves + off >= 0);
      const enters = ahead.findIndex((c) => c.at >= 0);
      if (enters < 0) return [];
      const from = Math.max(0, enters - 1);
      const calls = ahead
        .slice(from)
        .filter((c, i) => c.at >= 0 || (i === 0 && from < enters))
        .map((c): [number, number] => [c.at, Math.round(c.due + off)]);
      return [{ id: trip.id, calls }];
    });

  return {
    /** Stations drawn before the start and after the end. */
    before: before.map((place) => network.name(place)),
    after: after.map((place) => network.name(place)),
    /** For each train in `trains`, the id it has in `moving`, or null. */
    trips: matched.map((m) => m && m.trip.id),
    moving,
  };
}

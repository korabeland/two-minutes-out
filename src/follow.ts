// How one train is picked out of the trip-updates feed and followed to the rider's stop. No storage.
//
// What the feed does, which the rules here depend on:
// - A passed stop stays listed and its time stops moving. A train still to reach a stop, held or not,
//   has that time at or after the feed's own time.
// - A trip that has not left can carry a stand-in vehicle ID with letters in it until a train is assigned.
// - WMATA moves running trains between trip IDs, so the vehicle ID is what stays with a train.
// - It also renumbers a running train now and then, leaving the trip ID and times as they were.
import type { Network, Leg } from './routes';
import type { TripUpdate } from './wmata';

/** Seconds a stop's time must lie in the past before the train is taken to have been there. */
const PASSED = 45;
/** A departure this far in the past no longer changes. */
const SETTLED = 60;
/** How long a train may be missing from the feed, since single readings sometimes drop one. */
export const MISSING_LIMIT = 120;
/** How far the feed's time at the start may be from the minutes shown on the tapped train. */
const MATCH_WITHIN = 150;
/** How close a renumbered train's arrival must be to the one last read. */
const SAME_TRAIN = 180;

export interface Followed {
  tripId: string;
  vehicleId: string;
  /** Station codes of where the rider boards and leaves. */
  from: string[];
  to: string[];
  /** Latest times the feed gave, in Unix seconds. */
  departure: number | null;
  arrival: number;
  /** The feed's own time at the last reading that held the train. */
  seenAt: number;
  missingSince: number | null;
}

export type Ending = { status: 'arrived' } | { status: 'incomplete'; reason: 'lost' | 'stopped' | 'time_limit' };

export interface Tapped {
  line: string | null;
  destination: string | null;
  /** Minutes as the board showed them. */
  min: string | null;
}

const assigned = (vehicle: string) => /^\d+$/.test(vehicle);

/**
 * Whether the last arrival read can be taken as what happened. A prediction still ahead when the train
 * was last seen is not; a train that has since left the feed gets SETTLED of slack.
 */
export const reached = (f: Followed) => f.arrival <= f.seenAt + (f.missingSince === null ? 0 : SETTLED);

/** Where a trip calls at the boarding station and then at the leaving station. */
function calls(trip: TripUpdate, from: string[], to: string[]) {
  const start = trip.stops.findIndex((s) => from.includes(s.station));
  const end = trip.stops.findIndex((s) => to.includes(s.station));
  // Without the boarding stop the leaving stop still counts; one listed before boarding is the other direction.
  if (end < 0 || (start >= 0 && end <= start)) return null;
  const arrival = trip.stops[end]!.arrival;
  // A trip that only departs from the leaving station is the train's next run, not this one.
  if (arrival === null) return null;
  const at = start < 0 ? null : trip.stops[start]!;
  return { departure: at ? (at.departure ?? at.arrival) : null, arrival };
}

/** The feed's trip for a train tapped on the board, or null when no trip fits it. */
export function findTrain(
  trips: TripUpdate[],
  network: Network,
  leg: Leg,
  tapped: Tapped,
  now: number,
): { followed: Followed; target: string } | null {
  const wait = tapped.min === 'BRD' ? 0 : tapped.min === 'ARR' ? 20 : Number(tapped.min ?? NaN) * 60;
  if (!Number.isFinite(wait)) return null;
  const sign = network.sign({ line: tapped.line, destinationName: tapped.destination });
  const from = network.codes(leg.from);
  let best: { followed: Followed; target: string; off: number } | null = null;
  for (const trip of trips) {
    const last = trip.stops.at(-1)?.station;
    if (!trip.vehicleId || !last) continue;
    if (sign && network.place(last) !== sign) continue;
    // A train that ends before the rider's stop is followed to where it ends.
    const short = !trip.stops.some((s) => network.codes(leg.to).includes(s.station));
    // With the sign unread, a trip that ends short may be going somewhere else altogether.
    if (short && !sign) continue;
    const target = short ? last : leg.to;
    const to = network.codes(target);
    const found = calls(trip, from, to);
    if (!found || found.departure === null) continue;
    const off = Math.abs(found.departure - (now + wait));
    if (off > MATCH_WITHIN || (best && off >= best.off)) continue;
    best = {
      off,
      target,
      followed: { tripId: trip.tripId, vehicleId: trip.vehicleId, from, to, ...found, seenAt: now, missingSince: null },
    };
  }
  return best && { followed: best.followed, target: best.target };
}

/** One reading of the feed, made at `at` by the feed's own clock. Repeating a reading changes nothing. */
export function advance(
  followed: Followed,
  trips: TripUpdate[],
  at: number,
  startedAt: number,
): { followed: Followed; seen: boolean; ending: Ending | null } {
  const found = locate(followed, trips, startedAt);
  if (!found) {
    const missingSince = followed.missingSince ?? at;
    const next = { ...followed, missingSince };
    if (at - missingSince < MISSING_LIMIT) return { followed: next, seen: false, ending: null };
    // A train reaching its last station can leave the feed before its arrival has aged.
    const ending: Ending = reached(next) ? { status: 'arrived' } : { status: 'incomplete', reason: 'lost' };
    return { followed: next, seen: false, ending };
  }
  const settled = followed.departure !== null && followed.departure <= at - SETTLED;
  const next: Followed = {
    ...followed,
    tripId: found.tripId,
    vehicleId: found.vehicleId,
    departure: settled ? followed.departure : (found.departure ?? followed.departure),
    arrival: found.arrival,
    seenAt: at,
    missingSince: null,
  };
  return { followed: next, seen: true, ending: found.arrival <= at - PASSED ? { status: 'arrived' } : null };
}

function locate(followed: Followed, trips: TripUpdate[], startedAt: number) {
  // Until a train is assigned only the trip identifies it; afterwards the train does.
  let mine = assigned(followed.vehicleId) ? trips.filter((t) => t.vehicleId === followed.vehicleId) : [];
  // With the number gone from the feed altogether, the trip may still carry the train under a new one.
  const renumbered = !mine.length;
  if (renumbered) mine = trips.filter((t) => t.tripId === followed.tripId);
  mine.sort((a, b) => Number(b.tripId === followed.tripId) - Number(a.tripId === followed.tripId));
  for (const trip of mine) {
    const found = calls(trip, followed.from, followed.to);
    // A time from before the ride, or far past the last one, belongs to another run of this train.
    if (!found || found.arrival < startedAt - PASSED || found.arrival > followed.arrival + 30 * 60) continue;
    if (!renumbered || !assigned(followed.vehicleId) || Math.abs(found.arrival - followed.arrival) <= SAME_TRAIN)
      return { ...found, tripId: trip.tripId, vehicleId: trip.vehicleId ?? followed.vehicleId };
  }
  return null;
}

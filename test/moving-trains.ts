// Made-up trains that move with the clock, in the formats of WMATA's next trains and trip feed. The other made-up trains
// never leave, and the iPhone app counts to one that must. One train in three is held for a while when it is four
// minutes from the station `first` names, which a phone can learn only from its next check.
import standardRoutes from './fixtures/standard-routes.json';
import stations from './fixtures/stations.json';
import { tripFeed } from './trips';

export interface Wanted {
  /** A train leaves this station, each way, at this time in milliseconds. The two after it come at the usual gaps. */
  first?: { station: string; at: number };
  /** How long the second train of every three is held, in seconds. */
  hold: number;
}

/** Seconds from each train to the next, over and over. */
const GAPS = [360, 380, 360];
const ROUND = GAPS.reduce((sum, gap) => sum + gap, 0);
/** Seconds between two stations. */
const HOP = 120;
/** How long a train stays at a platform. */
const STANDS = 20;
/** How far ahead a train is known. */
const AHEAD = 50 * 60;

/** The one notice there is while trains move. */
export const heldUp = {
  Incidents: [
    {
      IncidentID: 'made-up',
      Description: 'Orange Line: Expect delays in both directions due to a signal problem at Ridge Circle.',
      IncidentType: 'Delay',
      LinesAffected: 'OR;',
      DateUpdated: '2026-12-25T08:00:00',
    },
  ],
};

const names = new Map(stations.Stations.map(({ Code, Name }) => [Code, Name]));

/** Every train there is at `now`, with the stations it still has to reach and the seconds until then. */
function running({ first, hold }: Wanted, now: number) {
  return standardRoutes.StandardRoutes.filter(({ TrackNum }) => TrackNum === 1).flatMap(({ LineCode, TrackCircuits }, line) => {
    const one = TrackCircuits.flatMap(({ StationCode }) => (StationCode ? [StationCode] : []));
    return [one, [...one].reverse()].flatMap((places, way) => {
      const from = first ? Math.max(0, places.indexOf(first.station)) : 0;
      // Lines that share a track do not all come at the same moment.
      const since = (now - (first?.at ?? 0)) / 1000 - (first && places.includes(first.station) ? 0 : line * 70);
      const turn = Math.floor((since - places.length * HOP) / ROUND) - 1;
      return Array.from({ length: Math.ceil((2 * places.length * HOP + AHEAD) / ROUND) + 2 }, (_, i) => turn + i).flatMap((turn) =>
        GAPS.map((_, place) => {
          const planned = turn * ROUND + GAPS.slice(0, place).reduce((sum, gap) => sum + gap, 0) - since;
          const left = planned + (place === 1 ? Math.min(hold, Math.max(0, 2 * HOP - planned)) : 0);
          const calls = places
            .map((station, i): [string, number] => [station, left + (i - from) * HOP])
            .filter(([, seconds]) => seconds > -STANDS && seconds < AHEAD);
          return { id: `${LineCode}-${way + 1}-${turn}-${place}`, line: LineCode, way: way + 1, end: places.at(-1)!, place, calls };
        }).filter(({ calls }) => calls.length > 0),
      );
    });
  });
}

/** The next trains as the signs show them: three for each platform. */
export function movingPredictions(wanted: Wanted, now: number) {
  const signs = new Map<string, { seconds: number; row: object }[]>();
  for (const { line, way, end, calls } of running(wanted, now))
    for (const [station, seconds] of calls) {
      if (station === end) continue;
      const Min = seconds <= 0 ? 'BRD' : seconds < 30 ? 'ARR' : String(Math.round(seconds / 60));
      const name = names.get(end)!;
      const sign = `${station}-${line}-${way}`;
      signs.set(sign, signs.get(sign) ?? []).get(sign)!.push({
        seconds,
        row: { Car: '8', Destination: name, DestinationCode: end, DestinationName: name, Group: String(way), Line: line, LocationCode: station, LocationName: names.get(station), Min },
      });
    }
  return { Trains: [...signs.values()].flatMap((rows) => rows.sort((a, b) => a.seconds - b.seconds).slice(0, 3).map(({ row }) => row)) };
}

/** Metro does not name every train, which leaves its minutes to go by: here, every third one of the Red Line. */
export const movingTrips = (wanted: Wanted, now: number) =>
  tripFeed(
    running(wanted, now)
      .filter(({ line, place }) => line !== 'RD' || place !== 2)
      .map(({ id, calls }) => ({ id, calls: calls.map(([station, seconds]) => [station, seconds / 60]) })),
    now,
  );

// Made-up trip times that agree with the made-up next trains, in the format of WMATA's trip feed.
import predictions from './fixtures/predictions.json';
import standardRoutes from './fixtures/standard-routes.json';

export interface MadeUpTrip {
  id: string;
  /** Station code and minutes from now. */
  calls: [station: string, minutes: number][];
}

const SIGNS: Record<string, string> = {
  yarrow: 'A15',
  oak: 'B11',
  granite: 'F11',
  opal: 'E10',
  aspen: 'E06',
  reef: 'C15',
  glimmer: 'D13',
  harbor: 'K08',
  thistle: 'G05',
  rowan: 'N12',
  bramble: 'C04',
  northgate: 'J03',
};

const alike = (train: (typeof predictions.Trains)[number]) => JSON.stringify({ ...train, Group: null });

/** Joins each train's times at one station to its times at the next, as one train would show on the signs. */
export function madeUpTrips(): MadeUpTrip[] {
  const trips: MadeUpTrip[] = [];
  for (const { LineCode, TrackNum, TrackCircuits } of standardRoutes.StandardRoutes) {
    if (TrackNum !== 1) continue;
    const stations = TrackCircuits.flatMap((c) => (c.StationCode ? [c.StationCode] : []));
    for (const places of [stations, [...stations].reverse()]) {
      let running: { end: string; calls: [string, number][] }[] = [];
      for (const [i, station] of places.entries()) {
        // Where a run starts, a train waiting there may be listed under both platforms, and is still one trip.
        const listed = predictions.Trains.filter((t, n, all) => i > 0 || all.findIndex((o) => alike(o) === alike(t)) === n);
        const due = listed.flatMap((t) => {
          const end = t.DestinationCode ?? SIGNS[(t.DestinationName ?? '').toLowerCase().split(/[^a-z]|common/)[0]!];
          const minutes = Number(t.Min) || (t.Min === 'BRD' || t.Min === 'ARR' ? 0 : NaN);
          return t.LocationCode === station && t.Line === LineCode && end && places.indexOf(end) > i && minutes >= 0
            ? [{ end, minutes }]
            : [];
        }).sort((a, b) => a.minutes - b.minutes);
        const next: typeof running = [];
        for (const { end, minutes } of due) {
          const from = running
            .filter((t) => t.end === end && minutes > t.calls.at(-1)![1] && minutes - t.calls.at(-1)![1] <= 8)
            .sort((a, b) => b.calls.at(-1)![1] - a.calls.at(-1)![1])[0];
          if (from) running = running.filter((t) => t !== from);
          next.push(from ? { end, calls: [...from.calls, [station, minutes]] } : { end, calls: [[station, minutes]] });
        }
        for (const { end, calls } of running) {
          let [last, minutes] = calls.at(-1)!;
          for (const place of places.slice(places.indexOf(last) + 1, places.indexOf(end) + 1))
            calls.push([place, (minutes += 2)]);
          trips.push({ id: `trip-${trips.length + 1}`, calls });
        }
        running = next;
      }
    }
  }
  return trips;
}

const utf8 = new TextEncoder();
const varint = (value: number): number[] =>
  value < 128 ? [value] : [(value % 128) + 128, ...varint(Math.floor(value / 128))];
const field = (number: number, value: number | string | number[]): number[] => {
  if (typeof value === 'number') return [...varint(number * 8), ...varint(value)];
  const bytes = typeof value === 'string' ? [...utf8.encode(value)] : value;
  return [...varint(number * 8 + 2), ...varint(bytes.length), ...bytes];
};

export function tripFeed(trips: MadeUpTrip[], now: number): Uint8Array {
  const start = Math.round(now / 1000);
  return new Uint8Array(
    trips.flatMap(({ id, calls }) =>
      field(2, [
        ...field(1, id),
        ...field(3, [
          ...field(1, field(1, id)),
          ...calls.flatMap(([station, minutes]) => {
            const at = start + Math.round(minutes * 60);
            return field(2, [...field(2, field(2, at)), ...field(3, field(2, at + 20)), ...field(4, `PF_${station}_C`)]);
          }),
        ]),
      ]),
    ),
  );
}

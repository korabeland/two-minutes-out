// Made-up Metrobus replies in the formats of WMATA's feeds: a few invented stops, their timetables, and a writer
// for the live feed, whose times have to sit around whatever "now" a run has.

export const busStops = {
  Stops: [
    { StopID: '9000001', Name: '14TH ST NW+PARK RD NW', Lat: 0, Lon: 0, Routes: ['D5X', 'D50', 'D50'] },
    { StopID: '9000002', Name: 'PARK RD NW+14TH ST NW', Lat: 0, Lon: 0, Routes: ['D50'] },
    { StopID: '9000003', Name: 'Cloud Ave+#3636', Lat: 0, Lon: 0, Routes: ['C99'] },
    { StopID: '0', Name: 'Spare entry', Lat: 0, Lon: 0, Routes: [] },
    ...Array.from({ length: 20 }, (_, i) => ({
      StopID: String(9000100 + i),
      Name: `Orchard Rd+${i + 1}th St`,
      Lat: 0,
      Lon: 0,
      Routes: ['C99'],
    })),
  ],
};

/** Bus, direction number, trip start, time at the stop (both HH:MM, over 24 past midnight), destination, heading. */
type Trip = [string, number, string, string, string, string];

const timetables: Record<string, Trip[]> = {
  '9000001': [
    ['D50', 1, '00:10', '00:40', 'LEDROIT PARK', 'SOUTH'],
    ['D50', 1, '11:45', '12:06', "L'ENFANT PLAZA", 'SOUTH'],
    ['D50', 1, '12:00', '12:21', 'ARCHIVES', 'SOUTH'],
    ['D50', 1, '12:15', '12:36', "L'ENFANT PLAZA", 'SOUTH'],
    ['D50', 1, '12:30', '12:51', "L'ENFANT PLAZA", 'SOUTH'],
    ['D50', 1, '23:50', '24:10', 'LEDROIT PARK', 'SOUTH'],
    ['D5X', 1, '12:10', '12:28', 'MCPHERSON SQ', 'SOUTH'],
  ],
  '9000002': [['D50', 0, '11:50', '12:09', 'PETWORTH', 'NORTH']],
};

export function busSchedule(stop: string, date: string) {
  const clock = (time: string) => {
    const [hours, minutes] = time.split(':').map(Number);
    return new Date(Date.parse(`${date}T00:00:00Z`) + (hours! * 60 + minutes!) * 60_000).toISOString().slice(0, 19);
  };
  return {
    Stop: { StopID: stop },
    ScheduleArrivals: (timetables[stop] ?? []).map(([RouteID, direction, start, at, TripHeadsign, heading]) => ({
      RouteID,
      DirectionNum: String(direction),
      StartTime: clock(start),
      ScheduleTime: clock(at),
      EndTime: clock(at),
      TripHeadsign,
      TripDirectionText: heading,
      TripID: `${RouteID}-${start}`,
    })),
  };
}

export interface Arrival {
  stop: string;
  route: string;
  direction?: number;
  /** The trip's start as HH:MM:SS. */
  start: string;
  /** Unix seconds; left out for a stop the feed gives no time. */
  at?: number;
  skipped?: boolean;
  cancelled?: boolean;
  noVehicle?: boolean;
}

type Field = [number, number | string | Field[]];

function varint(value: number): number[] {
  const bytes = [];
  do {
    bytes.push((value % 128) | (value >= 128 ? 128 : 0));
    value = Math.floor(value / 128);
  } while (value);
  return bytes;
}

function message(fields: Field[]): number[] {
  return fields.flatMap(([number, value]) => {
    if (typeof value === 'number') return [...varint(number * 8), ...varint(value)];
    const body = typeof value === 'string' ? [...new TextEncoder().encode(value)] : message(value);
    return [...varint(number * 8 + 2), ...varint(body.length), ...body];
  });
}

/** A GTFS real-time trip update feed made at `time`, one trip for each arrival. */
export function busFeed(time: number, arrivals: Arrival[]): Uint8Array<ArrayBuffer> {
  const entities = arrivals.map((a, i): Field => {
    const trip: Field[] = [
      [1, `trip-${i}`],
      [2, a.start],
      [5, a.route],
      [6, a.direction ?? 1],
    ];
    if (a.cancelled) trip.push([4, 3]);
    const stop: Field[] = [[4, a.stop]];
    if (a.at !== undefined) stop.push([2, [[2, a.at]]]);
    if (a.skipped) stop.push([5, 1]);
    const update: Field[] = [
      [1, trip],
      [2, [[4, '8000000'], [2, [[2, time + 30]]]]],
      [2, stop],
    ];
    if (!a.noVehicle) update.push([3, [[1, String(100 + i)]]]);
    return [2, [[1, String(i)], [3, update]]];
  });
  return new Uint8Array(message([[1, [[1, '2.0'], [3, time]]], ...entities]));
}

/** A few buses on their way, for a run against made-up data. */
export const madeUpArrivals = (now: number): Arrival[] => [
  { stop: '9000001', route: 'D50', start: '12:00:00', at: now + 4 * 60 },
  { stop: '9000001', route: 'D5X', start: '12:10:00', at: now + 11 * 60 },
  { stop: '9000002', route: 'D50', direction: 0, start: '11:50:00', at: now + 7 * 60 },
];

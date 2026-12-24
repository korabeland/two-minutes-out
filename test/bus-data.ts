// Made-up Metrobus replies in the formats of WMATA's feeds: a few invented stops, their timetables, and a writer
// for the live feed, whose times have to sit around whatever "now" a run has.

export const busStops = {
  Stops: [
    { StopID: '9000001', Name: '14TH ST NW+PARK RD NW', Lat: 0, Lon: 0, Routes: ['D5X', 'D50', 'D50'] },
    { StopID: '9000002', Name: 'PARK RD NW+14TH ST NW', Lat: 0, Lon: 0, Routes: ['D50'] },
    { StopID: '9000003', Name: 'Cloud Ave+#3636', Lat: 0, Lon: 0, Routes: ['C99'] },
    { StopID: '9000004', Name: 'CLOUD STATION + BUS BAY B', Lat: 0, Lon: 0, Routes: ['C10', 'C12'] },
    { StopID: '9000005', Name: 'CLOUD AVE NW+RAIN ST NW', Lat: 0, Lon: 0, Routes: ['D70', 'D74'] },
    { StopID: '9000006', Name: 'RAIN ST NW+CLOUD AVE NW', Lat: 0, Lon: 0, Routes: ['D70', 'D74'] },
    { StopID: '9000007', Name: 'CLOUD AVE NW+RAIN ST NW', Lat: 0, Lon: 0, Routes: ['M20'] },
    { StopID: '9000008', Name: 'MEADOW LN+RAIN ST', Lat: 0, Lon: 0, Routes: ['M20', 'M22', 'M24'] },
    { StopID: '9000009', Name: 'HARBOR POINT+BUS BAY 2', Lat: 0, Lon: 0, Routes: ['C10'] },
    { StopID: '0', Name: 'Spare entry', Lat: 0, Lon: 0, Routes: [] },
    ...Array.from({ length: 20 }, (_, i) => ({
      StopID: String(9000100 + i),
      Name: `Orchard Rd+Gate ${i + 1}`,
      Lat: 0,
      Lon: 0,
      Routes: ['C99'],
    })),
  ],
};

/** Bus, direction number, then the trip's start, time at the stop and end (HH:MM, over 24 past midnight), destination, heading. */
type Trip = [string, number, string, string, string, string, string];

const clockTime = (minutes: number) =>
  [Math.floor(minutes / 60), minutes % 60].map((part) => String(part).padStart(2, '0')).join(':');

/** A bus every 20 minutes from 02:00 until past the next midnight, so a run at any hour finds one. `ends`: at this stop. */
const allDay = (bus: string, direction: number, destination: string, heading: string, ends = false): Trip[] =>
  Array.from({ length: 72 }, (_, i) => {
    const at = 120 + i * 20;
    return [bus, direction, clockTime(at - 15), clockTime(at), clockTime(ends ? at : at + 25), destination, heading];
  });

const timetables: Record<string, Trip[]> = {
  '9000001': [
    ['D50', 1, '00:10', '00:40', '01:02', 'LEDROIT PARK', 'SOUTH'],
    ['D50', 1, '11:45', '12:06', '12:31', "L'ENFANT PLAZA", 'SOUTH'],
    ['D50', 1, '12:00', '12:21', '12:40', 'ARCHIVES', 'SOUTH'],
    ['D50', 1, '12:15', '12:36', '13:01', "L'ENFANT PLAZA", 'SOUTH'],
    ['D50', 1, '12:30', '12:51', '13:16', "L'ENFANT PLAZA", 'SOUTH'],
    ['D50', 1, '23:50', '24:10', '24:32', 'LEDROIT PARK', 'SOUTH'],
    ['D5X', 1, '12:10', '12:28', '12:45', 'MCPHERSON SQ', 'SOUTH'],
  ],
  '9000002': [['D50', 0, '11:50', '12:09', '12:24', 'PETWORTH', 'NORTH']],
  // A bay where C10 ends one way and starts the other. C12 is a loop: each trip calls here on its way and ends here.
  '9000004': [
    ['C10', 0, '11:20', '12:02', '12:02', 'CLOUD STATION', 'NORTH'],
    ['C10', 0, '11:35', '12:17', '12:17', 'CLOUD STATION', 'NORTH'],
    ['C10', 0, '11:50', '12:32', '12:32', 'CLOUD STATION', 'NORTH'],
    ['C10', 0, '12:05', '12:47', '12:47', 'CLOUD STATION', 'NORTH'],
    ['C10', 1, '12:10', '12:10', '12:52', 'HARBOR POINT', 'SOUTH'],
    ['C10', 1, '12:25', '12:25', '13:07', 'HARBOR POINT', 'SOUTH'],
    ['C10', 1, '12:40', '12:40', '13:22', 'HARBOR POINT', 'SOUTH'],
    ['C12', 0, '11:55', '12:05', '12:22', 'ORCHARD LOOP', 'EAST'],
    ['C12', 0, '11:55', '12:22', '12:22', 'ORCHARD LOOP', 'EAST'],
    ['C12', 0, '12:25', '12:35', '12:52', 'ORCHARD LOOP', 'EAST'],
    ['C12', 0, '12:25', '12:52', '12:52', 'ORCHARD LOOP', 'EAST'],
  ],
  '9000005': [...allDay('D70', 1, 'ARCHIVES', 'SOUTH'), ...allDay('D74', 1, 'HARBOR POINT', 'SOUTH')],
  '9000006': [...allDay('D70', 0, 'ORCHARD RD', 'NORTH'), ...allDay('D74', 0, 'ORCHARD RD', 'NORTH')],
  // Every bus of 9000007 and 9000009 ends there, and so does one of 9000008. M24 has no trips.
  '9000007': allDay('M20', 0, 'CLOUD AVE', 'WEST', true),
  '9000008': [...allDay('M20', 1, 'MEADOW HILL', 'EAST'), ...allDay('M22', 1, 'RAIN ST', 'EAST', true)],
  '9000009': allDay('C10', 1, 'HARBOR POINT', 'SOUTH', true),
};

export function busSchedule(stop: string, date: string) {
  const clock = (time: string) => {
    const [hours, minutes] = time.split(':').map(Number);
    return new Date(Date.parse(`${date}T00:00:00Z`) + (hours! * 60 + minutes!) * 60_000).toISOString().slice(0, 19);
  };
  return {
    Stop: { StopID: stop },
    ScheduleArrivals: (timetables[stop] ?? []).map(([RouteID, direction, start, at, end, TripHeadsign, heading]) => ({
      RouteID,
      DirectionNum: String(direction),
      StartTime: clock(start),
      ScheduleTime: clock(at),
      EndTime: clock(end),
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
  /** No later stop is listed: the trip ends here, or its next stop is further ahead than the feed looks. */
  last?: boolean;
  /** When a loop's bus is here once more, where its trip ends. */
  again?: number;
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
    if (!a.last) update.push([2, [[4, '8000001'], [2, [[2, (a.at ?? time) + 60]]]]]);
    if (a.again) update.push([2, [[4, a.stop], [2, [[2, a.again]]]]]);
    if (!a.noVehicle) update.push([3, [[1, String(100 + i)]]]);
    return [2, [[1, String(i)], [3, update]]];
  });
  return new Uint8Array(message([[1, [[1, '2.0'], [3, time]]], ...entities]));
}

/** Buses on their way, for a run against made-up data. Of D74, M20 and M22 none is live. */
export const madeUpArrivals = (now: number): Arrival[] =>
  (
    [
      ['9000001', 'D50', 1, '12:00:00', 4],
      ['9000001', 'D5X', 1, '12:10:00', 9],
      ['9000001', 'D50', 1, '12:15:00', 17],
      ['9000001', 'D50', 1, '12:30:00', 26],
      ['9000001', 'D5X', 1, '12:40:00', 33],
      ['9000001', 'D50', 1, '12:45:00', 41],
      ['9000001', 'D50', 1, '13:00:00', 52],
      ['9000002', 'D50', 0, '11:50:00', 7],
      ['9000005', 'D70', 1, '12:00:00', 6],
      ['9000005', 'D70', 1, '12:20:00', 18],
      ['9000006', 'D70', 0, '12:00:00', 12],
    ] as const
  ).map(([stop, route, direction, start, minutes]) => ({ stop, route, direction, start, at: now + minutes * 60 }));

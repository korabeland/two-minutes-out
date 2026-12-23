// Writes made-up trip updates in the format of WMATA's GTFS real-time feed.
export interface MadeUpTrip {
  trip: string;
  train: string;
  /** Station code, then arrival and departure in Unix seconds. */
  stops: [string, number | null, number | null][];
}

const varint = (value: number): number[] =>
  value < 128 ? [value] : [(value % 128) + 128, ...varint(Math.floor(value / 128))];
const int = (field: number, value: number) => [...varint(field * 8), ...varint(value)];
const bytes = (field: number, value: number[]) => [...varint(field * 8 + 2), ...varint(value.length), ...value];
const text = (field: number, value: string) => bytes(field, [...new TextEncoder().encode(value)]);
const time = (field: number, seconds: number | null) => (seconds === null ? [] : bytes(field, int(2, seconds)));

/** The feed as WMATA would send it, made at `at` (Unix seconds). */
export function tripFeed(at: number, trips: MadeUpTrip[]): Uint8Array {
  const entity = ({ trip, train, stops }: MadeUpTrip) =>
    bytes(2, [
      ...text(1, trip),
      ...bytes(3, [
        ...bytes(1, text(1, trip)),
        ...bytes(3, text(1, train)),
        ...stops.flatMap(([station, arrival, departure]) =>
          bytes(2, [...time(2, arrival), ...time(3, departure), ...text(4, `PF_${station}_C`)]),
        ),
      ]),
    ]);
  return new Uint8Array([...bytes(1, [...text(1, '2.0'), ...int(3, at)]), ...trips.flatMap(entity)]);
}

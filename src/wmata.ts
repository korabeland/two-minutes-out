// Every read of WMATA's data goes through here. No screen code.

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export interface Station {
  code: string;
  name: string;
  /** The other code of a two-level station such as Cedar Row. */
  together: string[];
}
export interface LineStations {
  line: string;
  codes: string[];
}
export interface Prediction {
  station: string;
  line: string | null;
  destinationCode: string | null;
  destinationName: string | null;
  /** Minutes as WMATA sends them: a number, "ARR", "BRD", or null. */
  min: string | null;
  cars: string | null;
  /** WMATA's "Group": a track, except where a line ends, where one train may be listed under both. */
  platform: string | null;
}
export interface Incident {
  id: string;
  lines: string[];
  description: string;
  updated: string;
}
export interface ElevatorOutage {
  station: string;
  location: string;
  returns: string | null;
}
export interface TravelInfo {
  minutes: number;
  peakFare: number;
  offPeakFare: number;
}
export interface StopTime {
  station: string;
  /** Unix seconds. */
  arrival: number | null;
  departure: number | null;
}
export interface TripUpdate {
  tripId: string;
  vehicleId: string | null;
  stops: StopTime[];
}
export interface VehiclePosition {
  tripId: string;
  vehicleId: string | null;
  station: string | null;
  timestamp: number | null;
}

export interface BusStop {
  id: string;
  name: string;
  routes: string[];
}
/** What a live arrival and a timetable row share, and so are matched on. */
export interface BusTrip {
  route: string;
  direction: number;
  /** The trip's start as HH:MM:SS. Past midnight the live feed counts on from 24. */
  start: string;
}
export interface BusScheduled extends BusTrip {
  /** Eastern time with no zone, such as 2026-12-24T00:10:08. */
  time: string;
  /** Where the trip goes on to from this stop: empty where it ends here, null where WMATA does not say. */
  headsign: string | null;
  /** Such as NORTH. */
  heading: string;
}
export interface BusArrival extends BusTrip {
  stop: string;
  /** Unix seconds, 0 for a skipped stop without a time. */
  at: number;
  /** The bus will not serve this stop: the stop is skipped or the trip cancelled. */
  skipped: boolean;
  /** A vehicle is assigned to the trip. */
  assigned: boolean;
  /** The feed lists no later stop. It looks about 45 minutes ahead, so a longer trip can still go on. */
  last: boolean;
}

export class WmataError extends Error {
  constructor(readonly reason: 'missing_key' | 'rejected_key' | 'unavailable') {
    super(reason);
  }
}

const BASE = 'https://api.wmata.com/';
const blank = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' && value !== '-' && value !== '--' && value !== '---' && value !== 'No' ? value : null;

export class Wmata {
  constructor(
    private readonly key: string | undefined,
    private readonly fetcher: Fetcher = (url, init) => fetch(url, init),
  ) {}

  private async get(path: string): Promise<Response> {
    if (!this.key) throw new WmataError('missing_key');
    let response: Response;
    try {
      // The key travels in a header so it never appears in a URL.
      response = await this.fetcher(BASE + path, {
        headers: { api_key: this.key },
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      throw new WmataError('unavailable');
    }
    if (response.status === 401 || response.status === 403) throw new WmataError('rejected_key');
    if (!response.ok) throw new WmataError('unavailable');
    return response;
  }

  private async json<T>(path: string): Promise<T> {
    const response = await this.get(path);
    try {
      return (await response.json()) as T;
    } catch {
      throw new WmataError('unavailable');
    }
  }

  async stations(): Promise<Station[]> {
    const body = await this.json<{ Stations: Record<string, string>[] }>('Rail.svc/json/jStations');
    return body.Stations.map((s) => ({
      code: s.Code!,
      name: s.Name!,
      together: [s.StationTogether1, s.StationTogether2].filter((c): c is string => !!c),
    }));
  }

  /** Stations of each line, in order from one end to the other. */
  async lineStations(): Promise<LineStations[]> {
    const body = await this.json<{
      StandardRoutes: { LineCode: string; TrackNum: number; TrackCircuits: { StationCode: string | null }[] }[];
    }>('TrainPositions/StandardRoutes?contentType=json');
    return body.StandardRoutes.filter((r) => r.TrackNum === 1).map((r) => ({
      line: r.LineCode,
      codes: r.TrackCircuits.flatMap((c) => (c.StationCode ? [c.StationCode] : [])),
    }));
  }

  async nextTrains(codes: string[]): Promise<Prediction[]> {
    if (codes.length === 0) return [];
    const body = await this.json<{ Trains: Record<string, string | null>[] }>(
      `StationPrediction.svc/json/GetPrediction/${codes.join(',')}`,
    );
    return body.Trains.map((t) => ({
      station: t.LocationCode!,
      line: blank(t.Line),
      destinationCode: blank(t.DestinationCode),
      destinationName: blank(t.DestinationName) ?? blank(t.Destination),
      min: blank(t.Min),
      cars: blank(t.Car),
      platform: blank(t.Group),
    }));
  }

  async incidents(): Promise<Incident[]> {
    const body = await this.json<{ Incidents: Record<string, string>[] }>('Incidents.svc/json/Incidents');
    return body.Incidents.map((i) => ({
      id: i.IncidentID!,
      lines: (i.LinesAffected ?? '').split(';').map((l) => l.trim()).filter(Boolean),
      description: i.Description ?? '',
      updated: i.DateUpdated ?? '',
    }));
  }

  /** The feed also lists escalators; only elevators are returned. */
  async elevatorOutages(): Promise<ElevatorOutage[]> {
    const body = await this.json<{ ElevatorIncidents: Record<string, string | null>[] }>(
      'Incidents.svc/json/ElevatorIncidents',
    );
    return body.ElevatorIncidents.filter((e) => e.UnitType === 'ELEVATOR').map((e) => ({
      station: e.StationCode!,
      location: e.LocationDescription ?? 'Elevator',
      returns: e.EstimatedReturnToService ?? null,
    }));
  }

  /** Travel time and fare between two stations, or null when WMATA has none. */
  async travelInfo(from: string, to: string): Promise<TravelInfo | null> {
    const body = await this.json<{
      StationToStationInfos: { RailTime: number; RailFare: { PeakTime: number; OffPeakTime: number } }[];
    }>(
      `Rail.svc/json/jSrcStationToDstStationInfo?FromStationCode=${encodeURIComponent(from)}&ToStationCode=${encodeURIComponent(to)}`,
    );
    const info = body.StationToStationInfos[0];
    return info
      ? { minutes: info.RailTime, peakFare: info.RailFare.PeakTime, offPeakFare: info.RailFare.OffPeakTime }
      : null;
  }

  async tripUpdates(): Promise<TripUpdate[]> {
    const response = await this.get('gtfs/rail-gtfsrt-tripupdates.pb');
    return parseTripUpdates(new Uint8Array(await response.arrayBuffer()));
  }

  /** Every Metrobus stop. WMATA lists some entries under the number 0, which name no stop. */
  async busStops(): Promise<BusStop[]> {
    const body = await this.json<{ Stops: { StopID: string; Name: string; Routes: string[] | null }[] }>(
      'Bus.svc/json/jStops',
    );
    return body.Stops.filter((s) => /^[1-9]\d*$/.test(s.StopID)).map((s) => ({
      id: s.StopID,
      name: s.Name,
      routes: [...new Set(s.Routes ?? [])],
    }));
  }

  /** One stop's timetable for one service day (YYYY-MM-DD), which runs past midnight. */
  async busSchedule(stop: string, date: string): Promise<BusScheduled[]> {
    const body = await this.json<{ ScheduleArrivals: Record<string, string>[] }>(
      `Bus.svc/json/jStopSchedule?StopID=${encodeURIComponent(stop)}&Date=${date}`,
    );
    return body.ScheduleArrivals.map((a) => ({
      route: a.RouteID!,
      direction: Number(a.DirectionNum),
      start: a.StartTime!.slice(11),
      time: a.ScheduleTime!,
      headsign: a.ScheduleTime === a.EndTime ? '' : a.TripHeadsign || null,
      heading: a.TripDirectionText ?? '',
    }));
  }

  /** The live bus feed as sent; parseBusFeed reads the stops asked for. */
  async busFeed(): Promise<Uint8Array> {
    const response = await this.get('gtfs/bus-gtfsrt-tripupdates.pb');
    try {
      return new Uint8Array(await response.arrayBuffer());
    } catch {
      throw new WmataError('unavailable');
    }
  }

  async vehiclePositions(): Promise<VehiclePosition[]> {
    const response = await this.get('gtfs/rail-gtfsrt-vehiclepositions.pb');
    return parseVehiclePositions(new Uint8Array(await response.arrayBuffer()));
  }
}

// A reader for the few GTFS real-time fields used here, to avoid shipping a protobuf runtime.
interface Field {
  number: number;
  int: number;
  bytes: Uint8Array;
}

function fields(data: Uint8Array): Field[] {
  const out: Field[] = [];
  let at = 0;
  const varint = () => {
    let value = 0;
    let scale = 1;
    let byte: number;
    do {
      if (at >= data.length) throw new WmataError('unavailable');
      byte = data[at++]!;
      value += (byte & 127) * scale;
      scale *= 128;
    } while (byte & 128);
    return value;
  };
  while (at < data.length) {
    const tag = varint();
    const wire = tag % 8;
    const field: Field = { number: Math.floor(tag / 8), int: 0, bytes: data.subarray(0, 0) };
    if (wire === 0) field.int = varint();
    else if (wire === 2) {
      const length = varint();
      field.bytes = data.subarray(at, at + length);
      at += length;
    } else if (wire === 5) at += 4;
    else if (wire === 1) at += 8;
    else throw new WmataError('unavailable');
    if (at > data.length) throw new WmataError('unavailable');
    out.push(field);
  }
  return out;
}

const decoder = new TextDecoder();
const one = (list: Field[], number: number) => list.find((f) => f.number === number);
const text = (list: Field[], number: number) => {
  const field = one(list, number);
  return field ? decoder.decode(field.bytes) : null;
};
const sub = (list: Field[], number: number) => {
  const field = one(list, number);
  return field ? fields(field.bytes) : [];
};
/** WMATA names platforms like PF_A15_C; the middle part is the station code. */
const stationOfStop = (stop: string | null) => (stop ? (/^PF_([A-Z]\d{2})_/.exec(stop)?.[1] ?? stop) : null);

/** The entities of one kind: 3 is a trip update, 4 a vehicle position. */
function entities(data: Uint8Array, kind: 3 | 4): Field[][] {
  return fields(data)
    .filter((f) => f.number === 2)
    .flatMap((entity) => fields(entity.bytes).filter((f) => f.number === kind))
    .map((f) => fields(f.bytes));
}

export function parseTripUpdates(data: Uint8Array): TripUpdate[] {
  return entities(data, 3).map((update) => ({
    tripId: text(sub(update, 1), 1) ?? '',
    vehicleId: text(sub(update, 3), 1),
    stops: update
      .filter((f) => f.number === 2)
      .map((f) => {
        const stop = fields(f.bytes);
        return {
          station: stationOfStop(text(stop, 4)) ?? '',
          arrival: one(sub(stop, 2), 2)?.int ?? null,
          departure: one(sub(stop, 3), 2)?.int ?? null,
        };
      }),
  }));
}

export function parseVehiclePositions(data: Uint8Array): VehiclePosition[] {
  return entities(data, 4).map((vehicle) => ({
    tripId: text(sub(vehicle, 1), 1) ?? '',
    vehicleId: text(sub(vehicle, 8), 1),
    station: stationOfStop(text(vehicle, 7)),
    timestamp: one(vehicle, 5)?.int ?? null,
  }));
}

/**
 * The bus feed holds every bus in the region, so it is walked once and only rows of the wanted stops are built:
 * stop numbers are compared as numbers without making strings of the others. A truncated or foreign reply
 * throws, so that it is never taken for "no buses".
 */
export function parseBusFeed(data: Uint8Array, stops: Iterable<string>): { time: number; arrivals: BusArrival[] } {
  const wanted = new Map([...stops].map((stop) => [Number(stop), stop]));
  const arrivals: BusArrival[] = [];
  let at = 0;
  let time = 0;
  const bad = () => new WmataError('unavailable');
  const varint = () => {
    let value = 0;
    let scale = 1;
    let byte: number;
    do {
      if (at >= data.length) throw bad();
      byte = data[at++]!;
      value += (byte & 127) * scale;
      scale *= 128;
    } while (byte & 128);
    return value;
  };
  /** Where the length-delimited value starting here ends. */
  const end = () => {
    const to = varint() + at;
    if (to > data.length) throw bad();
    return to;
  };
  const skip = (tag: number) => {
    const wire = tag & 7;
    if (wire === 0) varint();
    else if (wire === 2) at = end();
    else if (wire === 5) at += 4;
    else if (wire === 1) at += 8;
    else throw bad();
  };
  // Tags below are (field number * 8 + wire type) of GTFS real-time.
  const eventTime = () => {
    const to = end();
    let found = 0;
    while (at < to) {
      const tag = varint();
      if (tag === 16) found = varint();
      else skip(tag);
    }
    return found;
  };
  type Hit = Pick<BusArrival, 'stop' | 'at' | 'skipped' | 'last'>;
  const stopUpdate = (hits: Hit[]) => {
    const to = end();
    let arrival = 0;
    let departure = 0;
    let skipped = false;
    let stop: string | undefined;
    while (at < to) {
      const tag = varint();
      if (tag === 18) arrival = eventTime();
      else if (tag === 26) departure = eventTime();
      else if (tag === 34) {
        const stopEnd = end();
        let number = 0;
        while (at < stopEnd) number = number * 10 + data[at++]! - 48;
        stop = wanted.get(number);
      } else if (tag === 40) skipped = varint() === 1;
      else skip(tag);
    }
    const before = hits.at(-1);
    if (before) before.last = false;
    if (stop) hits.push({ stop, at: arrival || departure, skipped, last: true });
  };
  const tripUpdate = () => {
    const to = end();
    const hits: Hit[] = [];
    let trip: [number, number] | null = null;
    let assigned = false;
    while (at < to) {
      const tag = varint();
      if (tag === 18) stopUpdate(hits);
      else if (tag === 10) {
        const tripEnd = end();
        trip = [at, tripEnd];
        at = tripEnd;
      } else if (tag === 26) {
        const vehicleEnd = end();
        assigned = vehicleEnd > at;
        at = vehicleEnd;
      } else skip(tag);
    }
    if (!hits.length || !trip) return;
    at = trip[0];
    let route = '';
    let start = '';
    let direction = 0;
    let cancelled = false;
    while (at < trip[1]) {
      const tag = varint();
      if (tag === 18 || tag === 42) {
        const textEnd = end();
        const value = decoder.decode(data.subarray(at, textEnd));
        if (tag === 18) start = value;
        else route = value;
        at = textEnd;
      } else if (tag === 32) cancelled = varint() === 3;
      else if (tag === 48) direction = varint();
      else skip(tag);
    }
    at = to;
    for (const hit of hits) arrivals.push({ ...hit, skipped: hit.skipped || cancelled, route, direction, start, assigned });
  };
  while (at < data.length) {
    const tag = varint();
    if (tag !== 10 && tag !== 18) {
      skip(tag);
      continue;
    }
    const to = end();
    while (at < to) {
      const inner = varint();
      if (tag === 10 && inner === 24) time = varint();
      else if (tag === 18 && inner === 26) tripUpdate();
      else skip(inner);
    }
    if (at !== to) throw bad();
  }
  if (at !== data.length || !time) throw bad();
  return { time, arrivals };
}

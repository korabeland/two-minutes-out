// What the page shows for the saved routes, built from WMATA's answers.
import { follow, type Coming } from './live';
import { LIST_AGAIN, Reads, WAIT, within, type Kept } from './reads';
import { Network, type Leg } from './routes';
import { Wmata, WmataError, type Prediction, type TravelInfo } from './wmata';

export interface SavedRoute {
  id: number;
  from: string;
  to: string;
  /** What the person who saved it calls it, or null. */
  name: string | null;
}

const DAY = 24 * 60 * 60 * 1000;
/** Short enough that data is never much older than one refresh; long enough for two devices to share a read. */
const LIVE_FOR = 15_000;

/**
 * `shared` holds the reads that serve everyone. Travel times say which routes are saved, so each board holds its own.
 * Friends' board is `sparing`: theirs are only in memory, which is often lost, so it reads the open route's alone.
 */
export class Board {
  private readonly travels = new Reads();

  constructor(
    private readonly wmata: () => Wmata,
    private readonly kept: Kept,
    private readonly later: (work: Promise<unknown>) => void,
    private readonly shared: Reads,
    private readonly sparing = false,
  ) {}

  private async readAndKeep<T>(key: string, now: number, load: () => Promise<T>): Promise<T> {
    const { value } = await (key.startsWith('travel:')
      ? this.travels.read(key, LIVE_FOR, now, load)
      : this.shared.read(key, LIST_AGAIN, now, load));
    this.kept.put(key, now, value);
    return value;
  }

  /** The stored answer of a feed that changes rarely, however old, without waiting; a day-old one is read again. */
  private stored<T>(key: string, now: number, load: () => Promise<T>): { value: T } | null {
    const entry = this.kept.get(key);
    if (!entry || now - entry.at >= DAY)
      // A failed read leaves the stored answer in use, and is tried again after a while.
      this.later(this.readAndKeep(key, now, load).catch(() => {}));
    return entry && { value: entry.value as T };
  }

  private async stations(now: number) {
    const load = () => this.wmata().stations();
    return this.kept.get('stations') ? this.stored('stations', now, load)!.value : this.readAndKeep('stations', now, load);
  }

  private async lines(now: number) {
    const load = () => this.wmata().lineStations();
    return this.kept.get('lines') ? this.stored('lines', now, load)!.value : this.readAndKeep('lines', now, load);
  }

  /** Read when a route is saved, so its first showing already has the time and fare. */
  async learnTravel(from: string, to: string, now: number): Promise<void> {
    // Travel time is extra: a failure must not undo the save.
    await this.readAndKeep(`travel:${from}:${to}`, now, () => this.wmata().travelInfo(from, to)).catch(() => {});
  }

  /** Holds the answer until the open route's time and fare are there, if they are not yet and come soon. */
  private async openTravel({ from, to }: SavedRoute, now: number): Promise<void> {
    const entry = this.kept.get(`travel:${from}:${to}`);
    if (!entry || now - entry.at >= DAY) await within(this.learnTravel(from, to, now), WAIT);
  }

  async network(now: number): Promise<Network> {
    const [stations, lines] = await Promise.all([this.stations(now), this.lines(now)]);
    return new Network(stations, lines);
  }

  /** Stations for the add form, one entry for each physical station. */
  async stationList(now: number): Promise<{ code: string; name: string }[]> {
    const stations = await this.stations(now);
    const byName = new Map<string, string>();
    for (const s of [...stations].sort((a, b) => a.code.localeCompare(b.code)))
      if (!byName.has(s.name)) byName.set(s.name, s.code);
    return [...byName].map(([name, code]) => ({ code, name })).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** One way between two stations, for the drawing shown before a route is saved. */
  async way(from: string, to: string, now: number) {
    const network = await this.network(now);
    const legs = network.station(from) && network.station(to) && network.legs(from, to);
    if (!legs?.length) return null;
    const travel = await this.travels
      .read(`travel:${from}:${to}`, LIVE_FOR, now, () => this.wmata().travelInfo(from, to))
      .catch(() => null);
    return { ...drawn(network, { from, to }, legs), travel: travel?.value ?? null };
  }

  /** `open` names the route whose own screen is showing, which also follows its trains. */
  async board(routes: SavedRoute[], now: number, open?: { id: number; turned: boolean }) {
    const network = await this.network(now);
    const wmata = this.wmata();
    const plan = (route: SavedRoute) => ({ route, legs: network.legs(route.from, route.to) ?? [] });
    const planned = routes.map(plan);
    const chosen = routes.find((route) => route.id === open?.id);
    const live = chosen && plan(open!.turned ? { ...chosen, from: chosen.to, to: chosen.from } : chosen);
    // Alerts, outages and trip times may fail alone and leave the trains; a key fault is the whole board's.
    const optional = <T>(feed: Promise<T>) =>
      feed.catch((error) => {
        if (error instanceof WmataError && error.reason !== 'unavailable') throw error;
        return null;
      });
    const [trains, incidents, outages, trips] = await Promise.all([
      // The trains of every station, so that the answer holds for whoever asks next.
      routes.length ? this.shared.read('trains', LIVE_FOR, now, () => wmata.nextTrains()) : { at: now, value: [] },
      optional(this.shared.read('incidents', LIVE_FOR, now, () => wmata.incidents())),
      optional(this.shared.read('elevators', LIVE_FOR, now, () => wmata.elevatorOutages())),
      live ? optional(this.shared.read('trips', LIVE_FOR, now, () => wmata.tripUpdates())) : null,
      live && this.sparing ? this.openTravel(live.route, now) : null,
    ]);
    const readAt = [trains, incidents, outages, trips].flatMap((feed) => (feed ? [feed.at] : []));

    const travel = ({ from, to }: SavedRoute) => {
      const key = `travel:${from}:${to}`;
      const found = this.sparing ? this.kept.get(key) : this.stored(key, now, () => wmata.travelInfo(from, to));
      return (found?.value ?? null) as TravelInfo | null;
    };
    const describe = ({ route, legs }: { route: SavedRoute; legs: Leg[] }, coming: Coming[]) => {
      // A train past its line's usual ends can be on a line the planned way does not name; its alerts count.
      const lines = [...new Set([...legs.flatMap((l) => l.lines), ...coming.map((t) => t.train.line)])];
      const stops = new Set([route.from, route.to, ...legs.map((l) => l.from)].flatMap((c) => network.codes(c)));
      return {
        id: route.id,
        name: route.name,
        ...drawn(network, route, legs),
        changes: legs.slice(1).map((l) => network.name(l.from)),
        travel: travel(route),
        trains: coming.map(({ train, serves }) => ({
          line: train.line,
          destination: train.destinationName,
          min: train.min,
          cars: train.cars,
          sure: serves !== 'unknown',
          endsBefore: serves === 'short' ? network.name(legs[0]!.to) : null,
        })),
        // Null says the feed could not be read, which is not the same as nothing to report.
        delays:
          incidents &&
          incidents.value
            .filter((i) => i.lines.some((l) => lines.includes(l)))
            .map((i) => ({ lines: i.lines, description: i.description })),
        outages:
          outages &&
          outages.value
            .filter((o) => stops.has(o.station))
            .map((o) => ({ station: network.name(o.station), location: o.location, returns: o.returns })),
      };
    };
    const coming = ({ route, legs }: { route: SavedRoute; legs: Leg[] }) =>
      legs[0] ? nextFor(network, legs[0], route, trains.value) : [];

    return {
      /** Age of the oldest live feed, which is what the page reports. */
      // Timed now, not at the request, so waits for WMATA count toward the age.
      ageSeconds: Math.round((Date.now() - Math.min(...readAt)) / 1000),
      routes: planned.map((one) => describe(one, coming(one))),
      live: live && {
        ...describe(live, coming(live)),
        turned: open!.turned,
        ...follow(network, live.legs, coming(live), trips?.value ?? null, trains.at, Date.now()),
      },
    };
  }
}

/** What the map drawing of a route needs. */
const drawn = (network: Network, { from, to }: { from: string; to: string }, legs: Leg[]) => ({
  from: network.name(from),
  to: network.name(to),
  legs: legs.map((leg) => ({ lines: leg.lines, stops: network.stops(leg).map((place) => network.name(place)) })),
  /** False where the line runs on past the end of the route. */
  endsLine: legs.length > 0 && network.endsLine(legs.at(-1)!),
});

const order = (min: string | null) => (min === 'BRD' ? -2 : min === 'ARR' ? -1 : min === null ? 999 : Number(min));

function nextFor(network: Network, leg: Leg, route: SavedRoute, trains: Prediction[]): Coming[] {
  const here = network.codes(route.from);
  const heading = network
    .eachOnce(trains.filter((t) => here.includes(t.station)))
    .map((t) => ({ train: t, serves: network.serves(leg, t) }))
    .filter((t) => t.serves !== 'no');
  // Trains that end early are worth showing only when none goes all the way: the rider changes later.
  const through = heading.some((t) => t.serves === 'yes');
  return heading
    .filter((t) => t.serves !== (through ? 'short' : 'yes'))
    .sort((a, b) => order(a.train.min) - order(b.train.min))
    .slice(0, 4);
}

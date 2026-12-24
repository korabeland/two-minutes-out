// What the page shows for saved bus stops: the stop list, live arrivals and timetables, from WMATA's answers.
import { recase, stopName } from './bus-names';
import {
  parseBusFeed,
  Wmata,
  WmataError,
  type BusArrival,
  type BusScheduled,
  type BusStop,
  type BusTrip,
} from './wmata';
import type { Kept } from './board';

export interface SavedStop {
  stop: string;
  buses: string[];
  name: string;
  /** The stop is listed after the saved route with this number and before any saved later; 0 is before all. */
  after: number;
}
/** A corner's name, then each stop there with its number and buses. */
export type Corner = [string, [string, string[]][]];
export interface Coming {
  bus: string;
  destination: string | null;
  /** Unix seconds. */
  at: number;
  min: number;
}
/** A chosen bus of which no live one is listed. */
interface Quiet {
  bus: string;
  /** Its next time by the timetable, or null when there is none, or no timetable. */
  next: Coming | null;
  /** By the timetable each of its trips ends at this stop, so nobody can board it here. */
  ends: boolean;
}

const DAY = 24 * 60 * 60 * 1000;
/** Every viewer shares one read of the live feed for this long. */
const FEED_FOR = 20_000;
/** Seconds. Live times further ahead than this are not believed. */
const HORIZON = 90 * 60;
/** Buses hold an answer that also carries trains no longer than this. */
const WAIT = 3_000;
/** WMATA allows 10 requests a second, and a first look can need a timetable for every saved stop. */
const SPACING = 110;
/** The trains share that allowance, so a timetable refused once is asked again when its second has passed. */
const AGAIN = 1_000;
const SHOWN = 6;
/**
 * The free plan allows a request 50 outside reads. A board asks WMATA for up to 25 for the trains, the stop list
 * and the live feed, so it asks for a timetable at most this many times; the next look reads the rest.
 */
const TIMETABLES_PER_BOARD = 20;
/** A corner's screen reads only the stop list and the live feed beside its timetables. */
const TIMETABLES_PER_CORNER = 48;
/** Before this Eastern hour, buses of the previous day's timetable are still running. */
const NIGHT_ENDS = 4;

const eastern = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** The Eastern clock at an instant, as YYYY-MM-DDTHH:MM:SS. */
export function easternClock(ms: number): string {
  const part = Object.fromEntries(eastern.formatToParts(ms).map((p) => [p.type, p.value]));
  return `${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}:${part.second}`;
}

/** Unix seconds of an Eastern clock time. */
function instant(clock: string): number {
  const wanted = Date.parse(`${clock}Z`);
  const offset = (ms: number) => Date.parse(`${easternClock(ms)}Z`) - ms;
  // Twice, because the first guess can fall on the other side of a clock change.
  const guess = wanted - offset(wanted);
  return (wanted - offset(guess)) / 1000;
}

/** The timetable days that can hold a bus still to come. */
function serviceDays(now: number): string[] {
  const clock = easternClock(now);
  const today = clock.slice(0, 10);
  if (Number(clock.slice(11, 13)) >= NIGHT_ENDS) return [today];
  return [new Date(Date.parse(today) - DAY).toISOString().slice(0, 10), today];
}

const tripKey = (t: BusTrip) =>
  `${t.route}|${t.direction}|${String(Number(t.start.slice(0, 2)) % 24).padStart(2, '0')}${t.start.slice(2)}`;

const endsHere = (row: BusScheduled) => row.headsign === '';

/** A stop's timetable, arranged for naming where each bus goes and telling which end here. */
class Timetable {
  private readonly trips = new Map<string, string>();
  private readonly seen = new Map<string, Map<string, number>>();
  /** The rows of each trip, and of each bus and direction. */
  private readonly calls = new Map<string, BusScheduled[]>();

  constructor(readonly rows: BusScheduled[]) {
    for (const row of rows) {
      for (const key of [tripKey(row), `${row.route}|${row.direction}`]) {
        const calls = this.calls.get(key);
        if (calls) calls.push(row);
        else this.calls.set(key, [row]);
      }
      const headsign = recase(row.headsign ?? '');
      if (!headsign) continue;
      this.trips.set(tripKey(row), headsign);
      for (const key of [`${row.route}|${row.direction}`, row.route]) {
        const counts = this.seen.get(key) ?? new Map<string, number>();
        this.seen.set(key, counts.set(headsign, (counts.get(headsign) ?? 0) + 1));
      }
    }
  }

  /** Where a bus goes from this stop, most usual first. */
  usual(route: string, direction?: number): string[] {
    const counts = this.seen.get(direction === undefined ? route : `${route}|${direction}`);
    return [...(counts ?? [])].sort((a, b) => b[1] - a[1]).map(([headsign]) => headsign);
  }

  /** The trip's own destination, or the usual one of its bus and direction where the trip is not listed. */
  destination(trip: BusTrip): string | null {
    return this.trips.get(tripKey(trip)) ?? this.usual(trip.route, trip.direction)[0] ?? null;
  }

  /**
   * Whether a live bus ends its trip at this stop, so nobody can board it. The timetable has to say so and the live
   * feed to list no later stop: a bus is offered whenever either leaves it open.
   */
  ends(bus: BusArrival): boolean {
    if (!bus.last) return false;
    const own = this.calls.get(tripKey(bus));
    // The timetable lacks some live trips. Such a bus ends here where every listed one of its direction does.
    if (!own) return this.calls.get(`${bus.route}|${bus.direction}`)?.every(endsHere) ?? false;
    // A loop calls here on its way and ends here, so its call is told by the nearest time.
    const off = (row: BusScheduled) => Math.abs(instant(row.time) - bus.at);
    return endsHere(own.reduce((nearest, row) => (off(row) < off(nearest) ? row : nearest)));
  }

  /** Whether every trip of this bus ends at this stop. A bus without a trip that day is not said to. */
  onlyEnds(route: string): boolean {
    const rows = this.rows.filter((row) => row.route === route);
    return rows.length > 0 && rows.every(endsHere);
  }

  /** The direction of the buses that go on from here, such as South. */
  heading(): string | null {
    const counts = new Map<string, number>();
    for (const row of this.rows)
      if (row.heading && !endsHere(row)) counts.set(row.heading, (counts.get(row.heading) ?? 0) + 1);
    const most = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
    return most ? recase(most) : null;
  }
}

/** How many more timetables a request may ask WMATA for. */
interface Budget {
  left: number;
}

/** How the newest read of the live feed went: why it failed, or null. */
interface Heard {
  unread: WmataError['reason'] | null;
}

interface Entry {
  /** When the read began, or Infinity once it has succeeded and need never be repeated. */
  at: number;
  stored: boolean;
  value: Promise<Timetable | null>;
}

interface StopList {
  at: number;
  corners: Corner[];
  byId: Map<string, { corner: string; routes: string[] }>;
}

const stopList = (at: number, corners: Corner[]): StopList => ({
  at,
  corners,
  byId: new Map(corners.flatMap(([corner, stops]) => stops.map(([id, routes]) => [id, { corner, routes }] as const))),
});

export function corners(stops: BusStop[]): Corner[] {
  const byCorner = new Map<string, Corner>();
  for (const stop of [...stops].sort((a, b) => a.id.localeCompare(b.id))) {
    const { name, corner } = stopName(stop.name);
    const found = byCorner.get(corner) ?? [name, []];
    found[1].push([stop.id, [...stop.routes].sort()]);
    byCorner.set(corner, found);
  }
  // Spellings that differ only in which street carries the quadrant show as one name, so they are one corner.
  const byName = new Map<string, Corner>();
  for (const [name, here] of byCorner.values()) {
    const found = byName.get(name);
    if (found) found[1].push(...here);
    else byName.set(name, [name, here]);
  }
  return [...byName.values()].sort((a, b) => a[0].localeCompare(b[0]));
}

/** The next buses, and the first of any bus that only comes after them, so that no bus goes missing unsaid. */
const soonest = (coming: Coming[]) =>
  coming.filter((one, i) => i < SHOWN || coming.findIndex(({ bus }) => bus === one.bus) === i);

/** The answer, or null when it takes longer than the time given; the work carries on. */
function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([work, new Promise<null>((done) => (timer = setTimeout(done, ms, null)))]).finally(() =>
    clearTimeout(timer),
  );
}

export class Buses {
  private list: StopList | null = null;
  private listRead: Promise<StopList> | null = null;
  private feed: { at: number; read: Promise<Heard> } | null = null;
  /** The latest good read of the live feed. Only in memory: no past arrivals are stored. */
  private last: { bytes: Uint8Array; time: number } | null = null;
  private readonly timetables = new Map<string, Entry>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly wmata: () => Wmata,
    private readonly kept: Kept,
    private readonly later: (work: Promise<unknown>) => void,
  ) {}

  private readList(now: number): Promise<StopList> {
    this.listRead ??= this.wmata()
      .busStops()
      .then((stops) => {
        // An empty list would report every saved stop as closed.
        if (!stops.length) throw new WmataError('unavailable');
        const list = stopList(now, corners(stops));
        this.kept.put('bus-stops', now, list.corners);
        return (this.list = list);
      })
      .catch((error) => {
        throw error instanceof WmataError ? error : new WmataError('unavailable');
      })
      .finally(() => (this.listRead = null));
    return this.listRead;
  }

  /** Every stop by corner: the kept list, read again once a day. */
  async stops(now: number): Promise<StopList> {
    if (!this.list) {
      const row = this.kept.get('bus-stops');
      if (row) this.list = stopList(row.at, row.value as Corner[]);
    }
    if (!this.list) return this.readList(now);
    if (now - this.list.at >= DAY) this.later(this.readList(now).catch(() => {}));
    return this.list;
  }

  /** Reads the live feed unless a read is new enough, and says why the newest one failed, if it did. */
  private live(now: number): Promise<Heard> {
    if (!this.feed || now - this.feed.at >= FEED_FOR) {
      const read = this.wmata()
        .busFeed()
        .then((bytes) => {
          this.last = { bytes, time: parseBusFeed(bytes, []).time };
          return { unread: null };
        })
        .catch((error) => ({ unread: error instanceof WmataError ? error.reason : 'unavailable' }));
      this.feed = { at: now, read };
      this.later(read);
    }
    return this.feed.read;
  }

  /**
   * One stop's timetable for one day, or null when it cannot be read. Only a saved stop's is written to
   * storage; one looked at while adding stays in memory, so storage never says where someone has looked.
   */
  private timetable(stop: string, date: string, now: number, saved: boolean, budget: Budget): Promise<Timetable | null> {
    const key = `bus-times:${stop}:${date}`;
    let entry = this.timetables.get(key);
    if (!entry) {
      const row = this.kept.get(key);
      if (row) entry = { at: Infinity, stored: true, value: Promise.resolve(new Timetable(row.value as BusScheduled[])) };
    }
    // A failed read is tried again after a while, not by every request.
    if (!entry || now - entry.at >= FEED_FOR) {
      if (budget.left <= 0) return Promise.resolve(null);
      budget.left--;
      const ask = () => this.paced(() => this.wmata().busSchedule(stop, date));
      const read: Entry = {
        at: now,
        stored: false,
        value: ask()
          .catch(async (error) => {
            if (budget.left <= 0) throw error;
            budget.left--;
            await new Promise((done) => setTimeout(done, AGAIN));
            return ask();
          })
          .then((rows) => {
            read.at = Infinity;
            return new Timetable(rows);
          })
          .catch(() => null),
      };
      entry = read;
      this.later(read.value);
    }
    this.timetables.set(key, entry);
    const held = entry;
    if (saved && !held.stored)
      this.later(
        held.value.then((timetable) => {
          // A stop removed during the read has lost its entry, and its timetable is not to be stored.
          if (!timetable || held.stored || this.timetables.get(key) !== held) return;
          held.stored = true;
          this.kept.put(key, now, timetable.rows);
        }),
      );
    return held.value;
  }

  private paced<T>(load: () => Promise<T>): Promise<T> {
    const turn = this.queue;
    const work = turn.then(load);
    this.queue = turn.then(() => new Promise((done) => setTimeout(done, SPACING)));
    return work;
  }

  /** The stop's timetable over the days that matter now. */
  private async day(
    stop: string,
    now: number,
    saved: boolean,
    wait: number,
    budget: Budget,
  ): Promise<Timetable | null> {
    const days = serviceDays(now);
    const read = await within(Promise.all(days.map((date) => this.timetable(stop, date, now, saved, budget))), wait);
    // Today's is the one that must be there; after midnight yesterday's only adds the late buses.
    const today = read?.at(-1);
    if (!today) return null;
    return read!.length === 1 ? today : new Timetable(read!.flatMap((t) => t?.rows ?? []));
  }

  /** Removes timetables of days gone by. */
  private prune(now: number) {
    const first = serviceDays(now)[0]!;
    for (const key of this.kept.keys('bus-times:')) if (key.slice(-10) < first) this.kept.drop(key);
    for (const key of this.timetables.keys()) if (key.slice(-10) < first) this.timetables.delete(key);
  }

  forget(stop: string): void {
    for (const key of this.kept.keys(`bus-times:${stop}:`)) this.kept.drop(key);
    for (const key of this.timetables.keys()) if (key.startsWith(`bus-times:${stop}:`)) this.timetables.delete(key);
  }

  /** The latest read's rows for these stops. */
  private heard(stops: string[]): BusArrival[] {
    return this.last ? parseBusFeed(this.last.bytes, stops).arrivals : [];
  }

  private arriving(heard: BusArrival[], stop: string, buses: string[], timetable: Timetable | null, now: number) {
    const second = Math.floor(now / 1000);
    const rows = heard.filter((a) => a.stop === stop && buses.includes(a.route));
    const live: Coming[] = rows
      .filter((a) => a.assigned && !a.skipped && a.at >= second && a.at <= second + HORIZON && !timetable?.ends(a))
      .sort((a, b) => a.at - b.at)
      .map((a) => ({
        bus: a.route,
        destination: timetable?.destination(a) ?? null,
        at: a.at,
        min: Math.floor((a.at - second) / 60),
      }));
    return { live, skipped: new Set(rows.filter((a) => a.skipped).map(tripKey)) };
  }

  /** Every coming time of these buses by the timetable. A trip cancelled or ending here is left out. */
  private scheduled(timetable: Timetable, buses: string[], skipped: Set<string>, now: number): Coming[] {
    const second = Math.floor(now / 1000);
    return timetable.rows
      .filter((row) => buses.includes(row.route) && !endsHere(row) && !skipped.has(tripKey(row)))
      .map((row) => ({ row, at: instant(row.time) }))
      .filter(({ at }) => at >= second)
      .sort((a, b) => a.at - b.at)
      .map(({ row, at }) => ({
        bus: row.route,
        destination: recase(row.headsign ?? '') || null,
        at,
        min: Math.floor((at - second) / 60),
      }));
  }

  /** Seconds since WMATA made the feed in use, or null without one. */
  private age(): number | null {
    return this.last ? Math.max(0, Math.round(Date.now() / 1000 - this.last.time)) : null;
  }

  /**
   * The bus part of an answer. It never throws: whatever cannot be read is said here. No timetable is asked for
   * before this answer's `trains` settle, so it cannot make WMATA refuse one of them. Timetables still going out
   * for an earlier answer do share WMATA's ten a second with a later train read.
   */
  async board(saved: SavedStop[], now: number, trains: Promise<unknown>) {
    const bare = (stop: SavedStop) => ({
      ...stop,
      corner: null as string | null,
      direction: null as string | null,
      listed: true,
      arrivals: [] as Coming[],
      quiet: [] as Quiet[],
      timetable: null as Coming[] | null,
    });
    if (!saved.length) return { ageSeconds: null, unread: null, stops: [] };
    try {
      this.prune(now);
      const list = within(
        this.stops(now).catch(() => null),
        WAIT,
      );
      const budget = { left: TIMETABLES_PER_BOARD };
      // The results are dropped: kept, each answer would stay in memory as part of the next one's queue.
      this.queue = Promise.allSettled([this.queue, trains]).then(() => {});
      const [read, known, timetables] = await Promise.all([
        within(this.live(now), WAIT),
        list,
        Promise.all(saved.map((s) => this.day(s.stop, now, true, WAIT, budget))),
      ]);
      const heard = this.heard(saved.map((s) => s.stop));
      return {
        ageSeconds: this.age(),
        unread: read ? read.unread : ('unavailable' as const),
        stops: saved.map((stop, i) => {
          const found = known?.byId.get(stop.stop);
          if (known && !found) return { ...bare(stop), listed: false };
          const timetable = timetables[i]!;
          const { live, skipped } = this.arriving(heard, stop.stop, stop.buses, timetable, now);
          const quiet = stop.buses.filter((bus) => !live.some((coming) => coming.bus === bus));
          const planned = quiet.length && timetable ? this.scheduled(timetable, quiet, skipped, now) : null;
          return {
            ...bare(stop),
            corner: found?.corner ?? null,
            direction: timetable?.heading() ?? null,
            arrivals: soonest(live),
            quiet: quiet.map((bus) => ({
              bus,
              next: planned?.find((coming) => coming.bus === bus) ?? null,
              ends: timetable?.onlyEnds(bus) ?? false,
            })),
            // The quiet buses' times. Null is a timetable not read, or not needed while every chosen bus is live.
            timetable: planned && soonest(planned),
          };
        }),
      };
    } catch {
      return { ageSeconds: null, unread: 'unavailable' as const, stops: saved.map(bare) };
    }
  }

  /** The sides of a corner, for choosing one while adding a stop. */
  async sides(ids: string[], savedIds: string[], now: number) {
    const list = await this.stops(now);
    const budget = { left: TIMETABLES_PER_CORNER };
    const [read, timetables] = await Promise.all([
      within(this.live(now), WAIT),
      Promise.all(ids.map((id) => this.day(id, now, savedIds.includes(id), 3 * WAIT, budget))),
    ]);
    const heard = this.heard(ids);
    return {
      /** Why the live times could not be read. A bus without a next time then does not mean that none is due. */
      unread: read ? read.unread : ('unavailable' as const),
      sides: ids.map((id, i) => {
        const { corner, routes } = list.byId.get(id)!;
        const timetable = timetables[i]!;
        const { live } = this.arriving(heard, id, routes, timetable, now);
        return {
          stop: id,
          corner,
          direction: timetable?.heading() ?? null,
          /** Whether the timetable was read, which alone says where each bus goes. */
          timetable: timetable !== null,
          buses: routes.map((bus) => ({
            bus,
            destinations: timetable?.usual(bus) ?? [],
            ends: timetable?.onlyEnds(bus) ?? false,
            next: live.find((coming) => coming.bus === bus) ?? null,
          })),
        };
      }),
    };
  }
}

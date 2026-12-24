// What a friend with the owner's private link is answered. Their routes and stops live on their own phone and come
// with each request; this has no way to the owner's, and stores none of theirs.
import { Answers, fail, json, MAX_NAME, MAX_ROUTES, MAX_STOP_NAME, MAX_STOPS, newRoute, newStop, orUnanswered, type Trips } from './answers';
import { Board, type SavedRoute } from './board';
import { Buses, type BusFeeds, type SavedStop } from './buses';
import { Allowance, Recent, type Kept, type Pace, type Reads } from './reads';
import { Wmata, WmataError, type TravelInfo } from './wmata';

/** As many routes and stops as can be saved, with the longest names, take about half of this. */
const MAX_BODY = 20_000;
/** The lists that are the same for everyone, and so the only stored answers friends are given. */
const FOR_EVERYONE = ['stations', 'lines', 'bus-stops'];

/** Keeps what friends' routes and stops need in memory, and passes only the lists for everyone on to storage. */
function keptFor(kept: Kept): Kept {
  const held = new Recent<{ at: number; value: unknown }>();
  return {
    get: (key) => (FOR_EVERYONE.includes(key) ? kept.get(key) : (held.get(key) ?? null)),
    put: (key, at, value) => void (FOR_EVERYONE.includes(key) ? kept.put(key, at, value) : held.set(key, { at, value })),
    keys: (prefix) => [...held.keys()].filter((key) => key.startsWith(prefix)),
    drop: (key) => void held.delete(key),
  };
}

/** Reads WMATA for friends. A fare is one of the reads their allowance counts; timetables are counted by `Buses`. */
class FriendWmata extends Wmata {
  constructor(
    key: string | undefined,
    private readonly pace: Pace,
    private readonly allowance: Allowance,
  ) {
    super(key);
  }

  override async travelInfo(from: string, to: string): Promise<TravelInfo | null> {
    if (!this.allowance.take()) throw new WmataError('unavailable');
    await this.pace.turn(true);
    return super.travelInfo(from, to);
  }
}

const list = (value: unknown, most: number): any[] | null => (Array.isArray(value) && value.length <= most ? value : null);
const number = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/** The routes and stops a phone sent, or null where they are not in the form this app saves them in. */
function tripsFrom(body: any): (Trips & { last: number }) | null {
  const routes = list(body?.routes, MAX_ROUTES)?.map(
    (r): SavedRoute | null =>
      number(r?.id) &&
      [r.from, r.to].every((code) => typeof code === 'string' && /^[A-Z]\d\d$/.test(code)) &&
      (r.name === null || (typeof r.name === 'string' && r.name.length <= MAX_NAME))
        ? { id: r.id, from: r.from, to: r.to, name: r.name }
        : null,
  );
  const stops = list(body?.stops, MAX_STOPS)?.map(
    (s): SavedStop | null =>
      typeof s?.stop === 'string' &&
      /^\d{1,9}$/.test(s.stop) &&
      list(s.buses, 50)?.every((bus) => typeof bus === 'string' && bus.length <= 10) &&
      typeof s.name === 'string' &&
      s.name.length <= MAX_STOP_NAME &&
      number(s.after)
        ? { stop: s.stop, buses: s.buses, name: s.name, after: s.after }
        : null,
  );
  if (!routes || !stops || !number(body.last)) return null;
  if (routes.includes(null) || stops.includes(null)) return null;
  return { routes: routes as SavedRoute[], stops: stops as SavedStop[], last: body.last };
}

export class Friends {
  private readonly answers: Answers;

  constructor(
    key: () => string | undefined,
    kept: Kept,
    later: (work: Promise<unknown>) => void,
    shared: Reads,
    private readonly feeds: BusFeeds,
    pace: Pace,
    /** Whether this is the secret of the link that is open now. */
    private readonly opens: (secret: string) => Promise<boolean>,
  ) {
    const allowance = new Allowance();
    const wmata = () => new FriendWmata(key(), pace, allowance);
    const own = keptFor(kept);
    this.answers = new Answers(
      new Board(wmata, own, later, shared, true),
      new Buses(wmata, own, later, feeds, pace, allowance),
      feeds,
    );
  }

  /**
   * The link's secret comes in a header, never in an address. No other site's page can send that header, so a request
   * needs no origin, which an app does not have.
   */
  async answer(request: Request, now: number): Promise<Response> {
    if (!(await this.opens(request.headers.get('x-friend') ?? ''))) return fail('link_ended', 403);
    const url = new URL(request.url);
    let body: any = {};
    if (request.method === 'POST') {
      const text = await request.text();
      try {
        body = text.length <= MAX_BODY ? JSON.parse(text) : null;
      } catch {
        body = null;
      }
      if (!body) return fail('bad_request', 400);
    }
    return orUnanswered(this.look(`${request.method} ${url.pathname.replace('/api/friend', '')}`, url, body, now));
  }

  private async look(action: string, url: URL, body: any, now: number): Promise<Response> {
    switch (action) {
      case 'GET /stations':
        return this.answers.stations(now);
      case 'GET /way':
        return this.answers.way(url, now);
      case 'GET /bus/stops':
        return this.answers.corners(now);
      case 'GET /bus/corner':
        return this.answers.corner(url, [], now);
    }
    const save = { 'POST /routes': this.saveRoute, 'POST /bus/saved': this.saveStop }[action];
    if (!save && action !== 'POST /board') return fail('not_found', 404);
    const trips = tripsFrom(body.saved);
    if (!trips) return fail('bad_request', 400);
    if (save) return save.call(this, body, trips, now);
    return this.answers.trips(trips, number(body.live) ? { id: body.live, turned: body.turned === true } : undefined, now);
  }

  /** The phone's routes with this one among them, for the phone to keep. */
  private async saveRoute(body: any, { routes, last }: Trips & { last: number }, now: number): Promise<Response> {
    const { board } = this.answers;
    const network = await board.network(now);
    const route = newRoute(body, routes, network);
    if (typeof route === 'string') return fail(route, 400);
    const { from, to, name, saved } = route;
    if (saved) saved.name = name ?? saved.name;
    else routes.push({ id: ++last, from, to, name });
    // Names go along, so the list still reads on the phone when nothing can be reached.
    const named = routes.map((r) => ({ ...r, fromName: network.name(r.from), toName: network.name(r.to) }));
    return json({ routes: named, last });
  }

  /** The phone's stops with this one among them, for the phone to keep. Saving a saved stop again leaves its place. */
  private async saveStop(body: any, { stops, last }: Trips & { last: number }, now: number): Promise<Response> {
    const stop = newStop(body, stops, (await this.feeds.stops(now)).byId);
    if (typeof stop === 'string') return fail(stop, 400);
    const saved = stops.find((s) => s.stop === stop.stop);
    if (saved) Object.assign(saved, stop);
    else stops.push({ ...stop, after: last });
    return json({ stops });
  }
}

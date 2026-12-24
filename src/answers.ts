// The answers about trains and buses, and what may be saved: the same for the owner and for friends. Whose routes and
// stops they are is the caller's to say, so nothing here reads any that are stored.
import type { Board, SavedRoute } from './board';
import type { Buses, BusFeeds, SavedStop } from './buses';
import type { Network } from './routes';
import { WmataError } from './wmata';

export interface Trips {
  routes: SavedRoute[];
  stops: SavedStop[];
}

export const MAX_ROUTES = 20;
export const MAX_STOPS = 20;
export const MAX_NAME = 40;
export const MAX_STOP_NAME = 18;
/** Bounds the timetables one request may read. */
const MAX_SIDES = 20;

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
export const fail = (error: string, status: number) => json({ error }, status);
/** WMATA did not answer, with whatever else was read `beside` that. */
const unanswered = ({ reason }: WmataError, beside: object = {}) =>
  json({ error: reason, ...beside }, reason === 'unavailable' ? 502 : 503);

/** The answer, or the plain failure to say when WMATA gave none. */
export const orUnanswered = (answer: Promise<Response>) =>
  answer.catch((error) => {
    if (error instanceof WmataError) return unanswered(error);
    throw error;
  });

/** The route to save, or what is wrong with it. `saved` is the same route saved before, which a name only renames. */
export function newRoute(body: any, routes: SavedRoute[], network: Network) {
  const { from, to } = body;
  if (typeof from !== 'string' || typeof to !== 'string' || !network.station(from) || !network.station(to))
    return 'unknown_station';
  if (network.place(from) === network.place(to)) return 'same_station';
  if (!network.legs(from, to)) return 'no_way';
  if (body.name !== undefined && typeof body.name !== 'string') return 'bad_request';
  const name: string | null = body.name?.trim() || null;
  if (name && name.length > MAX_NAME) return 'long_name';
  const saved = routes.find((r) => r.from === from && r.to === to);
  if (!saved && routes.length >= MAX_ROUTES) return 'too_many_routes';
  return { from, to, name, saved };
}

/** The stop to save, or what is wrong with it. */
export function newStop(body: any, stops: SavedStop[], known: Awaited<ReturnType<BusFeeds['stops']>>['byId']) {
  const { stop, buses } = body;
  const found = typeof stop === 'string' ? known.get(stop) : undefined;
  if (!found) return 'unknown_stop';
  if (!Array.isArray(buses) || !buses.length || !buses.every((bus) => found.routes.includes(bus))) return 'unknown_bus';
  const name: string = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > MAX_STOP_NAME) return 'bad_name';
  if (stops.length >= MAX_STOPS && !stops.some((s) => s.stop === stop)) return 'too_many_stops';
  return { stop: stop as string, buses: [...new Set<string>(buses)], name };
}

export class Answers {
  constructor(
    readonly board: Board,
    readonly buses: Buses,
    private readonly feeds: BusFeeds,
  ) {}

  async stations(now: number): Promise<Response> {
    return json({ stations: await this.board.stationList(now) });
  }

  async way(url: URL, now: number): Promise<Response> {
    const [from, to] = ['from', 'to'].map((end) => url.searchParams.get(end) ?? '') as [string, string];
    const way = await this.board.way(from, to, now);
    return way ? json(way) : fail('no_way', 404);
  }

  async corners(now: number): Promise<Response> {
    return json({ corners: (await this.feeds.stops(now)).corners });
  }

  async corner(url: URL, saved: SavedStop[], now: number): Promise<Response> {
    const ids = [...new Set((url.searchParams.get('stops') ?? '').split(','))];
    const { byId } = await this.feeds.stops(now);
    if (ids.length > MAX_SIDES || !ids.every((id) => byId.has(id))) return fail('unknown_stop', 400);
    return json(await this.buses.sides(ids, saved.map((s) => s.stop), now));
  }

  /**
   * Trains and buses, read beside each other. Each can fail only for itself: buses say so in their own part, and
   * when the trains fail the answer is that failure with the buses beside it. `open` is the route whose own screen is
   * showing: that shows no buses, so looking at one reads none.
   */
  async trips({ routes, stops }: Trips, open: { id: number; turned: boolean } | undefined, now: number): Promise<Response> {
    if (open) return json(await this.board.board(routes, now, open));
    const rail = this.board.board(routes, now);
    const buses = this.buses.board(stops, now, rail);
    const trains = await rail.catch((error) => {
      if (error instanceof WmataError) return error;
      throw error;
    });
    const read = Date.now();
    const bus = await buses;
    if (trains instanceof WmataError) return unanswered(trains, { buses: bus });
    // The trains kept ageing while the buses were awaited.
    return json({ ...trains, ageSeconds: trains.ageSeconds + Math.round((Date.now() - read) / 1000), buses: bus });
  }
}

// Intent: the user's ask to share the app with a friend, as its accepted specification sets it out: whoever has the
// owner's private link sees the same live times for trips that stay on their own phone and come with each request.
// Nothing of the owner's is read or changed for them, nothing of theirs is stored, and no cookie is set. The server
// keeps only the link's hash, an ended link stops at the next request, the limits are the owner's, one read serves
// owner and friends, and friends' reads are capped, also while WMATA fails, so that they cannot use up the owner's.
// From the check that found faults passing every test: fare reads are among the capped ones, a second saved stop
// joins the first, and a friend can turn a route around.
// The stations, stops and times are made up.
import { abortAllDurableObjects, env, runInDurableObject, SELF } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_LIFE, type Env } from '../src/store';
import stations from './fixtures/stations.json';
import { madeUpWmata } from './recorded';

const ORIGIN = 'https://metro.example';
const TOKEN = 'ab'.repeat(32);
/** 12:00:00 in Washington. */
const NOON = Date.parse('2026-12-23T12:00:00-05:00');
const TRAINS = '/StationPrediction.svc/json/GetPrediction/All';
const FEED = '/gtfs/bus-gtfsrt-tripupdates.pb';
const SCHEDULE = '/Bus.svc/json/jStopSchedule';
const FARE = '/Rail.svc/json/jSrcStationToDstStationInfo';
const OWNER_TABLES = ['routes', 'stops', 'sessions', 'passkeys', 'passkey_uses', 'challenges', 'used_codes'];

const bindings = env as unknown as Env;
const store = () => bindings.STORE.get(bindings.STORE.idFromName('owner'));
const sql = (query: string, ...values: unknown[]) =>
  runInDurableObject(store(), (_, state) => state.storage.sql.exec(query, ...(values as string[])).toArray());
const sha256 = async (text: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

let asked: URL[];
const reads = (path: string) => asked.filter((url) => url.pathname === path).length;

const send = async (path: string, method: string, body: unknown, headers: Record<string, string>) => {
  const response = await SELF.fetch(`${ORIGIN}/api/${path}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers,
  });
  return { status: response.status, body: (await response.json()) as any, cookie: response.headers.get('set-cookie') };
};
const owner = (path: string, method = 'GET', body?: unknown) =>
  send(path, method, body, { origin: ORIGIN, cookie: `__Host-session=${TOKEN}` });
/** As the friend's page asks: the link's secret in a header, and no cookie. */
const friend = (secret: string, path: string, body?: unknown) =>
  send(`friend/${path}`, body === undefined ? 'GET' : 'POST', body, { 'x-friend': secret });
const share = async (): Promise<string> => (await owner('share', 'POST', {})).body.secret;

const NOTHING = { routes: [], stops: [], last: 0 };
const ROUTE = { id: 1, from: 'A01', to: 'C15', name: null };
const STOP = { stop: '9000001', buses: ['D50'], name: 'Home', after: 1 };
const TRIPS = { routes: [ROUTE], stops: [STOP], last: 1 };
const codes = stations.Stations.map((s) => s.Code);
/** Every address a friend's page uses, each asked for something that has an answer. */
const EVERY: [string, unknown?][] = [
  ['stations'],
  ['way?from=A01&to=C15'],
  ['bus/stops'],
  ['bus/corner?stops=9000001,9000002'],
  ['routes', { saved: NOTHING, from: 'A01', to: 'C15' }],
  ['bus/saved', { saved: NOTHING, stop: '9000001', buses: ['D50'], name: 'Home' }],
  ['board', { saved: TRIPS }],
  ['board', { saved: TRIPS, live: 1, turned: true }],
];

beforeEach(async () => {
  asked = [];
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOON);
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    asked.push(new URL(url));
    return madeUpWmata(url, init);
  });
  // Starting the object again makes the tables a test took away.
  await abortAllDurableObjects();
  const hash = await sha256(TOKEN);
  await runInDurableObject(store(), (_, state) => {
    for (const table of [...OWNER_TABLES, 'kept', 'friend_link']) state.storage.sql.exec(`DELETE FROM ${table}`);
    state.storage.sql.exec('INSERT INTO sessions (hash, expires) VALUES (?, ?)', hash, NOON + SESSION_LIFE);
  });
  await abortAllDurableObjects();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the friend link', () => {
  it('is stored only as its hash, and the owner is told no more than that again', async () => {
    const secret = await share();
    expect(secret).toMatch(/^[\w-]{43}$/);
    expect(await sql('SELECT hash FROM friend_link')).toEqual([{ hash: await sha256(secret) }]);
    expect((await owner('share')).body).toEqual({ link: await sha256(secret) });
  });

  it('stops at the next request once the owner ends it or makes another, and leaves the owner signed in', async () => {
    const first = await share();
    expect((await friend(first, 'board', { saved: TRIPS })).status).toBe(200);
    const second = await share();
    expect(await friend(first, 'board', { saved: TRIPS })).toMatchObject({ status: 403, body: { error: 'link_ended' } });
    expect((await friend(second, 'board', { saved: TRIPS })).status).toBe(200);
    expect((await owner('share', 'DELETE')).body).toEqual({ link: null });
    for (const [path, body] of EVERY)
      expect(await friend(second, path, body), path).toMatchObject({ status: 403, body: { error: 'link_ended' } });
    expect((await owner('board')).status).toBe(200);
  });

  it('is needed at every friend address, where the owner’s sign-in does not stand in for it', async () => {
    await share();
    const cookie = `__Host-session=${TOKEN}`;
    for (const [path, body] of EVERY)
      for (const headers of [{ cookie }, { cookie, 'x-friend': 'A'.repeat(43) }] as Record<string, string>[])
        expect((await send(`friend/${path}`, body ? 'POST' : 'GET', body, headers)).status, path).toBe(403);
    expect(asked).toEqual([]);
  });
});

describe('what is the owner’s', () => {
  it('is never read for a friend: each address answers with the owner’s tables gone', async () => {
    const secret = await share();
    await runInDurableObject(store(), (_, state) => {
      for (const table of OWNER_TABLES) state.storage.sql.exec(`DROP TABLE ${table}`);
    });
    // The cookie is what would make a look at the sign-ins read their table.
    const headers = { 'x-friend': secret, cookie: `__Host-session=${TOKEN}` };
    for (const [path, body] of EVERY) {
      const answer = await send(`friend/${path}`, body ? 'POST' : 'GET', body, headers);
      expect([path, answer.status, answer.cookie]).toEqual([path, 200, null]);
    }
  });

  it('opens to no request with the link’s secret', async () => {
    const secret = await share();
    for (const [path, method] of [
      ['board', 'GET'],
      ['routes', 'GET'],
      ['routes/1', 'DELETE'],
      ['bus/saved', 'GET'],
      ['bus/saved/9000001', 'DELETE'],
      ['auth/devices', 'GET'],
      ['share', 'GET'],
      ['share', 'POST'],
      ['share', 'DELETE'],
    ] as const)
      expect((await send(path, method, method === 'POST' ? {} : undefined, { 'x-friend': secret, origin: ORIGIN })).status, path).toBe(401);
  });

  it('is left as it was by a friend’s looks and saves, which store nothing of their own', async () => {
    const secret = await share();
    await owner('routes', 'POST', { from: 'A01', to: 'B35' });
    await owner('bus/saved', 'POST', { stop: '9000002', buses: ['D50'], name: 'Work' });
    await owner('board');
    const everything = async () => {
      const rows: Record<string, unknown> = {};
      for (const table of [...OWNER_TABLES, 'friend_link']) rows[table] = await sql(`SELECT * FROM ${table}`);
      return { ...rows, kept: await sql('SELECT key, at FROM kept ORDER BY key') };
    };
    const before = await everything();
    // The owner's own fare and timetable are among them, so a friend's look that drops or replaces them shows.
    expect((before.kept as { key: string }[]).map((row) => row.key)).toEqual([
      'bus-stops',
      'bus-times:9000002:2026-12-23',
      'lines',
      'stations',
      'travel:A01:B35',
    ]);
    for (const [path, body] of EVERY) await friend(secret, path, body);
    expect(await everything()).toEqual(before);
  });
});

describe('a friend’s trips', () => {
  it('get the answer the owner gets for the same trips', async () => {
    const secret = await share();
    await owner('routes', 'POST', { from: 'A01', to: 'C15' });
    await owner('bus/saved', 'POST', { stop: '9000005', buses: ['D70', 'D74'], name: 'Home' });
    const { routes } = (await owner('routes')).body;
    const { stops } = (await owner('bus/saved')).body;
    const saved = { routes: routes.map(({ id, from, to, name }: any) => ({ id, from, to, name })), stops, last: routes[0].id };
    const mine = (await owner('board')).body;
    expect(mine.routes[0].trains.length).toBeGreaterThan(0);
    expect(mine.buses.stops[0].arrivals.length).toBeGreaterThan(0);
    // Without the time and fare, which the list does not show: a friend's are read for the route that is open.
    const listed = (await friend(secret, 'board', { saved })).body;
    expect(listed).toEqual({ ...mine, routes: mine.routes.map((route: any) => ({ ...route, travel: null })) });
    const { id } = routes[0];
    expect((await friend(secret, 'board', { saved, live: id })).body).toEqual((await owner(`board?live=${id}`)).body);
    const turned = (await friend(secret, 'board', { saved, live: id, turned: true })).body;
    expect(turned).toEqual((await owner(`board?live=${id}&turned`)).body);
  });

  it('come back with the saved one among them, for the phone to keep', async () => {
    const secret = await share();
    const first = (await friend(secret, 'routes', { saved: NOTHING, from: 'A01', to: 'C15' })).body;
    expect(first).toEqual({
      routes: [{ ...ROUTE, fromName: 'Fennel Hill', toName: expect.any(String) }],
      last: 1,
    });
    // Route 7 was deleted on the phone, and its number is not given out again.
    const second = (await friend(secret, 'routes', { saved: { ...first, stops: [], last: 7 }, from: 'A01', to: 'B35', name: 'Gym' })).body;
    expect(second).toMatchObject({ routes: [{ id: 1 }, { id: 8, from: 'A01', to: 'B35', name: 'Gym' }], last: 8 });
    const renamed = (await friend(secret, 'routes', { saved: { ...second, stops: [] }, from: 'A01', to: 'C15', name: 'Work' })).body;
    expect(renamed).toMatchObject({ routes: [{ id: 1, name: 'Work' }, { id: 8 }], last: 8 });

    const stop = { stop: '9000001', buses: ['D50'], name: 'Home' };
    const { stops } = (await friend(secret, 'bus/saved', { saved: { ...renamed, stops: [] }, ...stop })).body;
    expect(stops).toEqual([{ ...stop, after: 8 }]);
    const changed = await friend(secret, 'bus/saved', { saved: { routes: [], stops, last: 9 }, ...stop, buses: ['D5X'] });
    expect(changed.body.stops).toEqual([{ ...stop, buses: ['D5X'], after: 8 }]);
    const work = { stop: '9000002', buses: ['D50'], name: 'Work' };
    const both = await friend(secret, 'bus/saved', { saved: { routes: [], stops: changed.body.stops, last: 9 }, ...work });
    expect(both.body.stops).toEqual([...changed.body.stops, { ...work, after: 9 }]);
  });

  const routes = codes.slice(0, 20).map((from, i) => ({ id: i + 1, from, to: codes[i + 30], name: null }));
  const stops = Array.from({ length: 20 }, (_, i) => ({ stop: String(9000100 + i), buses: ['C99'], name: 'Stop', after: 0 }));
  it.each<[string, string, object, string]>([
    ['a 21st route', 'routes', { saved: { ...NOTHING, routes }, from: 'A01', to: 'C15' }, 'too_many_routes'],
    ['a 21st stop', 'bus/saved', { saved: { ...NOTHING, stops }, stop: '9000001', buses: ['D50'], name: 'x' }, 'too_many_stops'],
    ['a name over 40 characters', 'routes', { saved: NOTHING, from: 'A01', to: 'C15', name: 'n'.repeat(41) }, 'long_name'],
    ['a bus that does not stop there', 'bus/saved', { saved: NOTHING, stop: '9000002', buses: ['D5X'], name: 'x' }, 'unknown_bus'],
    ['a look at 21 routes', 'board', { saved: { ...NOTHING, routes: [...routes, { ...ROUTE, id: 21 }] } }, 'bad_request'],
    ['a look at 21 stops', 'board', { saved: { ...NOTHING, stops: [...stops, STOP] } }, 'bad_request'],
    ['a look at no station', 'board', { saved: { ...NOTHING, routes: [{ ...ROUTE, to: '../x' }] } }, 'bad_request'],
    ['a request too long to be trips', 'board', { saved: TRIPS, more: 'x'.repeat(20_000) }, 'bad_request'],
  ])('are held to the owner’s limits: %s is refused', async (_, path, body, error) => {
    expect(await friend(await share(), path, body)).toMatchObject({ status: 400, body: { error } });
  });
});

describe('reading WMATA', () => {
  it('reads the trains, the alerts and the live buses once for the owner and a friend', async () => {
    const secret = await share();
    await owner('routes', 'POST', { from: 'A01', to: 'B35' });
    await owner('bus/saved', 'POST', { stop: '9000002', buses: ['D50'], name: 'Work' });
    asked = [];
    await Promise.all([owner('board'), friend(secret, 'board', { saved: TRIPS })]);
    for (const path of [TRAINS, '/Incidents.svc/json/Incidents', '/Incidents.svc/json/ElevatorIncidents', FEED])
      expect([path, reads(path)]).toEqual([path, 1]);
  });

  it('is not asked more often for friends’ looks while it fails, with its lists missing or a day old', { timeout: 30_000 }, async () => {
    const secret = await share();
    const answering = globalThis.fetch;
    let down = true;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const reply = await answering(url, init);
      return down ? new Response('down', { status: 503 }) : reply;
    });
    /** How often each address was read, without fares, which friends' allowance counts. */
    const looks = async (times: number) => {
      asked = [];
      for (let i = 0; i < times; i++) for (const [path, body] of EVERY) await friend(secret, path, body);
      const paths = asked.map((url) => url.pathname).filter((path) => ![FARE, SCHEDULE].includes(path));
      return Object.fromEntries([...new Set(paths)].sort().map((path) => [path, reads(path)]));
    };
    const lists = { '/Bus.svc/json/jStops': 1, '/Rail.svc/json/jStations': 1, '/TrainPositions/StandardRoutes': 1 };
    const live = {
      '/Incidents.svc/json/ElevatorIncidents': 1,
      '/Incidents.svc/json/Incidents': 1,
      [TRAINS]: 1,
      '/gtfs/rail-gtfsrt-tripupdates.pb': 1,
      [FEED]: 1,
    };
    // Without the stations there is no telling which trains to show, so those are not read.
    expect(await looks(5)).toEqual({ ...lists, [FEED]: 1 });

    down = false;
    vi.setSystemTime(NOON + 60_000);
    expect(await looks(5)).toEqual({ ...lists, ...live });

    down = true;
    vi.setSystemTime(NOON + 86_460_000);
    expect(await looks(5)).toEqual({ ...lists, ...live });

    down = false;
    vi.setSystemTime(NOON + 86_460_000 + 25_000);
    expect((await friend(secret, 'board', { saved: TRIPS })).body.routes[0].trains.length).toBeGreaterThan(0);
  });

  it('runs out for friends and never for the owner, who does not wait behind them', { timeout: 30_000 }, async () => {
    const secret = await share();
    await owner('bus/saved', 'POST', { stop: '9000002', buses: ['D50'], name: 'Work' });
    // Just after midnight two days' timetables count, so one look at 20 stops asks for all that friends may.
    vi.setSystemTime(Date.parse('2026-12-24T00:05:00-05:00'));
    const looking = friend(secret, `bus/corner?stops=${Array.from({ length: 20 }, (_, i) => 9000100 + i)}`);
    await vi.waitFor(() => expect(reads(SCHEDULE)).toBeGreaterThan(1));
    expect((await owner('board')).body.buses.stops[0].direction).toBe('North');
    expect(reads(SCHEDULE)).toBeLessThan(30);
    expect((await looking).status).toBe(200);
    await vi.waitFor(() => expect(reads(SCHEDULE)).toBe(42), 5_000);

    const spent = reads(SCHEDULE) + reads(FARE);
    const stops = Array.from({ length: 9 }, (_, i) => ({ ...STOP, stop: String(9000001 + i) }));
    const board = await friend(secret, 'board', { saved: { ...TRIPS, stops } });
    // What everyone shares still answers.
    expect(board.status).toBe(200);
    expect(board.body.routes[0].trains.length).toBeGreaterThan(0);
    await friend(secret, 'board', { saved: { ...TRIPS, stops }, live: 1 });
    // Of these 19 reads only those that came back meanwhile are made, one in five seconds.
    expect(reads(SCHEDULE) + reads(FARE) - spent).toBeLessThan(5);

    // Each open route not looked at before asks for its fare.
    const fares = reads(FARE);
    for (const to of codes.slice(20, 30))
      await friend(secret, 'board', { saved: { ...NOTHING, routes: [{ ...ROUTE, to }], last: 1 }, live: 1 });
    expect(reads(FARE) - fares).toBeLessThan(5);

    await owner('bus/saved', 'POST', { stop: '9000001', buses: ['D50'], name: 'Home' });
    expect((await owner('board')).body.buses.stops[1].direction).toBe('South');
  });
});

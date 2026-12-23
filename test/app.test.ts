// Intent: the ask that saved routes show their next trains, delays and elevator outages,
// that a stranger gets no page data, that a sign-in lasts at least 30 days, that a missing key
// shows its own message, and that the key never reaches the browser.
import { abortAllDurableObjects, env, runInDurableObject, SELF } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_LIFE, type Env } from '../src/store';
import { madeUpWmata } from './recorded';

const ORIGIN = 'https://metro.example';
const TOKEN = 'ab'.repeat(32);
const bindings = env as unknown as Env;
const store = () => bindings.STORE.get(bindings.STORE.idFromName('owner'));

async function signIn() {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(TOKEN));
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  await runInDurableObject(store(), (_, state) => {
    state.storage.sql.exec('INSERT OR REPLACE INTO sessions VALUES (?, ?)', hash, Date.now() + SESSION_LIFE);
  });
}

const call = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) =>
  SELF.fetch(`${ORIGIN}/api/${path}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { origin: ORIGIN, cookie: `__Host-session=${TOKEN}`, ...headers },
  });

beforeEach(async () => {
  vi.stubGlobal('fetch', madeUpWmata);
  // The store outlives each test, in storage and in memory.
  await runInDurableObject(store(), (_, state) => {
    state.storage.sql.exec('DELETE FROM routes; DELETE FROM sessions; DELETE FROM kept;');
  });
  await abortAllDurableObjects();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a stranger', () => {
  it.each([
    ['GET', 'routes'],
    ['GET', 'stations'],
    ['GET', 'board'],
    ['POST', 'routes'],
    ['DELETE', 'routes/1'],
    ['GET', 'bus/stops'],
    ['GET', 'bus/corner?stops=9000001'],
    ['GET', 'bus/saved'],
    ['POST', 'bus/saved'],
    ['DELETE', 'bus/saved/9000001'],
  ])('is refused %s %s', async (method, path) => {
    const response = await call(path, method, method === 'POST' ? { from: 'A03', to: 'B03' } : undefined, { cookie: '' });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'signed_out' });
  });

  it('cannot create a passkey without the setup code', async () => {
    const response = await call('auth/register/options', 'POST', { code: 'GUESS' }, { cookie: '' });
    expect(response.status).toBe(403);
  });
});

it('refuses a write sent from another site', async () => {
  await signIn();
  const response = await call('routes', 'POST', { from: 'A03', to: 'B03' }, { origin: 'https://other.example' });
  expect(response.status).toBe(403);
});

describe('a signed-in session', () => {
  it('still works 31 days later, and ends once unused past its life', async () => {
    await signIn();
    const start = Date.now();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(start + 31 * 86_400_000);
    const later = await call('routes');
    expect(later.status).toBe(200);
    expect(later.headers.get('set-cookie')).toContain('Max-Age=7776000; HttpOnly; Secure');
    vi.setSystemTime(start + 31 * 86_400_000 + SESSION_LIFE + 1);
    expect((await call('routes')).status).toBe(401);
  });

  it('ends on sign out', async () => {
    await signIn();
    expect((await call('auth/logout', 'POST', {})).status).toBe(200);
    expect((await call('routes')).status).toBe(401);
  });
});

describe('saved routes', () => {
  beforeEach(signIn);

  const board = async () => (await (await call('board')).json()) as any;

  it('show only trains going the right way, with that line’s delays', async () => {
    await call('routes', 'POST', { from: 'A03', to: 'B03' });
    const { routes } = await board();
    expect(routes).toHaveLength(1);
    expect(routes[0]).toMatchObject({ from: 'Prairie Fields', to: 'Nimbus Hill', changes: [] });
    expect(routes[0].trains.map((t: any) => [t.destination, t.min, t.sure])).toEqual([
      ['Oak Gate', '14', true],
      ['Oak Gate', '25', true],
      ['Oak Gate', '46', true],
    ]);
    expect(routes[0].delays).toEqual([]);
  });

  it('read an abbreviated sign that has no station code', async () => {
    await call('routes', 'POST', { from: 'B03', to: 'A03' });
    const { routes } = await board();
    expect(routes[0].trains.map((t: any) => [t.destination, t.min, t.sure])).toEqual([
      ['Yarrow Cmmns', '5', true],
      ['Yarrow Cmmns', '25', true],
      ['Yarrow Cmmns', '40', true],
    ]);
  });

  it('show a change of train, line alerts and the elevator out at the change', async () => {
    await call('routes', 'POST', { from: 'A03', to: 'F04' });
    const [route] = (await board()).routes;
    expect(route.changes).toEqual(['Cedar Row']);
    expect(route.outages).toEqual([
      expect.objectContaining({ station: 'Cedar Row', location: 'Elevator between street and platform to Amber Landing' }),
    ]);
    expect(route.delays.map((d: any) => d.lines)).toEqual([['GR', 'YL']]);
  });

  it('are deleted on request', async () => {
    const saved = (await (await call('routes', 'POST', { from: 'A03', to: 'B03' })).json()) as any;
    await call(`routes/${saved.routes[0].id}`, 'DELETE');
    expect(await (await call('routes')).json()).toEqual({ routes: [] });
  });

  it('refuse one physical station as both ends', async () => {
    const response = await call('routes', 'POST', { from: 'A01', to: 'C01' });
    expect(await response.json()).toEqual({ error: 'same_station' });
  });

  it('never carry the Metro key to the browser', async () => {
    await call('routes', 'POST', { from: 'A03', to: 'B03' });
    for (const path of ['routes', 'stations', 'board', 'auth/status'])
      expect(await (await call(path)).text()).not.toContain('test-metro-key');
  });

  it('say the key is missing while the routes stay listed', async () => {
    await call('routes', 'POST', { from: 'A03', to: 'B03' });
    // Past every earlier read, so the train times have to be asked for again.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 2 * 86_400_000);
    await runInDurableObject(store(), async (instance) => {
      const environment = (instance as unknown as { env: Env }).env;
      const key = environment.WMATA_API_KEY;
      environment.WMATA_API_KEY = undefined;
      try {
        const headers = { cookie: `__Host-session=${TOKEN}` };
        const missing = await instance.fetch(new Request(`${ORIGIN}/api/board`, { headers }));
        expect(await missing.json()).toEqual({ error: 'missing_key' });
        const listed = await instance.fetch(new Request(`${ORIGIN}/api/routes`, { headers }));
        expect(((await listed.json()) as any).routes).toHaveLength(1);
      } finally {
        environment.WMATA_API_KEY = key;
      }
    });
  });

  it('start or end at Linden Junction, which the line lists leave out', async () => {
    expect((await call('routes', 'POST', { from: 'C11', to: 'C07' })).status).toBe(200);
    const [route] = (await board()).routes;
    expect(route.trains.map((t: any) => [t.destination, t.min])).toEqual([
      ['Aspen Pnt', '2'],
      ['Aspen Pnt', '12'],
      ['Bramble Hill', '14'],
    ]);
  });

  // Every Yellow train north in the test data ends at Aspen Pnt, and every Blue train toward downtown at Bramble Hill.
  it.each([
    ['Fennel Hill', 'C01', [['BL', 'Bramble Hill', '19']]],
    ['Pine Common', 'E04', [['YL', 'Aspen Pnt', '7'], ['YL', 'Aspen Pnt', '17']]],
  ])('list trains that end before %s, marked, when none goes all the way', async (end, code, expected) => {
    await call('routes', 'POST', { from: 'C10', to: code });
    const [route] = (await board()).routes;
    expect(route.trains.map((t: any) => [t.line, t.destination, t.min])).toEqual(expected);
    expect(route.trains.map((t: any) => t.endsBefore)).toEqual(expected.map(() => end));
  });

  it('leave out trains that end early while another goes all the way', async () => {
    await call('routes', 'POST', { from: 'B01', to: 'E02' });
    const [route] = (await board()).routes;
    expect(route.trains.map((t: any) => [t.line, t.destination, t.min, t.endsBefore])).toEqual([['GR', 'Opal Terrace', '14', null]]);
  });

  // From a check of the live feed: routes from the end of a line showed each time twice, because WMATA can
  // list one train waiting there under both platforms. Two trains that share a minute must both stay wherever
  // the rows tell them apart.
  it('show a train once where a line ends, though it is listed for both platforms', async () => {
    await call('routes', 'POST', { from: 'K08', to: 'C01' });
    const [route] = (await board()).routes;
    expect(route.trains.map((t: any) => [t.line, t.destination, t.min])).toEqual([['OR', 'Glimmer Commons', '4']]);
  });

  it.each([
    ['at one platform where a line ends', 'K08', [['1', '8'], ['1', '8']]],
    ['of different lengths where a line ends', 'K08', [['1', '6'], ['2', '8']]],
    ['on two tracks where the line runs on', 'K07', [['1', '8'], ['2', '8']]],
  ])('show both trains that share a minute %s', async (_, from, trains) => {
    await call('routes', 'POST', { from, to: 'C01' });
    vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
      url.includes('/GetPrediction/')
        ? Promise.resolve(
            Response.json({
              Trains: trains.map(([Group, Car]) => ({
                LocationCode: from, Line: 'OR', DestinationName: 'Glimmer Commons', DestinationCode: 'D13', Min: '4', Car, Group,
              })),
            }),
          )
        : madeUpWmata(url, init),
    );
    const [route] = (await board()).routes;
    expect(route.trains.map((t: any) => [t.min, t.cars])).toEqual(trains.map(([, cars]) => ['4', cars]));
  });

  // The test data holds no Silver train to Rowan Commons at Glimmer Commons and no alert for Silver alone; both are written here.
  it('show the alerts of a train’s line even where its line list stops short of the route', async () => {
    await call('routes', 'POST', { from: 'D13', to: 'C01' });
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      if (url.includes('/GetPrediction/'))
        return Promise.resolve(
          Response.json({
            Trains: [{ LocationCode: 'D13', Line: 'SV', DestinationName: 'Rowan Commons', DestinationCode: 'N12', Min: '5', Car: '8' }],
          }),
        );
      if (url.endsWith('/Incidents'))
        return Promise.resolve(Response.json({ Incidents: [{ Description: 'Silver trains delayed.', LinesAffected: 'SV;' }] }));
      return madeUpWmata(url, init);
    });
    const [route] = (await board()).routes;
    expect(route.delays).toEqual([{ lines: ['SV'], description: 'Silver trains delayed.' }]);
  });

  it.each([
    ['/Incidents', 'delays', 'outages'],
    ['/ElevatorIncidents', 'outages', 'delays'],
  ])('keep the trains when only %s fails, and say what is unread', async (feed, unread, read) => {
    await call('routes', 'POST', { from: 'A03', to: 'B03' });
    vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
      url.endsWith(feed) ? Promise.resolve(new Response('', { status: 500 })) : madeUpWmata(url, init),
    );
    const [route] = (await board()).routes;
    expect(route.trains).toHaveLength(3);
    expect(route[unread]).toBeNull();
    expect(route[read]).toBeInstanceOf(Array);
  });

  it('use kept station, line and travel answers after memory is cleared, even old ones', async () => {
    await call('routes', 'POST', { from: 'A01', to: 'C15' });
    await abortAllDurableObjects();
    const asked: string[] = [];
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      asked.push(new URL(url).pathname);
      return madeUpWmata(url, init);
    });
    expect((await board()).routes[0].travel).toEqual({ minutes: 27, peakFare: 5.25, offPeakFare: 2.75 });
    expect(asked.filter((path) => /jStations|StandardRoutes|DstStationInfo/.test(path))).toEqual([]);

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 2 * 86_400_000);
    await signIn();
    vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
      /jStations|StandardRoutes|DstStationInfo/.test(url)
        ? Promise.resolve(new Response('', { status: 500 }))
        : madeUpWmata(url, init),
    );
    const [route] = (await board()).routes;
    expect([route.from, route.travel.minutes]).toEqual(['Fennel Hill', 27]);
    expect(route.trains.length).toBeGreaterThan(0);
  });

  it('do not hold the trains for a slow travel time', async () => {
    await call('routes', 'POST', { from: 'A03', to: 'B03' });
    await runInDurableObject(store(), (_, state) => {
      state.storage.sql.exec("DELETE FROM kept WHERE key LIKE 'travel:%'");
    });
    await abortAllDurableObjects();
    let answer = () => {};
    const slow = new Promise<Response>((resolve) => {
      answer = () => resolve(Response.json({ StationToStationInfos: [] }));
    });
    vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
      url.includes('DstStationInfo') ? slow : madeUpWmata(url, init),
    );
    const [route] = (await board()).routes;
    expect([route.trains.length, route.travel]).toEqual([3, null]);
    answer();
  });

  it('count the wait for a slow feed in the age of the data', async () => {
    await call('routes', 'POST', { from: 'A03', to: 'B03' });
    await abortAllDurableObjects();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      if (url.endsWith('/Incidents')) vi.setSystemTime(Date.now() + 10_000);
      return madeUpWmata(url, init);
    });
    expect((await board()).ageSeconds).toBe(10);
  });
});

// Intent: the ask to remove the stored rides and their timer, and nothing else.
it('drops what the ride version stored, keeping sign-in and saved routes', async () => {
  await signIn();
  await call('routes', 'POST', { from: 'A03', to: 'B03' });
  await runInDurableObject(store(), async (_, state) => {
    // The ride version's tables, with a ride still running and its timer set.
    state.storage.sql.exec(`
      CREATE TABLE rides (id INTEGER PRIMARY KEY AUTOINCREMENT, status TEXT NOT NULL);
      CREATE TABLE readings (ride INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (ride, at)) WITHOUT ROWID;
      INSERT INTO rides (status) VALUES ('running');
      INSERT INTO readings VALUES (1, 1);
      INSERT OR REPLACE INTO passkeys VALUES ('owner-passkey', x'01', 0);
    `);
    await state.storage.setAlarm(Date.now() + 60_000);
  });
  await abortAllDurableObjects();

  expect(((await (await call('routes')).json()) as any).routes).toHaveLength(1);
  await runInDurableObject(store(), async (_, state) => {
    const rows = (sql: string) => state.storage.sql.exec(sql).toArray();
    expect(rows("SELECT name FROM sqlite_master WHERE name IN ('rides', 'readings')")).toEqual([]);
    expect(rows('SELECT id FROM passkeys')).toEqual([{ id: 'owner-passkey' }]);
    expect(await state.storage.getAlarm()).toBeNull();
    state.storage.sql.exec('DELETE FROM passkeys');
  });
});

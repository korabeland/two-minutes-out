// Intent: the user's ask for bus information as the bus screens' specification sets it out: any Metrobus stop can
// be found, saved with chosen buses (at most 20, apart from the routes), changed and removed; the answer gives live
// bus times with destinations, the timetable's times where no bus is live; one read of the live feed serves 20
// seconds and none is made while nobody looks; no past buses or looked-at stops are stored; buses fail alone.
// A bus that ends its trip at the stop is left out, as nobody can board it; one that may go on is never hidden.
// Nothing goes missing unsaid: a chosen bus of which none is live, buses while the trains cannot be read, and
// whether an empty next bus means that none is due or that the live times or the timetable were not read.
// The stops, times and buses are made up.
import { abortAllDurableObjects, env, runInDurableObject, SELF } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recase, stopName } from '../src/bus-names';
import { corners } from '../src/buses';
import { SPACING, WAIT } from '../src/reads';
import { SESSION_LIFE, type Env } from '../src/store';
import { busFeed, type Arrival } from './bus-data';
import stations from './fixtures/stations.json';
import { madeUpWmata } from './recorded';

const ORIGIN = 'https://metro.example';
const TOKEN = 'ab'.repeat(32);
const FEED = '/gtfs/bus-gtfsrt-tripupdates.pb';
const SCHEDULE = '/Bus.svc/json/jStopSchedule';
/** 12:00:00 in Washington. */
const NOON = Date.parse('2026-12-23T12:00:00-05:00');
const SECOND = NOON / 1000;
const bindings = env as unknown as Env;
const store = () => bindings.STORE.get(bindings.STORE.idFromName('owner'));

let arrivals: Arrival[];
let broken: string[];
let delisted: string[];
let asked: URL[];
/** Refused once each, as WMATA refuses a request over its 10 a second. */
let refused: string[];
/** Answered half a second late. */
let slow: string[];
/** How a reply that is no answer arrives, for the paths in `broken`. */
let fault: 'fail' | 'hang' | 'cut off' | 'foreign';
const reads = (path: string) => asked.filter((url) => url.pathname === path).length;

async function wmata(url: string, init?: RequestInit) {
  const address = new URL(url);
  asked.push(address);
  const once = refused.indexOf(address.pathname);
  if (once >= 0) {
    refused.splice(once, 1);
    return new Response('over the rate limit', { status: 429 });
  }
  if (slow.includes(address.pathname)) await new Promise((done) => setTimeout(done, 500));
  const reply = async () =>
    address.pathname === FEED
      ? new Response(busFeed(Math.floor(Date.now() / 1000), arrivals))
      : madeUpWmata(url, init);
  if (broken.includes(address.pathname)) {
    if (fault === 'fail') return new Response('down', { status: 500 });
    if (fault === 'hang') return new Promise<Response>(() => {});
    if (fault === 'foreign') return new Response('<html>Sign in to this network</html>');
    return new Response((await (await reply()).arrayBuffer()).slice(0, -5));
  }
  const response = await reply();
  if (address.pathname !== '/Bus.svc/json/jStops') return response;
  const body = (await response.json()) as { Stops: { StopID: string }[] };
  return Response.json({ Stops: body.Stops.filter((s) => !delisted.includes(s.StopID)) });
}

const call = async (path: string, method = 'GET', body?: unknown) => {
  const response = await SELF.fetch(`${ORIGIN}/api/${path}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { origin: ORIGIN, cookie: `__Host-session=${TOKEN}` },
  });
  return { status: response.status, body: (await response.json()) as any };
};
const save = (stop: string, buses: string[], name = 'Home') => call('bus/saved', 'POST', { stop, buses, name });
const buses = async () => (await call('board')).body.buses;
const storedKeys = () =>
  runInDurableObject(store(), (_, state) =>
    state.storage.sql
      .exec<{ key: string }>("SELECT key FROM kept WHERE key LIKE 'bus%' ORDER BY key")
      .toArray()
      .map((row) => row.key),
  );
const at = (ms: number) => vi.setSystemTime(ms);
/** As many routes as can be saved, written directly: each one saved over the API reads WMATA. */
const fillRoutes = () =>
  runInDurableObject(store(), (_, state) => {
    const codes = stations.Stations.map((s) => s.Code);
    for (let i = 0; i < 20; i++)
      state.storage.sql.exec(
        "INSERT INTO routes (from_code, to_code, from_name, to_name) VALUES (?, ?, 'a', 'b')",
        codes[i]!,
        codes[i + 30]!,
      );
  });

beforeEach(async () => {
  arrivals = [];
  broken = [];
  delisted = [];
  asked = [];
  refused = [];
  slow = [];
  fault = 'fail';
  vi.useFakeTimers({ toFake: ['Date'] });
  at(NOON);
  vi.stubGlobal('fetch', wmata);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(TOKEN));
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  await runInDurableObject(store(), (_, state) => {
    state.storage.sql.exec('DELETE FROM routes; DELETE FROM stops; DELETE FROM sessions; DELETE FROM kept;');
    state.storage.sql.exec('INSERT INTO sessions (hash, expires) VALUES (?, ?)', hash, NOON + SESSION_LIFE);
  });
  await abortAllDurableObjects();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('names', () => {
  it.each([
    ['14TH ST NW+PARK RD NW', '14th St and Park Rd NW'],
    ['14 St NW+Park Rd NE', '14 St NW and Park Rd NE'],
    ['Cloud Ave+#3636', '3636 Cloud Ave'],
    ['Silver Spring+Bay 114', 'Silver Spring, Bay 114'],
    ['CLOUD STATION + BUS BAY B', 'Cloud Station, Bay B'],
    ['Cloud Center Bus Bay 221 (Upper Level)', 'Cloud Center, Bay 221 (Upper Level)'],
    ['Cloud Bay Rd+Bay Harbor Dr', 'Cloud Bay Rd and Bay Harbor Dr'],
    ['MASSACHUSSETTS AVE NW+18TH ST NW', 'Massachusetts Ave and 18th St NW'],
    ['Massachu setts Ave+Dupont Cir', 'Massachusetts Ave and Dupont Cir'],
  ])('tidies the stop %s', (raw, name) => {
    expect(stopName(raw).name).toBe(name);
  });

  it.each([
    ["L'ENFANT PLAZA", "L'Enfant Plaza"],
    ['LEDROIT PARK', 'LeDroit Park'],
    ['MCPHERSON SQ', 'McPherson Sq'],
    ['ICC P+R', 'ICC P+R'],
    ['FEDERAL TRIANGLE', 'Federal Triangle'],
  ])('writes the destination %s in ordinary case', (raw, name) => {
    expect(recase(raw)).toBe(name);
  });
});

describe('finding a stop', () => {
  it('lists every stop once, the two sides of a corner together', async () => {
    const { corners } = (await call('bus/stops')).body;
    expect(corners).toHaveLength(26);
    expect(corners[0]).toEqual([
      '14th St and Park Rd NW',
      [
        ['9000001', ['D50', 'D5X']],
        ['9000002', ['D50']],
      ],
    ]);
    expect(corners).toContainEqual(['3636 Cloud Ave', [['9000003', ['C99']]]]);
    await call('bus/stops');
    expect(reads('/Bus.svc/json/jStops')).toBe(1);
  });

  it('lists two spellings of one corner once', () => {
    const list = corners([
      { id: '2', name: 'Cloud Av+Rain St NW', routes: ['D50'] },
      { id: '1', name: 'Cloud Av NW+Rain St NW', routes: ['D5X'] },
    ]);
    expect(list).toEqual([['Cloud Av and Rain St NW', [['1', ['D5X']], ['2', ['D50']]]]]);
  });

  it('tells each side of a corner apart, and stores nothing about the stops looked at', async () => {
    arrivals = [
      { stop: '9000001', route: 'D5X', direction: 1, start: '12:10:00', at: SECOND + 5 * 60 },
      { stop: '9000002', route: 'D50', direction: 0, start: '11:50:00', at: SECOND + 7 * 60 },
    ];
    const { unread, sides } = (await call('bus/corner?stops=9000001,9000002,9000003')).body;
    expect(unread).toBeNull();
    expect(sides).toEqual([
      {
        stop: '9000001',
        corner: '14th St and Park Rd NW',
        direction: 'South',
        timetable: true,
        buses: [
          { bus: 'D50', destinations: ["L'Enfant Plaza", 'LeDroit Park', 'Archives'], ends: false, next: null },
          {
            bus: 'D5X',
            destinations: ['McPherson Sq'],
            ends: false,
            next: { bus: 'D5X', destination: 'McPherson Sq', at: SECOND + 5 * 60, min: 5 },
          },
        ],
      },
      {
        stop: '9000002',
        corner: '14th St and Park Rd NW',
        direction: 'North',
        timetable: true,
        buses: [
          {
            bus: 'D50',
            destinations: ['Petworth'],
            ends: false,
            next: { bus: 'D50', destination: 'Petworth', at: SECOND + 7 * 60, min: 7 },
          },
        ],
      },
      {
        stop: '9000003',
        corner: '3636 Cloud Ave',
        direction: null,
        timetable: true,
        buses: [{ bus: 'C99', destinations: [], ends: false, next: null }],
      },
    ]);
    expect(await storedKeys()).toEqual(['bus-stops']);
    expect((await call('bus/corner?stops=1234567')).status).toBe(400);
  });

  it('says of a corner’s sides what could not be read, so an empty next bus is not taken for no bus', async () => {
    broken = [FEED];
    expect((await call('bus/corner?stops=9000001')).body).toMatchObject({
      unread: 'unavailable',
      sides: [{ timetable: true, buses: [{ next: null }, { next: null }] }],
    });
    broken = [SCHEDULE];
    at(NOON + 20_000);
    arrivals = [{ stop: '9000002', route: 'D50', direction: 0, start: '11:50:00', at: SECOND + 7 * 60 }];
    expect((await call('bus/corner?stops=9000002')).body).toMatchObject({
      unread: null,
      sides: [{ timetable: false, buses: [{ bus: 'D50', destinations: [], ends: false, next: { min: 6 } }] }],
    });
  });

  it('marks a bus whose every trip ends at the stop', async () => {
    const { sides } = (await call('bus/corner?stops=9000007,9000008,9000004')).body;
    expect(sides.map((side: any) => side.buses.map((b: any) => [b.bus, b.ends]))).toEqual([
      [['M20', true]],
      [
        ['M20', false],
        ['M22', true],
        // Without a trip today nothing says that it ends here.
        ['M24', false],
      ],
      [
        ['C10', false],
        ['C12', false],
      ],
    ]);
    await save('9000008', ['M22', 'M24']);
    expect((await buses()).stops[0].quiet).toEqual([
      { bus: 'M22', next: null, ends: true },
      { bus: 'M24', next: null, ends: false },
    ]);
  });
});

describe('saved stops', () => {
  it('are saved, changed in place and removed with their timetable', async () => {
    await save('9000001', ['D50']);
    await save('9000002', ['D50'], 'Work');
    const changed = await save('9000001', ['D50', 'D5X'], 'Park Rd');
    expect(changed.body.stops).toEqual([
      { stop: '9000001', buses: ['D50', 'D5X'], name: 'Park Rd', after: 0 },
      { stop: '9000002', buses: ['D50'], name: 'Work', after: 0 },
    ]);
    await buses();
    expect(await storedKeys()).toContain('bus-times:9000001:2026-12-23');

    const left = await call('bus/saved/9000001', 'DELETE');
    expect(left.body.stops).toEqual([{ stop: '9000002', buses: ['D50'], name: 'Work', after: 0 }]);
    expect(await storedKeys()).toEqual(['bus-stops', 'bus-times:9000002:2026-12-23']);

    // A stop removed while its timetable is still on the way keeps none.
    await call('bus/saved/9000002', 'DELETE');
    await save('9000001', ['D50']);
    slow = [SCHEDULE];
    const before = reads(SCHEDULE);
    const looking = buses();
    await vi.waitFor(() => expect(reads(SCHEDULE)).toBeGreaterThan(before));
    await call('bus/saved/9000001', 'DELETE');
    await looking;
    expect(await storedKeys()).toEqual(['bus-stops']);
  });

  it('keeps each stop behind the routes saved before it', async () => {
    await call('routes', 'POST', { from: 'A01', to: 'C15' });
    const { routes } = (await call('routes')).body;
    await call(`routes/${routes[0].id}`, 'DELETE');
    const { stops } = (await save('9000001', ['D50'])).body;
    expect(stops[0].after).toBe(routes[0].id);
  });

  it('takes 20 stops apart from the 20 routes, and still changes one of them', async () => {
    await fillRoutes();
    const { routes } = (await call('routes')).body;
    for (let i = 0; i < 20; i++) expect((await save(String(9000100 + i), ['C99'])).status).toBe(200);
    expect(await save('9000001', ['D50'])).toEqual({ status: 400, body: { error: 'too_many_stops' } });
    expect((await save('9000100', ['C99'], 'Renamed')).status).toBe(200);
    expect((await call('bus/saved')).body.stops).toHaveLength(20);
    expect(routes).toHaveLength(20);
    expect((await call('routes')).body.routes).toEqual(routes);
  });

  it.each([
    ['a stop WMATA does not list', '1234567', ['D50'], 'Home', 'unknown_stop'],
    ['a bus that does not stop there', '9000002', ['D5X'], 'Home', 'unknown_bus'],
    ['no bus', '9000001', [], 'Home', 'unknown_bus'],
    ['a name over 18 characters', '9000001', ['D50'], 'Nineteen characters', 'bad_name'],
    ['an empty name', '9000001', ['D50'], '  ', 'bad_name'],
  ])('refuses %s', async (_, stop, chosen, name, error) => {
    expect(await save(stop, chosen, name)).toEqual({ status: 400, body: { error } });
  });
});

describe('the bus times', () => {
  it('give the chosen buses due within 90 minutes, each with the destination of its own trip', async () => {
    await save('9000001', ['D50']);
    arrivals = [
      { stop: '9000001', route: 'D50', start: '12:00:00', at: SECOND + 9 * 60 + 59 },
      { stop: '9000001', route: 'D50', start: '11:45:00', at: SECOND + 3 * 60 },
      // A trip the timetable lacks is headed where this bus usually goes.
      { stop: '9000001', route: 'D50', start: '12:07:00', at: SECOND + 20 * 60 },
      // The live feed counts past 24 where the timetable's date has moved on.
      { stop: '9000001', route: 'D50', start: '24:10:00', at: SECOND + 90 * 60 },
      { stop: '9000001', route: 'D50', start: '12:15:00', at: SECOND + 90 * 60 + 1 },
      { stop: '9000001', route: 'D50', start: '12:15:00', at: SECOND - 1 },
      { stop: '9000001', route: 'D50', start: '12:15:00', at: SECOND + 60, skipped: true },
      { stop: '9000001', route: 'D50', start: '12:15:00', at: SECOND + 60, cancelled: true },
      { stop: '9000001', route: 'D50', start: '12:15:00', at: SECOND + 60, noVehicle: true },
      { stop: '9000001', route: 'D5X', start: '12:10:00', at: SECOND + 60 },
      { stop: '9000002', route: 'D50', start: '12:15:00', at: SECOND + 60 },
    ];
    const [stop] = (await buses()).stops;
    expect(stop).toMatchObject({ name: 'Home', corner: '14th St and Park Rd NW', direction: 'South', listed: true });
    expect(stop.arrivals).toEqual([
      { bus: 'D50', destination: "L'Enfant Plaza", at: SECOND + 3 * 60, min: 3 },
      { bus: 'D50', destination: 'Archives', at: SECOND + 9 * 60 + 59, min: 9 },
      { bus: 'D50', destination: "L'Enfant Plaza", at: SECOND + 20 * 60, min: 20 },
      { bus: 'D50', destination: 'LeDroit Park', at: SECOND + 90 * 60, min: 90 },
    ]);
    expect(stop.timetable).toBeNull();
  });

  it('give the timetable’s coming times where no bus is live, without the trips that will not call', async () => {
    await save('9000001', ['D50']);
    arrivals = [{ stop: '9000001', route: 'D50', start: '12:00:00', skipped: true, noVehicle: true }];
    const [stop] = (await buses()).stops;
    expect(stop.arrivals).toEqual([]);
    expect(stop.timetable.map((t: any) => [t.destination, t.min])).toEqual([
      ["L'Enfant Plaza", 6],
      ["L'Enfant Plaza", 36],
      ["L'Enfant Plaza", 51],
      ['LeDroit Park', 730],
    ]);
  });

  it('name each chosen bus of which none is live beside those that are, with its next timetable time', async () => {
    await save('9000001', ['D50', 'D5X']);
    const D50 = (min: number): Arrival => ({ stop: '9000001', route: 'D50', start: '12:00:00', at: SECOND + min * 60 });
    arrivals = [D50(3)];
    const [stop] = (await buses()).stops;
    const next = { bus: 'D5X', destination: 'McPherson Sq', at: SECOND + 28 * 60, min: 28 };
    expect(stop.arrivals).toMatchObject([{ bus: 'D50' }]);
    expect(stop.quiet).toEqual([{ bus: 'D5X', next, ends: false }]);
    expect(stop.timetable).toEqual([next]);

    // Behind six others a live bus is still named, and so it is not said to be missing.
    at(NOON + 20_000);
    arrivals = [...[3, 6, 9, 12, 15, 18, 21].map(D50), { stop: '9000001', route: 'D5X', start: '12:10:00', at: SECOND + 28 * 60 }];
    const [later] = (await buses()).stops;
    expect(later.arrivals.map((a: any) => a.bus)).toEqual([...Array(6).fill('D50'), 'D5X']);
    expect(later).toMatchObject({ quiet: [], timetable: null });
  });

  it('leave out a bus that ends its trip here, and keep every bus that may go on', async () => {
    await save('9000004', ['C10', 'C12']);
    const bus = (route: string, direction: number, start: string, min: number, rest: Partial<Arrival> = {}): Arrival => ({
      stop: '9000004',
      route,
      direction,
      start: `${start}:00`,
      at: SECOND + min * 60,
      ...rest,
    });
    arrivals = [
      bus('C10', 0, '11:20', 2, { last: true }),
      // Trips the timetable lacks: every C10 it lists in this direction ends here.
      ...[3, 4, 6, 7, 8].map((min) => bus('C10', 0, `11:2${min}`, min, { last: true })),
      // A loop's first call can be boarded and its last cannot.
      bus('C12', 0, '11:55', 5, { again: SECOND + 22 * 60 }),
      bus('C10', 1, '12:10', 10),
      // The timetable ends this trip here, but the live feed has it going on.
      bus('C10', 0, '11:35', 17),
      // The feed looks no further ahead than these stops.
      bus('C12', 0, '12:25', 35, { last: true }),
      bus('C10', 1, '12:40', 40, { last: true }),
      // A trip the timetable lacks, of a bus that both ends and goes on here.
      bus('C12', 0, '12:33', 43, { last: true }),
    ];
    const [stop] = (await buses()).stops;
    expect(stop.arrivals.map((a: any) => [a.bus, a.destination, a.min])).toEqual([
      ['C12', 'Orchard Loop', 5],
      ['C10', 'Harbor Point', 10],
      ['C10', null, 17],
      ['C12', 'Orchard Loop', 35],
      ['C10', 'Harbor Point', 40],
      ['C12', 'Orchard Loop', 43],
    ]);

    // With the loop's first call gone by, the feed lists only its last.
    at(NOON + 20_000);
    arrivals = [bus('C12', 0, '11:55', 22, { last: true }), bus('C10', 1, '12:25', 25)];
    expect((await buses()).stops[0].arrivals).toMatchObject([{ bus: 'C10', min: 24 }]);
  });

  it('name only the buses that go on from here, by the timetable and at the stop’s corner', async () => {
    await save('9000004', ['C10', 'C12']);
    arrivals = [{ stop: '9000004', route: 'C10', direction: 0, start: '11:20:00', at: SECOND + 120, last: true }];
    const [stop] = (await buses()).stops;
    expect(stop).toMatchObject({ arrivals: [], direction: 'South' });
    expect(stop.timetable.map((t: any) => [t.bus, t.destination, t.min])).toEqual([
      ['C12', 'Orchard Loop', 5],
      ['C10', 'Harbor Point', 10],
      ['C10', 'Harbor Point', 25],
      ['C12', 'Orchard Loop', 35],
      ['C10', 'Harbor Point', 40],
    ]);
    expect((await call('bus/corner?stops=9000004')).body.sides).toMatchObject([
      {
        direction: 'South',
        buses: [
          { bus: 'C10', destinations: ['Harbor Point'], next: null },
          { bus: 'C12', destinations: ['Orchard Loop'], next: null },
        ],
      },
    ]);
  });

  it('keep every live bus while the timetable cannot be read, as nothing then says which end here', async () => {
    await save('9000004', ['C10']);
    broken = [SCHEDULE];
    arrivals = [{ stop: '9000004', route: 'C10', direction: 0, start: '11:20:00', at: SECOND + 120, last: true }];
    expect((await buses()).stops[0].arrivals).toMatchObject([{ bus: 'C10', destination: null, min: 2 }]);
  });

  it('find last night’s buses after midnight', async () => {
    at(Date.parse('2026-12-24T00:05:00-05:00'));
    await save('9000001', ['D50']);
    const [stop] = (await buses()).stops;
    expect(stop.timetable[0]).toMatchObject({ destination: 'LeDroit Park', min: 5 });
    expect(await storedKeys()).toEqual(['bus-stops', 'bus-times:9000001:2026-12-23', 'bus-times:9000001:2026-12-24']);
    at(Date.parse('2026-12-25T12:00:00-05:00'));
    await buses();
    expect(await storedKeys()).toEqual(['bus-stops', 'bus-times:9000001:2026-12-25']);
  });

  it('say a stop WMATA has stopped listing is no longer listed', async () => {
    await save('9000001', ['D50']);
    delisted = ['9000001'];
    await runInDurableObject(store(), (_, state) => {
      state.storage.sql.exec("DELETE FROM kept WHERE key = 'bus-stops'");
    });
    await abortAllDurableObjects();
    const [stop] = (await buses()).stops;
    expect(stop).toMatchObject({ name: 'Home', listed: false, arrivals: [], timetable: null });
  });
});

describe('reading WMATA', () => {
  it('reads the live feed once in 20 seconds, and each timetable once a day', async () => {
    await save('9000001', ['D50']);
    await save('9000002', ['D50']);
    await Promise.all([buses(), buses(), buses()]);
    at(NOON + 19_999);
    await buses();
    expect(reads(FEED)).toBe(1);
    at(NOON + 20_000);
    await buses();
    expect(reads(FEED)).toBe(2);
    await abortAllDurableObjects();
    await buses();
    expect(reads(SCHEDULE)).toBe(2);
  });

  it('keeps the fullest page load within the free plan’s 50 outside requests, and reads the rest next time', async () => {
    // 20 routes with their own travel times, 20 stops, nothing kept, and two timetable days: after midnight.
    // The gap between timetable reads passes at once: in real time the 40 here take most of the test's 5 seconds.
    const wait = setTimeout;
    let gaps = 0;
    vi.stubGlobal('setTimeout', (done: () => void, ms: number) => {
      if (ms !== SPACING) return wait(done, ms);
      gaps += ms;
      return wait(done, 0);
    });
    at(Date.parse('2026-12-24T00:05:00-05:00'));
    for (let i = 0; i < 20; i++) await save(String(9000100 + i), ['C99']);
    await fillRoutes();
    await runInDurableObject(store(), (_, state) => state.storage.sql.exec('DELETE FROM kept'));
    await abortAllDurableObjects();
    asked = [];
    expect((await call('board')).status).toBe(200);
    expect(asked.length).toBeLessThanOrEqual(50);
    expect(reads('/Rail.svc/json/jSrcStationToDstStationInfo')).toBe(20);
    expect(reads(SCHEDULE)).toBe(20);
    at(Date.parse('2026-12-24T00:05:20-05:00'));
    gaps = 0;
    const { stops } = await buses();
    // At the real gap, this look's reads still have to come in while the page waits for them.
    expect(gaps).toBeLessThan(WAIT);
    expect(reads(SCHEDULE)).toBe(40);
    expect(stops.every((s: any) => s.timetable)).toBe(true);
  });

  it('asks again for a timetable refused as one request too many, so the first answer has its destinations', async () => {
    await save('9000001', ['D50']);
    arrivals = [{ stop: '9000001', route: 'D50', direction: 1, start: '11:40:00', at: SECOND + 300 }];
    await runInDurableObject(store(), (_, state) => state.storage.sql.exec("DELETE FROM kept WHERE key LIKE 'bus-times:%'"));
    await abortAllDurableObjects();
    refused = [SCHEDULE];
    const first = await buses();
    expect(first.stops[0].arrivals[0].destination).toBeTruthy();
  });

  it('asks for no timetable until the trains have been read, so they cannot use up its allowance', async () => {
    await call('routes', 'POST', { from: 'A01', to: 'B35' });
    await save('9000001', ['D50']);
    await runInDurableObject(store(), (_, state) => state.storage.sql.exec('DELETE FROM kept'));
    await abortAllDurableObjects();
    asked = [];
    await buses();
    const paths = asked.map((url) => url.pathname);
    const lastTrainRead = paths.map((path) => /bus/i.test(path)).lastIndexOf(false);
    expect(reads(SCHEDULE)).toBe(1);
    expect(paths.indexOf(SCHEDULE)).toBeGreaterThan(lastTrainRead);
  });

  it('reads nothing about buses for a route’s own screen', async () => {
    await call('routes', 'POST', { from: 'A01', to: 'C15' });
    await save('9000001', ['D50']);
    const { routes } = (await call('routes')).body;
    asked = [];
    expect((await call(`board?live=${routes[0].id}`)).body.buses).toBeUndefined();
    expect(asked.filter((url) => /bus/i.test(url.pathname))).toEqual([]);
  });

  it('reads no bus feed for a board without saved stops', async () => {
    await call('routes', 'POST', { from: 'A01', to: 'C15' });
    expect(await buses()).toEqual({ ageSeconds: null, unread: null, stops: [] });
    expect(asked.filter((url) => /bus/i.test(url.pathname))).toEqual([]);
  });

  it('keeps the trains and the last bus times when the live feed stops answering', async () => {
    await call('routes', 'POST', { from: 'A01', to: 'C15' });
    await save('9000001', ['D50']);
    arrivals = [{ stop: '9000001', route: 'D50', start: '12:00:00', at: SECOND + 10 * 60 }];
    expect((await buses()).unread).toBeNull();

    broken = [FEED];
    at(NOON + 60_000);
    const { status, body } = await call('board');
    expect(status).toBe(200);
    expect(body.routes[0].trains.length).toBeGreaterThan(0);
    expect(body.buses).toMatchObject({ unread: 'unavailable', ageSeconds: 60 });
    expect(body.buses.stops[0].arrivals[0]).toMatchObject({ min: 9 });
  });

  it('keeps the bus times when the trains cannot be read', async () => {
    await call('routes', 'POST', { from: 'A01', to: 'C15' });
    await save('9000001', ['D50']);
    await call('board');
    broken = asked.map((url) => url.pathname).filter((path) => path.startsWith('/StationPrediction'));
    expect(broken).not.toEqual([]);
    at(NOON + 60_000);
    arrivals = [{ stop: '9000001', route: 'D50', start: '12:00:00', at: SECOND + 10 * 60 }];
    expect(await call('board')).toMatchObject({
      status: 502,
      body: { error: 'unavailable', buses: { unread: null, stops: [{ name: 'Home', arrivals: [{ bus: 'D50', min: 9 }] }] } },
    });
  });

  it('still gives the live times when only the stop list cannot be read', async () => {
    await save('9000001', ['D50']);
    await runInDurableObject(store(), (_, state) => {
      state.storage.sql.exec("DELETE FROM kept WHERE key = 'bus-stops'");
    });
    await abortAllDurableObjects();
    broken = ['/Bus.svc/json/jStops'];
    arrivals = [{ stop: '9000001', route: 'D50', start: '12:00:00', at: SECOND + 10 * 60 }];
    const { unread, stops } = await buses();
    expect(unread).toBeNull();
    expect(stops[0]).toMatchObject({ listed: true, corner: null, arrivals: [{ bus: 'D50', min: 10 }] });
  });

  it.each([
    ['fail', 'fails'],
    ['hang', 'never arrives'],
    ['cut off', 'is cut off'],
    ['foreign', 'is not WMATA’s'],
  ] as const)('answers with trains when a bus reply is no answer (%s: it %s), then tries again', { timeout: 15_000 }, async (how, _) => {
    fault = how;
    arrivals = [{ stop: '9000001', route: 'D50', start: '12:00:00', at: SECOND + 10 * 60 }];
    await call('routes', 'POST', { from: 'A01', to: 'C15' });
    await save('9000001', ['D50']);
    await runInDurableObject(store(), (_, state) => {
      state.storage.sql.exec("DELETE FROM kept WHERE key LIKE 'bus%'");
    });
    await abortAllDurableObjects();
    broken = [FEED, SCHEDULE, '/Bus.svc/json/jStops'];
    const { status, body } = await call('board');
    expect(status).toBe(200);
    expect(body.routes[0].trains.length).toBeGreaterThan(0);
    expect(body.buses).toMatchObject({ unread: 'unavailable', ageSeconds: null });
    expect(body.buses.stops[0]).toMatchObject({ listed: true, arrivals: [], timetable: null });

    broken = [];
    at(NOON + 20_000);
    expect((await buses()).stops[0].arrivals).toMatchObject([{ destination: 'Archives', min: 9 }]);
  });
});

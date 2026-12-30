// Intent: the ask that saved routes show their next trains, delays and elevator outages,
// that a stranger gets no page data, that a sign-in lasts at least 30 days, that a missing key
// shows its own message, and that the key never reaches the browser. From the map design: a route has
// the owner's own name, its stations in riding order, and on its own screen the trains that are moving.
// From the ask to end a lost phone's sign-in: its passkey and every sign-in that may be its own go, the
// device that asks stays, and a sign-in from before this was built can be ended as well. From the iPhone app's
// plan: it reads the server's own reply, so a change of that format must not pass unnoticed. It signs in with a fresh
// passkey check and a code that works once, for about 60 seconds, for the app that asked and at no other address, and is
// stored hashed; Settings lists it as the iPhone app, and removing it or its passkey ends it.
// From the check that found faults passing every test: use renews a sign-in, a passkey is refused without proof of a
// face or fingerprint, the soonest train comes first with a boarding one ahead of all, a sign that cannot be read is
// marked, and the map gives a train its dot only where one of WMATA's trips can be that train.
import { abortAllDurableObjects, env, runInDurableObject, SELF } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import sample from '../ios/Tests/board.json';
import { SESSION_LIFE, type Env } from '../src/store';
import { madeUpWmata } from './recorded';
import { tripFeed } from './trips';

const ORIGIN = 'https://metro.example';
const TOKEN = 'ab'.repeat(32);
const bindings = env as unknown as Env;
const store = () => bindings.STORE.get(bindings.STORE.idFromName('owner'));

const sha256 = async (text: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
/** Signs a device in as every version of the app has: only a sign-in since passkeys were recorded names one. */
async function signIn(token = TOKEN, passkey?: string) {
  const hash = [...(await sha256(token))].map((b) => b.toString(16).padStart(2, '0')).join('');
  await runInDurableObject(store(), (_, state) => {
    state.storage.sql.exec('INSERT OR REPLACE INTO sessions (hash, expires) VALUES (?, ?)', hash, Date.now() + SESSION_LIFE);
    if (passkey) state.storage.sql.exec('UPDATE sessions SET passkey = ? WHERE hash = ?', passkey, hash);
  });
}

const call = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) =>
  SELF.fetch(`${ORIGIN}/api/${path}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { origin: ORIGIN, cookie: `__Host-session=${TOKEN}`, ...headers },
  });

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const keep = (id: string, key = new Uint8Array(1)) =>
  runInDurableObject(store(), (_, state) => void state.storage.sql.exec('INSERT INTO passkeys VALUES (?, ?, 0)', id, key));
/**
 * Makes a passkey, and gives what a device sends with it, to any address, with more beside it. `flags` is what the
 * device says it checked: 0x05 is someone present whose face or fingerprint it verified, 0x01 only someone present.
 */
async function makePasskey(id: string, flags = 0x05) {
  const pair = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair;
  const raw = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
  // The public key as a passkey carries it: an Ed25519 key in COSE.
  await keep(id, new Uint8Array([0xa4, 1, 1, 3, 0x27, 0x20, 6, 0x21, 0x58, 0x20, ...raw]));
  return async (path: string, more: object = {}) => {
    const { challenge } = (await (await call('auth/login/options', 'POST', {}, { cookie: '' })).json()) as any;
    const client = new TextEncoder().encode(JSON.stringify({ type: 'webauthn.get', challenge, origin: ORIGIN }));
    // The site, then what was checked, then a counter that stays 0, as Apple's does.
    const authenticator = new Uint8Array([...(await sha256(new URL(ORIGIN).hostname)), flags, 0, 0, 0, 0]);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', client));
    const signature = await crypto.subtle.sign('Ed25519', pair.privateKey, new Uint8Array([...authenticator, ...digest]));
    const response = {
      clientDataJSON: base64url(client),
      authenticatorData: base64url(authenticator),
      signature: base64url(new Uint8Array(signature)),
    };
    return call(path, 'POST', { response: { id, rawId: id, type: 'public-key', clientExtensionResults: {}, response }, ...more }, { cookie: '' });
  };
}

beforeEach(async () => {
  vi.stubGlobal('fetch', madeUpWmata);
  // The store outlives each test, in storage and in memory.
  await runInDurableObject(store(), (_, state) => {
    state.storage.sql.exec('DELETE FROM routes; DELETE FROM sessions; DELETE FROM kept; DELETE FROM passkeys; DELETE FROM app_codes;');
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
    ['GET', 'share'],
    ['POST', 'share'],
    ['DELETE', 'share'],
    ['GET', 'auth/devices'],
    ['DELETE', `auth/devices/${'0'.repeat(64)}`],
    ['DELETE', 'auth/passkeys/owner-passkey'],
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

it('lets no passkey in without proof of a face or fingerprint', async () => {
  const unverified = await makePasskey('mine', 0x01);
  const reply = await unverified('auth/login/verify');
  expect([reply.status, reply.headers.get('set-cookie')]).toEqual([400, null]);
});

describe('a signed-in session', () => {
  it('lasts past its first 90 days while it is used, and ends once unused past its life', async () => {
    await signIn();
    const start = Date.now();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(start + 31 * 86_400_000);
    const later = await call('routes');
    expect(later.status).toBe(200);
    expect(later.headers.get('set-cookie')).toContain('Max-Age=7776000; HttpOnly; Secure');
    vi.setSystemTime(start + 100 * 86_400_000);
    expect((await call('routes')).status).toBe(200);
    vi.setSystemTime(start + 100 * 86_400_000 + SESSION_LIFE + 1);
    expect((await call('routes')).status).toBe(401);
  });

  it('ends on sign out', async () => {
    await signIn();
    expect((await call('auth/logout', 'POST', {})).status).toBe(200);
    expect((await call('routes')).status).toBe(401);
  });
});

describe('a lost phone', () => {
  const [PHONE, OLD, TABLET] = ['01', '02', '03'].map((byte) => byte.repeat(32)) as [string, string, string];
  const as = (token: string, path: string) => call(path, 'GET', undefined, { cookie: `__Host-session=${token}` });

  it('loses its passkey and every sign-in that may have used it, and no other device does', async () => {
    await keep('lost');
    await keep('mine');
    await signIn(TOKEN, 'mine');
    await signIn(TABLET, 'mine');
    await signIn(PHONE, 'lost');
    await signIn(OLD);
    const left = (await (await call('auth/passkeys/lost', 'DELETE')).json()) as any;
    expect(left.passkeys.map((passkey: any) => passkey.id)).toEqual(['mine']);
    expect(left.devices.map((device: any) => device.current)).toEqual([true, false]);
    const open = await Promise.all([TOKEN, TABLET, PHONE, OLD].map(async (token) => (await as(token, 'routes')).status));
    expect(open).toEqual([200, 200, 401, 401]);
  });

  it('is not let in by a check of its passkey that was under way when the passkey was removed', async () => {
    await signIn(TOKEN, 'mine');
    const faceId = await makePasskey('lost');
    expect((await faceId('auth/login/verify')).status).toBe(200);

    const verify = crypto.subtle.verify.bind(crypto.subtle);
    const checked = vi.spyOn(crypto.subtle, 'verify').mockImplementation(async (...given) => {
      const right = await verify(...given);
      await call('auth/passkeys/lost', 'DELETE');
      return right;
    });
    const late = await faceId('auth/login/verify');
    checked.mockRestore();
    expect([late.status, await late.json(), late.headers.get('set-cookie')]).toEqual([400, { error: 'unknown_passkey' }, null]);
    expect(((await (await call('auth/devices')).json()) as any).devices).toHaveLength(1);
  });

  // The published app already holds sign-ins in the table as it was before devices were recorded.
  it('signed in before devices were recorded is still listed, and by its name once it is used', async () => {
    await signIn();
    await signIn(PHONE);
    await runInDurableObject(store(), (_, state) => {
      state.storage.sql.exec(`CREATE TABLE earlier (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
        INSERT INTO earlier SELECT hash, expires FROM sessions;
        DROP TABLE sessions;
        ALTER TABLE earlier RENAME TO sessions`);
    });
    await abortAllDurableObjects();
    const names = async () => ((await (await call('auth/devices')).json()) as any).devices.map((device: any) => device.device);
    expect(await names()).toEqual(['Other device', null]);
    await call('routes', 'GET', undefined, {
      cookie: `__Host-session=${PHONE}`,
      'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
    });
    expect(await names()).toEqual(['Other device', 'iPhone']);
  });
});

describe('the iPhone app', () => {
  /** The app's own secret, and what it shows of it beforehand. */
  const VERIFIER = 'the-secret-of-the-app-that-asked-0123456789';
  const challenge = async () => base64url(await sha256(VERIFIER));
  const PHONE = { cookie: '', 'user-agent': 'iPhone app' };
  const trade = (code: string, verifier = VERIFIER, headers: Record<string, string> = {}) =>
    call('auth/iphone/session', 'POST', { code, verifier }, { ...PHONE, ...headers });
  /** Asks for a code as the sign-in page does, and gives the address the page is told to open. */
  const ask = async (faceId: Awaited<ReturnType<typeof makePasskey>>, more: object = {}) =>
    new URL(((await (await faceId('auth/iphone/code', { challenge: await challenge(), ...more })).json()) as any).open);
  const codeIn = (address: URL) => address.searchParams.get('code')!;
  /** The app's own cookie, from the reply that signs it in. */
  const own = (reply: Response) => ({ ...PHONE, cookie: reply.headers.get('set-cookie')!.split(';')[0]! });
  const board = async (headers: Record<string, string>) => (await call('board', 'GET', undefined, headers)).status;

  it('gets a sign-in of its own for a passkey, listed by its name, and loses it when it is removed', async () => {
    await signIn();
    const faceId = await makePasskey('mine');
    const signedIn = await trade(codeIn(await ask(faceId)));
    expect(signedIn.headers.get('set-cookie')).toContain('Max-Age=7776000');
    const app = own(signedIn);
    expect(await board(app)).toBe(200);
    const { devices } = (await (await call('auth/devices')).json()) as any;
    expect(devices.map(({ device, passkey, current }: any) => [device, passkey, current])).toEqual([
      ['Other device', null, true],
      ['iPhone app', 'mine', false],
    ]);
    await call(`auth/devices/${devices[1].id}`, 'DELETE');
    expect(await board(app)).toBe(401);
  });

  it('loses its sign-in, and a code not yet traded, with its passkey', async () => {
    await signIn(TOKEN, 'another');
    const faceId = await makePasskey('mine');
    const app = own(await trade(codeIn(await ask(faceId))));
    const code = codeIn(await ask(faceId));
    expect(await board(app)).toBe(200);
    await call('auth/passkeys/mine', 'DELETE');
    expect(await board(app)).toBe(401);
    const late = await trade(code);
    expect([late.status, late.headers.get('set-cookie')]).toEqual([400, null]);
  });

  it.each([
    ['a second time', async (code: string) => (await trade(code), trade(code))],
    ['with another secret', (code: string) => trade(code, `${VERIFIER}x`)],
    ['with the right secret after a wrong one', async (code: string) => (await trade(code, `${VERIFIER}x`), trade(code))],
    ['with what it was asked for instead of the secret', async (code: string) => trade(code, await challenge())],
    ['by a page of another site', (code: string) => trade(code, VERIFIER, { origin: 'https://other.example' })],
    ['after 61 seconds', (code: string) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(Date.now() + 61_000);
      return trade(code);
    }],
  ])('is refused a code used %s', async (_, misuse) => {
    const refused = await misuse(codeIn(await ask(await makePasskey('mine'))));
    expect([refused.ok, refused.headers.get('set-cookie')]).toEqual([false, null]);
  });

  it('is the only place a code is sent, and the store keeps no code that can be used', async () => {
    const elsewhere = 'https://other.example/';
    const address = await ask(await makePasskey('mine'), { redirect_uri: elsewhere, open: elsewhere, return: elsewhere });
    expect(address.href.split('?')[0]).toBe('com.korabeland.two-minutes-out://signed-in');
    const kept = await runInDurableObject(store(), (_, state) => state.storage.sql.exec('SELECT * FROM app_codes').toArray());
    expect(kept).toHaveLength(1);
    expect(JSON.stringify(kept)).not.toContain(codeIn(address));
  });

  it('gets no code without a passkey, whoever is signed in and whatever setup code is sent', async () => {
    await signIn();
    const asked = await call('auth/iphone/code', 'POST', { challenge: await challenge(), code: 'TEST-CODE' });
    expect(asked.status).toBe(400);
    expect(await asked.json()).toEqual({ error: 'passkey_refused' });
  });
});

describe('saved routes', () => {
  beforeEach(() => signIn());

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
        expect(await missing.json()).toEqual({ error: 'missing_key', buses: { ageSeconds: null, unread: null, stops: [] } });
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
  // list one train waiting there under both platforms. Any other two rows that share a minute can be two trains,
  // even when the rows are alike, so both must stay.
  it('show a train once where a line ends, though it is listed for both platforms', async () => {
    await call('routes', 'POST', { from: 'K08', to: 'C01' });
    const [route] = (await board()).routes;
    expect(route.trains.map((t: any) => [t.line, t.destination, t.min])).toEqual([['OR', 'Glimmer Commons', '4']]);
    // On its own screen the list holds `trains` and the map draws `moving`.
    const { live } = (await (await call(`board?live=${route.id}`)).json()) as any;
    const waiting = live.moving.filter((train: any) => train.calls.some(([at, seconds]: number[]) => at === 0 && seconds! <= 300));
    expect([live.trains.length, waiting.length, live.trips]).toEqual([1, 1, [waiting[0]?.id]]);
  });

  it.each([
    ['at one platform where a line ends', 'K08', [['1', '8'], ['1', '8']]],
    ['of different lengths where a line ends', 'K08', [['1', '6'], ['2', '8']]],
    ['on two tracks where the line runs on', 'K07', [['1', '8'], ['2', '8']]],
    ['at one platform where the line runs on', 'K07', [['1', '8'], ['1', '8']]],
    ['at one platform where the line runs on, one with no length yet', 'K07', [['1', '8'], ['1', null]]],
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
  it('list the soonest train first, a boarding one ahead of all, and mark a sign that cannot be read', async () => {
    await call('routes', 'POST', { from: 'K07', to: 'C01' });
    // Out of order, as nothing in WMATA's feed promises an order.
    vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
      url.includes('/GetPrediction/')
        ? Promise.resolve(
            Response.json({
              Trains: [['9', 'Glimmer Commons', 'D13'], ['3', 'Special', null], ['BRD', 'Glimmer Commons', 'D13']].map(
                ([Min, DestinationName, DestinationCode]) => ({
                  LocationCode: 'K07', Line: 'OR', DestinationName, DestinationCode, Min, Car: '8', Group: '1',
                }),
              ),
            }),
          )
        : madeUpWmata(url, init),
    );
    const [route] = (await board()).routes;
    expect(route.trains.map((t: any) => [t.min, t.sure])).toEqual([['BRD', true], ['3', false], ['9', true]]);
  });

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

  it('carry the name they were given, and take a new one when saved again', async () => {
    await call('routes', 'POST', { from: 'A03', to: 'B03', name: ' Work ' });
    await call('routes', 'POST', { from: 'B03', to: 'A03' });
    const names = async () => (await board()).routes.map((r: any) => r.name);
    expect(await names()).toEqual(['Work', null]);
    await call('routes', 'POST', { from: 'A03', to: 'B03', name: 'Office' });
    await call('routes', 'POST', { from: 'A03', to: 'B03' });
    expect(await names()).toEqual(['Office', null]);
    const long = await call('routes', 'POST', { from: 'A03', to: 'C05', name: 'x'.repeat(41) });
    expect(await long.json()).toEqual({ error: 'long_name' });
  });

  // The published app already holds routes in the table as it was before names.
  it('saved before routes had names are kept', async () => {
    await runInDurableObject(store(), (_, state) => {
      state.storage.sql.exec(`DROP TABLE routes;
        CREATE TABLE routes (id INTEGER PRIMARY KEY AUTOINCREMENT, from_code TEXT NOT NULL, to_code TEXT NOT NULL,
          from_name TEXT NOT NULL, to_name TEXT NOT NULL);
        INSERT INTO routes (from_code, to_code, from_name, to_name) VALUES ('A03', 'B03', 'Prairie Fields', 'Nimbus Hill')`);
    });
    await abortAllDurableObjects();
    await call('routes', 'POST', { from: 'C05', to: 'D08', name: 'Dinner' });
    expect((await board()).routes.map((r: any) => [r.from, r.name])).toEqual([
      ['Prairie Fields', null],
      ['Pebble Circle', 'Dinner'],
    ]);
  });

  it('give the stations of each part of the ride in order', async () => {
    await call('routes', 'POST', { from: 'A03', to: 'F04' });
    const [route] = (await board()).routes;
    expect(route.legs.map((leg: any) => [leg.lines, leg.stops[0], leg.stops.length, leg.stops.at(-1)])).toEqual([
      [['RD'], 'Prairie Fields', 4, 'Cedar Row'],
      [['GR'], 'Cedar Row', 4, 'Basalt Point'],
    ]);
    const drawn = (await (await call('way?from=A03&to=F04')).json()) as any;
    expect(drawn.legs).toEqual(route.legs);
    expect((await call('way?from=A03&to=Z99')).status).toBe(404);
  });

  // The iPhone app has only these fields to go by, and its own tests read the same sample.
  it('answer in the format the iPhone app reads', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await call('routes', 'POST', { from: 'A01', to: 'C15', name: 'Errands' });
    const { routes } = (await (await call('routes', 'POST', { from: 'E10', to: 'B08' })).json()) as any;
    const reply = await (await call(`board?live=${routes[1].id}`)).json();
    const some = (route: object) => ({ ...route, id: expect.any(Number) });
    expect(reply).toMatchObject({ ...sample, routes: sample.routes.map(some), live: some(sample.live) });
  });

  describe('opened on their own screen', () => {
    /** A trip's calls: station, then seconds from now. */
    const trip = (id: string, ...calls: [string, number][]) => ({ id, calls: calls.map(([s, t]) => [s, t / 60] as [string, number]) });
    const sign = (station: string, end: string, name: string, min: string) => ({
      LocationCode: station, Line: 'RD', DestinationCode: end, DestinationName: name, Min: min, Car: '8',
    });
    const metro = (trains: unknown[], trips: ReturnType<typeof trip>[]) =>
      vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
        if (url.includes('/GetPrediction/')) return Promise.resolve(Response.json({ Trains: trains }));
        if (url.endsWith('tripupdates.pb')) return Promise.resolve(new Response(tripFeed(trips, Date.now())));
        return madeUpWmata(url, init);
      });
    const live = async (id: number, turned = false) =>
      ((await (await call(`board?live=${id}${turned ? '&turned' : ''}`)).json()) as any).live;
    const save = async (from: string, to: string) =>
      ((await (await call('routes', 'POST', { from, to })).json()) as any).routes[0].id;

    it('place each train at its coming stations, in step with the minutes shown', async () => {
      const id = await save('A03', 'B02');
      metro(
        [sign('A03', 'B11', 'Oak Gate', '3'), sign('A03', 'B11', 'Oak Gate', '9'), sign('A03', 'A15', 'Yarrow Cmmns', '1')],
        [
          trip('riding', ['A01', 60], ['B01', 180], ['B02', 300], ['B11', 1500]),
          // 40 seconds later than the sign says.
          trip('next', ['A05', -30], ['A04', 100], ['A03', 220], ['A02', 340], ['A01', 460], ['B01', 580], ['B02', 700], ['B11', 1900]),
          trip('far', ['A08', 120], ['A07', 220], ['A04', 420], ['A03', 540], ['A02', 660], ['B02', 1000], ['B11', 2200]),
          trip('back', ['B02', 60], ['B01', 180], ['A01', 300], ['A02', 420], ['A03', 540], ['A15', 2100]),
        ],
      );
      const shown = await live(id);
      expect(shown.before).toEqual(['Isle Landing', 'Fennel Junction', 'Clover Way', 'Oak Junction']);
      expect(shown.after).toEqual(['Nimbus Hill']);
      expect(shown.trips).toEqual(['next', 'far']);
      const at = Object.fromEntries(shown.moving.map((m: any) => [m.id, m.calls]));
      expect(Object.keys(at)).toEqual(['riding', 'next', 'far']);
      // Stations 0 to 3 come before the start, 4 is Prairie Fields and 8 is the end.
      const near = (calls: number[][], expected: number[][]) => {
        expect(calls.map(([station]) => station)).toEqual(expected.map(([station]) => station));
        calls.forEach(([, seconds], i) => expect(Math.abs(seconds! - expected[i]![1]!)).toBeLessThanOrEqual(3));
      };
      near(at.riding, [[6, 60], [7, 180], [8, 300]]);
      near(at.next, [[3, 60], [4, 180], [5, 300], [6, 420], [7, 540], [8, 660]]);
      near(at.far.slice(0, 3), [[-1, 120], [0, 220], [3, 420]]);
    });

    it('give a train its dot only where one of the trips can be that train', async () => {
      const id = await save('A03', 'B02');
      metro(
        [sign('A03', 'B11', 'Oak Gate', 'BRD'), sign('A03', 'B11', 'Oak Gate', '9')],
        [
          // At the platform, so its times no longer hold that station.
          trip('boarding', ['A02', 120], ['A01', 240], ['B01', 360], ['B02', 480], ['B11', 1700]),
          // At the minute the second sign gives, but it ends before that train does.
          trip('elsewhere', ['A03', 540], ['A02', 660], ['A01', 780], ['B01', 900]),
          // The right way, 11 minutes after the second sign's time.
          trip('late', ['A03', 1200], ['A02', 1320], ['A01', 1440], ['B11', 2900]),
        ],
      );
      const shown = await live(id);
      expect(shown.trips).toEqual(['boarding', null]);
      expect(shown.moving.map((m: any) => m.id)).toContain('boarding');
    });

    it('turn around for the way home', async () => {
      const id = await save('A03', 'B02');
      metro([sign('B02', 'A15', 'Yarrow Cmmns', '4')], []);
      const shown = await live(id, true);
      expect([shown.from, shown.to, shown.turned]).toEqual(['Vista Park', 'Prairie Fields', true]);
      expect(shown.trains.map((t: any) => t.min)).toEqual(['4']);
      expect((await board()).routes[0].from).toBe('Prairie Fields');
    });

    it('still show the coming trains when only the trip times cannot be read', async () => {
      const id = await save('A03', 'B02');
      vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
        url.endsWith('tripupdates.pb') ? Promise.resolve(new Response('', { status: 500 })) : madeUpWmata(url, init),
      );
      const shown = await live(id);
      expect(shown.trains.map((t: any) => t.min)).toEqual(['14', '25', '46']);
      expect([shown.trips, shown.moving]).toEqual([[null, null, null], []]);
    });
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

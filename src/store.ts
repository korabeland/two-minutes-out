// The one Durable Object: passkeys, sessions, saved routes and bus stops, the friend link, and the cache of WMATA reads.
// Sign-in runs here because a Durable Object is allowed far more computing per request than
// the free plan's Worker.
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { DurableObject } from 'cloudflare:workers';
import { name as appName } from '../app-name.json';
import { Answers, fail, json, newRoute, newStop, orUnanswered } from './answers';
import { Board, type SavedRoute } from './board';
import { Buses, BusFeeds, type SavedStop } from './buses';
import { Friends } from './friends';
import { Pace, Reads, type Kept } from './reads';
import { Wmata } from './wmata';

export interface Env {
  STORE: DurableObjectNamespace<Store>;
  ASSETS: Fetcher;
  WMATA_API_KEY?: string;
  SETUP_CODE?: string;
  /** The PostHog project's key. Without it, nothing is counted. */
  POSTHOG_KEY?: string;
  POSTHOG_HOST?: string;
}

const DAY = 24 * 60 * 60 * 1000;
export const SESSION_LIFE = 90 * DAY;
/**
 * A session used within this much of its last renewal is left alone, to spare writes. The list of devices
 * tells from the renewal when each was last used, so it is right to within this.
 */
const RENEW_AFTER = 60 * 60 * 1000;
const CHALLENGE_LIFE = 5 * 60 * 1000;
const MAX_CHALLENGES = 50;
const COOKIE = '__Host-session';
/** How long the iPhone app has to trade the code its sign-in page got. */
const APP_CODE_LIFE = 60 * 1000;
/** Where a code for the iPhone app is sent, and the only place: no request can name another. */
const APP_ADDRESS = 'com.korabeland.two-minutes-out://signed-in';

const hash = async (value: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

/** Bytes in characters that need no change in an address. */
const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

const newSecret = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

/** What a browser says it runs on, or that it is the iPhone app. Only this is kept: no address, no version. */
const deviceOf = (request: Request): string => {
  const agent = request.headers.get('user-agent') ?? '';
  // An iPad's browser calls itself a Mac unless told otherwise.
  const known: [RegExp, string][] = [
    [/^iPhone app/, 'iPhone app'],
    [/iPhone/, 'iPhone'],
    [/iPad/, 'iPad'],
    [/Android/, 'Android device'],
    [/Windows/, 'Windows PC'],
    [/Macintosh/, 'Mac or iPad'],
  ];
  return known.find(([pattern]) => pattern.test(agent))?.[1] ?? 'Other device';
};

const cookieHeader = (value: string, life: number) =>
  `${COOKIE}=${value}; Path=/; Max-Age=${Math.floor(life / 1000)}; HttpOnly; Secure; SameSite=Lax`;

export class Store extends DurableObject<Env> {
  private readonly sql: SqlStorage;
  private readonly answers: Answers;
  private readonly feeds: BusFeeds;
  private readonly friends: Friends;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    const kept: Kept = {
      get: (key) => {
        const row = this.sql
          .exec<{ at: number; value: string }>('SELECT at, value FROM kept WHERE key = ?', key)
          .toArray()[0];
        return row ? { at: row.at, value: JSON.parse(row.value) } : null;
      },
      put: (key, at, value) =>
        void this.sql.exec('INSERT OR REPLACE INTO kept VALUES (?, ?, ?)', key, at, JSON.stringify(value)),
      keys: (prefix) =>
        this.sql
          .exec<{ key: string }>('SELECT key FROM kept WHERE substr(key, 1, ?) = ?', prefix.length, prefix)
          .toArray()
          .map((row) => row.key),
      drop: (key) => void this.sql.exec('DELETE FROM kept WHERE key = ?', key),
    };
    const wmata = () => new Wmata(this.env.WMATA_API_KEY);
    const later = (work: Promise<unknown>) => ctx.waitUntil(work);
    const shared = new Reads();
    const pace = new Pace();
    this.feeds = new BusFeeds(wmata, kept, later, shared);
    this.answers = new Answers(
      new Board(wmata, kept, later, shared),
      new Buses(wmata, kept, later, this.feeds, pace),
      this.feeds,
    );
    this.friends = new Friends(() => this.env.WMATA_API_KEY, kept, later, shared, this.feeds, pace, async (secret) =>
      this.sql.exec('SELECT 1 FROM friend_link WHERE hash = ?', await hash(secret)).toArray().length > 0,
    );
    // Earlier versions stored rides and fed them from a timer. Both go on the first wake after a publish.
    // Never deleteAll(): sign-in and saved routes share this storage.
    this.sql.exec('DROP TABLE IF EXISTS readings; DROP TABLE IF EXISTS rides;');
    void ctx.storage.deleteAlarm();
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS passkeys (id TEXT PRIMARY KEY, public_key BLOB NOT NULL, counter INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS used_codes (hash TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS challenges (challenge TEXT PRIMARY KEY, kind TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS kept (key TEXT PRIMARY KEY, at INTEGER NOT NULL, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS routes (id INTEGER PRIMARY KEY AUTOINCREMENT, from_code TEXT NOT NULL, to_code TEXT NOT NULL,
        from_name TEXT NOT NULL, to_name TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS stops (stop TEXT PRIMARY KEY, buses TEXT NOT NULL, name TEXT NOT NULL,
        after_route INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS friend_link (hash TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS passkey_uses (passkey TEXT PRIMARY KEY, device TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS app_codes (hash TEXT PRIMARY KEY, challenge TEXT NOT NULL, passkey TEXT NOT NULL,
        expires INTEGER NOT NULL);
    `);
    // Tables made by earlier versions lack these. A version gone back to must still be able to write to them, so
    // each may be empty, and `passkeys`, which earlier versions fill without naming its columns, never grows.
    for (const [table, column] of [
      ['routes', 'name'],
      ['sessions', 'passkey'],
      ['sessions', 'device'],
    ] as const)
      if (!this.sql.exec('SELECT 1 FROM pragma_table_info(?) WHERE name = ?', table, column).toArray().length)
        this.sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`);
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const action = `${request.method} ${url.pathname}`;
    const now = Date.now();
    // First, so that nothing below, sign-in included, ever runs for a friend.
    if (url.pathname.startsWith('/api/friend/')) return this.friends.answer(request, now);
    // A browser always names the page a write came from; refusing others stops cross-site writes.
    if (request.method !== 'GET' && request.headers.get('origin') !== url.origin) return fail('wrong_origin', 403);

    let body: any = {};
    if (request.method === 'POST') {
      try {
        body = (await request.json()) ?? {};
      } catch {
        return fail('bad_request', 400);
      }
    }

    const session = await this.session(request, now);
    switch (action) {
      case 'GET /api/auth/status':
        return json(
          { signedIn: !!session, hasPasskey: this.sql.exec('SELECT 1 FROM passkeys LIMIT 1').toArray().length > 0 },
          200,
          session?.cookie ? { 'set-cookie': session.cookie } : {},
        );
      case 'POST /api/auth/register/options':
        return this.registerOptions(url, body, now);
      case 'POST /api/auth/register/verify':
        return this.registerVerify(url, body, deviceOf(request), now);
      case 'POST /api/auth/login/options':
        return this.loginOptions(url, now);
      case 'POST /api/auth/login/verify':
        return this.loginVerify(url, body, deviceOf(request), now);
      case 'POST /api/auth/iphone/code':
        return this.appCode(url, body, now);
      case 'POST /api/auth/iphone/session':
        return this.appSession(body, deviceOf(request), now);
    }

    if (!session) return fail('signed_out', 401);
    const response = await this.signedIn(action, url, body, session.id, now);
    if (session.cookie && !response.headers.has('set-cookie')) response.headers.append('set-cookie', session.cookie);
    return response;
  }

  private async signedIn(action: string, url: URL, body: any, session: string, now: number): Promise<Response> {
    if (action === 'POST /api/auth/logout') {
      this.sql.exec('DELETE FROM sessions WHERE hash = ?', session);
      return json({ ok: true }, 200, { 'set-cookie': cookieHeader('', 0) });
    }
    if (action === 'GET /api/auth/devices') return json(this.access(session, now));
    const end = /^DELETE \/api\/auth\/(devices|passkeys)\/([\w-]+)$/.exec(action);
    if (end) {
      if (end[1] === 'devices') this.sql.exec('DELETE FROM sessions WHERE hash = ?', end[2]);
      else this.removePasskey(end[2]!, session);
      return json(this.access(session, now));
    }
    if (action === 'GET /api/share') return json({ link: this.friendLink() });
    if (action === 'POST /api/share') return this.share();
    if (action === 'DELETE /api/share') {
      this.sql.exec('DELETE FROM friend_link');
      return json({ link: null });
    }
    if (action === 'GET /api/routes') return json({ routes: this.routes() });
    const remove = /^DELETE \/api\/routes\/(\d+)$/.exec(action);
    if (remove) {
      this.sql.exec('DELETE FROM routes WHERE id = ?', Number(remove[1]));
      return json({ routes: this.routes() });
    }
    if (action === 'GET /api/bus/saved') return json({ stops: this.stops() });
    const removeStop = /^DELETE \/api\/bus\/saved\/(\d+)$/.exec(action);
    if (removeStop) {
      this.sql.exec('DELETE FROM stops WHERE stop = ?', removeStop[1]);
      this.answers.buses.forget(removeStop[1]!);
      return json({ stops: this.stops() });
    }
    return orUnanswered(this.look(action, url, body, now));
  }

  private async look(action: string, url: URL, body: any, now: number): Promise<Response> {
    switch (action) {
      case 'GET /api/bus/stops':
        return this.answers.corners(now);
      case 'GET /api/bus/corner':
        return this.answers.corner(url, this.stops(), now);
      case 'POST /api/bus/saved':
        return this.saveStop(body, now);
      case 'GET /api/stations':
        return this.answers.stations(now);
      case 'GET /api/way':
        return this.answers.way(url, now);
      case 'POST /api/routes':
        return this.addRoute(body, now);
      case 'GET /api/board': {
        const open = url.searchParams.get('live');
        const live = open === null ? undefined : { id: Number(open), turned: url.searchParams.has('turned') };
        return this.answers.trips({ routes: this.routes(), stops: this.stops() }, live, now);
      }
    }
    return fail('not_found', 404);
  }

  /** The hash of the link friends come in by, or null while there is none. */
  private friendLink(): string | null {
    return this.sql.exec<{ hash: string }>('SELECT hash FROM friend_link').toArray()[0]?.hash ?? null;
  }

  /** Makes the one link there is, in place of any before it. Its secret is in this answer and is never stored. */
  private async share(): Promise<Response> {
    const secret = newSecret();
    const link = await hash(secret);
    this.sql.exec('DELETE FROM friend_link');
    this.sql.exec('INSERT INTO friend_link VALUES (?)', link);
    return json({ link, secret });
  }

  // Names are stored too, so the list still reads when Metro cannot be reached.
  private routes(): (SavedRoute & { fromName: string; toName: string })[] {
    return this.sql
      .exec<{ id: number; name: string | null; from: string; to: string; fromName: string; toName: string }>(
        `SELECT id, name, from_code AS "from", to_code AS "to", from_name AS "fromName", to_name AS "toName"
         FROM routes ORDER BY id`,
      )
      .toArray();
  }

  private stops(): SavedStop[] {
    return this.sql
      .exec<{ stop: string; buses: string; name: string; after: number }>(
        'SELECT stop, buses, name, after_route AS after FROM stops ORDER BY rowid',
      )
      .toArray()
      .map((row) => ({ ...row, buses: JSON.parse(row.buses) as string[] }));
  }

  /** Saving a saved stop again changes its buses and name, and leaves its place. */
  private async saveStop(body: any, now: number): Promise<Response> {
    const { byId } = await this.feeds.stops(now);
    const stop = newStop(body, this.stops(), byId);
    if (typeof stop === 'string') return fail(stop, 400);
    // The highest route number ever used, so deleting routes never moves a stop past a newer one.
    const after =
      this.sql.exec<{ seq: number }>("SELECT seq FROM sqlite_sequence WHERE name = 'routes'").toArray()[0]?.seq ?? 0;
    this.sql.exec(
      'INSERT INTO stops VALUES (?, ?, ?, ?) ON CONFLICT (stop) DO UPDATE SET buses = excluded.buses, name = excluded.name',
      stop.stop,
      JSON.stringify(stop.buses),
      stop.name,
      after,
    );
    return json({ stops: this.stops() });
  }

  private async addRoute(body: any, now: number): Promise<Response> {
    const { board } = this.answers;
    const network = await board.network(now);
    const route = newRoute(body, this.routes(), network);
    if (typeof route === 'string') return fail(route, 400);
    const { from, to, name, saved } = route;
    // Saving a route again with a name renames it.
    if (saved) {
      if (name) this.sql.exec('UPDATE routes SET name = ? WHERE id = ?', name, saved.id);
    } else {
      this.sql.exec(
        'INSERT INTO routes (from_code, to_code, from_name, to_name, name) VALUES (?, ?, ?, ?, ?)',
        from,
        to,
        network.name(from),
        network.name(to),
        name,
      );
      await board.learnTravel(from, to, now);
    }
    return json({ routes: this.routes() });
  }

  /**
   * The devices that are signed in and the passkeys that can sign in. A session goes by the hash it is stored
   * under, which cannot be turned back into its cookie.
   */
  private access(session: string, now: number) {
    const devices = this.sql
      .exec<{ id: string; device: string | null; passkey: string | null; expires: number }>(
        'SELECT hash AS id, device, passkey, expires FROM sessions WHERE expires > ? ORDER BY hash = ? DESC, expires DESC',
        now,
        session,
      )
      .toArray()
      .map(({ expires, ...rest }) => ({ ...rest, used: expires - SESSION_LIFE, current: rest.id === session }));
    const passkeys = this.sql
      .exec<{ id: string; device: string | null; at: number | null }>(
        'SELECT id, device, at FROM passkeys LEFT JOIN passkey_uses ON passkey = id ORDER BY at DESC, passkeys.rowid',
      )
      .toArray();
    return { devices, passkeys };
  }

  /**
   * Removes a passkey and ends every sign-in made with it, except the one asking. A sign-in from before the
   * passkey was recorded may be the lost device's, so it ends too.
   */
  private removePasskey(passkey: string, session: string) {
    if (!this.sql.exec('DELETE FROM passkeys WHERE id = ? RETURNING 1', passkey).toArray().length) return;
    this.sql.exec('DELETE FROM passkey_uses WHERE passkey = ?', passkey);
    this.sql.exec('DELETE FROM sessions WHERE hash <> ? AND (passkey = ? OR passkey IS NULL)', session, passkey);
  }

  /** The signed-in session of this request, with a fresh cookie when its life was just extended. */
  private async session(request: Request, now: number): Promise<{ id: string; cookie?: string } | null> {
    const token = sessionToken(request);
    if (!token) return null;
    const id = await hash(token);
    const row = this.sql
      .exec<{ expires: number; device: string | null }>('SELECT expires, device FROM sessions WHERE hash = ?', id)
      .toArray()[0];
    if (!row || row.expires <= now) return null;
    // A sign-in from before devices were recorded gets its name at its next use.
    if (row.device && row.expires - now > SESSION_LIFE - RENEW_AFTER) return { id };
    this.sql.exec('UPDATE sessions SET expires = ?, device = ? WHERE hash = ?', now + SESSION_LIFE, deviceOf(request), id);
    return { id, cookie: cookieHeader(token, SESSION_LIFE) };
  }

  private async startSession(passkey: string, device: string, now: number): Promise<Response> {
    const token = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const id = await hash(token);
    this.sql.exec('DELETE FROM sessions WHERE expires <= ?', now);
    // Checking a passkey yields, and it may have been removed meanwhile: its sign-in must not outlive it.
    const started = this.sql.exec(
      'INSERT INTO sessions (hash, expires, passkey, device) SELECT ?, ?, id, ? FROM passkeys WHERE id = ? RETURNING 1',
      id,
      now + SESSION_LIFE,
      device,
      passkey,
    );
    if (!started.toArray().length) return fail('unknown_passkey', 400);
    this.sql.exec('INSERT OR REPLACE INTO passkey_uses (passkey, device, at) VALUES (?, ?, ?)', passkey, device, now);
    return json({ ok: true }, 200, { 'set-cookie': cookieHeader(token, SESSION_LIFE) });
  }

  private keepChallenge(challenge: string, kind: 'register' | 'login', now: number) {
    this.sql.exec('DELETE FROM challenges WHERE expires <= ?', now);
    // Sign-in options are open to strangers, so the table is bounded.
    this.sql.exec(
      'DELETE FROM challenges WHERE challenge IN (SELECT challenge FROM challenges ORDER BY expires DESC LIMIT -1 OFFSET ?)',
      MAX_CHALLENGES - 1,
    );
    this.sql.exec('INSERT INTO challenges VALUES (?, ?, ?)', challenge, kind, now + CHALLENGE_LIFE);
  }

  /** True once for a challenge this server issued for this purpose. */
  private takeChallenge(challenge: string, kind: 'register' | 'login', now: number): boolean {
    return (
      this.sql
        .exec('DELETE FROM challenges WHERE challenge = ? AND kind = ? AND expires > ? RETURNING 1', challenge, kind, now)
        .toArray().length > 0
    );
  }

  /** The hash of the setup code when the one given is right and not yet used. */
  private async setupCode(given: unknown): Promise<string | null> {
    const code = this.env.SETUP_CODE;
    if (!code || typeof given !== 'string') return null;
    const expected = await hash(code.trim().toUpperCase());
    if ((await hash(given.trim().toUpperCase())) !== expected) return null;
    return this.sql.exec('SELECT 1 FROM used_codes WHERE hash = ?', expected).toArray().length ? null : expected;
  }

  private async registerOptions(url: URL, body: any, now: number): Promise<Response> {
    if (!(await this.setupCode(body.code))) return fail('wrong_code', 403);
    const options = await generateRegistrationOptions({
      rpName: appName,
      rpID: url.hostname,
      userName: 'owner',
      userDisplayName: 'Owner',
      attestationType: 'none',
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    this.keepChallenge(options.challenge, 'register', now);
    return json(options);
  }

  private async registerVerify(url: URL, body: any, device: string, now: number): Promise<Response> {
    if (!(await this.setupCode(body.code))) return fail('wrong_code', 403);
    let verified;
    try {
      verified = await verifyRegistrationResponse({
        response: body.response as RegistrationResponseJSON,
        expectedChallenge: (c) => this.takeChallenge(c, 'register', now),
        expectedOrigin: url.origin,
        expectedRPID: url.hostname,
        requireUserVerification: true,
      });
    } catch {
      return fail('passkey_refused', 400);
    }
    if (!verified.verified) return fail('passkey_refused', 400);
    // Checked again because verifying yields, and two requests could carry the same code.
    const code = await this.setupCode(body.code);
    if (!code) return fail('wrong_code', 403);
    const { credential } = verified.registrationInfo;
    this.sql.exec('INSERT INTO used_codes VALUES (?)', code);
    this.sql.exec(
      'INSERT OR REPLACE INTO passkeys VALUES (?, ?, ?)',
      credential.id,
      credential.publicKey,
      credential.counter,
    );
    return this.startSession(credential.id, device, now);
  }

  private async loginOptions(url: URL, now: number): Promise<Response> {
    const options = await generateAuthenticationOptions({ rpID: url.hostname, userVerification: 'required' });
    this.keepChallenge(options.challenge, 'login', now);
    return json(options);
  }

  private async loginVerify(url: URL, body: any, device: string, now: number): Promise<Response> {
    const passkey = await this.checkPasskey(url, body, now);
    return passkey instanceof Response ? passkey : this.startSession(passkey, device, now);
  }

  /**
   * What the iPhone app's sign-in page gets for a passkey: the app's address with a code in it. The code is worth
   * nothing without the secret that `challenge` was made from (PKCE, RFC 7636), which has never left the app.
   */
  private async appCode(url: URL, body: any, now: number): Promise<Response> {
    if (typeof body.challenge !== 'string' || !/^[\w-]{43}$/.test(body.challenge)) return fail('bad_request', 400);
    const passkey = await this.checkPasskey(url, body, now);
    if (passkey instanceof Response) return passkey;
    const code = newSecret();
    const id = await hash(code);
    this.sql.exec('DELETE FROM app_codes WHERE expires <= ?', now);
    this.sql.exec('INSERT INTO app_codes VALUES (?, ?, ?, ?)', id, body.challenge, passkey, now + APP_CODE_LIFE);
    return json({ open: `${APP_ADDRESS}?code=${code}` });
  }

  /** Trades a code for the app's own sign-in. Any try spends the code, so a stolen one allows a single guess. */
  private async appSession(body: any, device: string, now: number): Promise<Response> {
    if (typeof body.code !== 'string' || typeof body.verifier !== 'string') return fail('bad_request', 400);
    const id = await hash(body.code);
    const made = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body.verifier)));
    const kept = this.sql
      .exec<{ challenge: string; passkey: string; expires: number }>(
        'DELETE FROM app_codes WHERE hash = ? RETURNING challenge, passkey, expires',
        id,
      )
      .toArray()[0];
    if (!kept || kept.expires <= now || kept.challenge !== base64url(made)) return fail('code_refused', 400);
    return this.startSession(kept.passkey, device, now);
  }

  /** The id of the passkey that has just answered a challenge of this server's, or the refusal. */
  private async checkPasskey(url: URL, body: any, now: number): Promise<string | Response> {
    const response = body.response as AuthenticationResponseJSON | undefined;
    const passkey = this.sql
      .exec<{ public_key: ArrayBuffer; counter: number }>(
        'SELECT public_key, counter FROM passkeys WHERE id = ?',
        String(response?.id),
      )
      .toArray()[0];
    if (!response) return fail('passkey_refused', 400);
    if (!passkey) return fail('unknown_passkey', 400);
    try {
      const verified = await verifyAuthenticationResponse({
        response,
        expectedChallenge: (c) => this.takeChallenge(c, 'login', now),
        expectedOrigin: url.origin,
        expectedRPID: url.hostname,
        credential: { id: response.id, publicKey: new Uint8Array(passkey.public_key), counter: passkey.counter },
        requireUserVerification: true,
      });
      if (!verified.verified) return fail('passkey_refused', 400);
      this.sql.exec('UPDATE passkeys SET counter = ? WHERE id = ?', verified.authenticationInfo.newCounter, response.id);
    } catch {
      return fail('passkey_refused', 400);
    }
    return response.id;
  }
}

function sessionToken(request: Request): string | null {
  const match = new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f]{64})`).exec(request.headers.get('cookie') ?? '');
  return match?.[1] ?? null;
}

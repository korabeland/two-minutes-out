// The one Durable Object: passkeys, sessions, saved routes, rides and the cache of WMATA reads.
// Its alarm follows a running ride. Sign-in runs here because a Durable Object is allowed far
// more computing per request than the free plan's Worker.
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
import { Board, type SavedRoute } from './board';
import { Rides } from './rides';
import { Wmata, WmataError } from './wmata';

export interface Env {
  STORE: DurableObjectNamespace<Store>;
  ASSETS: Fetcher;
  WMATA_API_KEY?: string;
  SETUP_CODE?: string;
}

const DAY = 24 * 60 * 60 * 1000;
export const SESSION_LIFE = 90 * DAY;
/** A session used within this much of its last renewal is left alone, to spare writes. */
const RENEW_AFTER = DAY;
const CHALLENGE_LIFE = 5 * 60 * 1000;
const MAX_CHALLENGES = 50;
const MAX_ROUTES = 20;
const COOKIE = '__Host-session';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
const fail = (error: string, status: number) => json({ error }, status);

const hash = async (value: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

const cookieHeader = (value: string, life: number) =>
  `${COOKIE}=${value}; Path=/; Max-Age=${Math.floor(life / 1000)}; HttpOnly; Secure; SameSite=Lax`;

export class Store extends DurableObject<Env> {
  private readonly sql: SqlStorage;
  private readonly board: Board;
  private readonly rides: Rides;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.rides = new Rides(ctx.storage, () => new Wmata(this.env.WMATA_API_KEY));
    this.board = new Board(
      () => new Wmata(this.env.WMATA_API_KEY),
      {
        get: (key) => {
          const row = this.sql
            .exec<{ at: number; value: string }>('SELECT at, value FROM kept WHERE key = ?', key)
            .toArray()[0];
          return row ? { at: row.at, value: JSON.parse(row.value) } : null;
        },
        put: (key, at, value) =>
          void this.sql.exec('INSERT OR REPLACE INTO kept VALUES (?, ?, ?)', key, at, JSON.stringify(value)),
      },
      (work) => ctx.waitUntil(work),
    );
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS passkeys (id TEXT PRIMARY KEY, public_key BLOB NOT NULL, counter INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS used_codes (hash TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS challenges (challenge TEXT PRIMARY KEY, kind TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS kept (key TEXT PRIMARY KEY, at INTEGER NOT NULL, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS routes (id INTEGER PRIMARY KEY AUTOINCREMENT, from_code TEXT NOT NULL, to_code TEXT NOT NULL,
        from_name TEXT NOT NULL, to_name TEXT NOT NULL);
    `);
  }

  override async alarm(): Promise<void> {
    await this.rides.tick();
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const action = `${request.method} ${url.pathname}`;
    const now = Date.now();
    // A browser always names the page a write came from; refusing others stops cross-site writes.
    if (request.method !== 'GET' && request.headers.get('origin') !== url.origin) return fail('wrong_origin', 403);

    let body: any = {};
    if (request.method === 'POST' || request.method === 'PATCH') {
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
        return this.registerVerify(url, body, now);
      case 'POST /api/auth/login/options':
        return this.loginOptions(url, now);
      case 'POST /api/auth/login/verify':
        return this.loginVerify(url, body, now);
    }

    if (!session) return fail('signed_out', 401);
    const response = await this.signedIn(action, url, body, request, now);
    if (session.cookie && !response.headers.has('set-cookie')) response.headers.append('set-cookie', session.cookie);
    return response;
  }

  private async signedIn(action: string, url: URL, body: any, request: Request, now: number): Promise<Response> {
    if (action === 'POST /api/auth/logout') {
      this.sql.exec('DELETE FROM sessions WHERE hash = ?', await hash(sessionToken(request)!));
      return json({ ok: true }, 200, { 'set-cookie': cookieHeader('', 0) });
    }
    if (action === 'GET /api/routes') return json({ routes: this.routes() });
    const remove = /^DELETE \/api\/routes\/(\d+)$/.exec(action);
    if (remove) {
      this.sql.exec('DELETE FROM routes WHERE id = ?', Number(remove[1]));
      return json({ routes: this.routes() });
    }
    if (action === 'GET /api/rides') return json({ rides: await this.rides.list() });
    if (action === 'GET /api/rides.csv')
      return new Response(this.rides.csv(), {
        headers: {
          'cache-control': 'no-store',
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': 'attachment; filename="ride-audits.csv"',
        },
      });
    const ride = /^(GET|POST|PATCH|DELETE) \/api\/rides\/(\d+)(\/log|\/stop)?$/.exec(action);
    if (ride) return this.oneRide(`${ride[1]} ${ride[3] ?? ''}`.trim(), Number(ride[2]), body);
    try {
      if (action === 'POST /api/rides') return await this.startRide(body, now);
      if (action === 'GET /api/stations') return json({ stations: await this.board.stationList(now) });
      if (action === 'GET /api/board') return json(await this.board.board(this.routes(), now));
      if (action === 'POST /api/routes') return await this.addRoute(body, now);
    } catch (error) {
      if (error instanceof WmataError) return fail(error.reason, error.reason === 'unavailable' ? 502 : 503);
      throw error;
    }
    return fail('not_found', 404);
  }

  private async oneRide(action: string, id: number, body: any): Promise<Response> {
    if (action === 'GET /log') return json({ readings: this.rides.log(id) });
    if (action === 'POST /stop') {
      if (!(await this.rides.stop(id))) return fail('not_found', 404);
    } else if (action === 'PATCH') {
      const result = this.rides.correct(id, body);
      if (result !== 'corrected') return fail(result, result === 'not_found' ? 404 : 400);
    } else if (action === 'DELETE') {
      const result = this.rides.delete(id);
      if (result !== 'deleted') return fail(result, 409);
    } else return fail('not_found', 404);
    return json({ rides: await this.rides.list() });
  }

  private async startRide(body: any, now: number): Promise<Response> {
    const route = this.routes().find((r) => r.id === body.route);
    const given = [body.line, body.destination, body.min, body.cars];
    if (!route || !given.every((v) => v === null || (typeof v === 'string' && v.length <= 60)))
      return fail('bad_request', 400);
    const network = await this.board.network(now);
    const leg = network.legs(route.from, route.to)?.[0];
    if (!leg) return fail('no_way', 400);
    const result = await this.rides.start(network, leg, { from: network.name(route.from) }, body);
    if (result !== 'started') return fail(result, 409);
    return json({ rides: await this.rides.list() });
  }

  // Names are stored too, so the list still reads when Metro cannot be reached.
  private routes(): (SavedRoute & { fromName: string; toName: string })[] {
    return this.sql
      .exec<{ id: number; from: string; to: string; fromName: string; toName: string }>(
        `SELECT id, from_code AS "from", to_code AS "to", from_name AS "fromName", to_name AS "toName"
         FROM routes ORDER BY id`,
      )
      .toArray();
  }

  private async addRoute(body: any, now: number): Promise<Response> {
    const network = await this.board.network(now);
    const { from, to } = body;
    if (typeof from !== 'string' || typeof to !== 'string' || !network.station(from) || !network.station(to))
      return fail('unknown_station', 400);
    if (network.place(from) === network.place(to)) return fail('same_station', 400);
    if (!network.legs(from, to)) return fail('no_way', 400);
    const routes = this.routes();
    if (!routes.some((r) => r.from === from && r.to === to)) {
      if (routes.length >= MAX_ROUTES) return fail('too_many_routes', 400);
      this.sql.exec(
        'INSERT INTO routes (from_code, to_code, from_name, to_name) VALUES (?, ?, ?, ?)',
        from,
        to,
        network.name(from),
        network.name(to),
      );
      await this.board.learnTravel(from, to, now);
    }
    return json({ routes: this.routes() });
  }

  /** The signed-in session of this request, with a fresh cookie when its life was just extended. */
  private async session(request: Request, now: number): Promise<{ cookie?: string } | null> {
    const token = sessionToken(request);
    if (!token) return null;
    const id = await hash(token);
    const row = this.sql.exec<{ expires: number }>('SELECT expires FROM sessions WHERE hash = ?', id).toArray()[0];
    if (!row || row.expires <= now) return null;
    if (row.expires - now > SESSION_LIFE - RENEW_AFTER) return {};
    this.sql.exec('UPDATE sessions SET expires = ? WHERE hash = ?', now + SESSION_LIFE, id);
    return { cookie: cookieHeader(token, SESSION_LIFE) };
  }

  private async startSession(now: number): Promise<Response> {
    const token = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
    this.sql.exec('DELETE FROM sessions WHERE expires <= ?', now);
    this.sql.exec('INSERT INTO sessions (hash, expires) VALUES (?, ?)', await hash(token), now + SESSION_LIFE);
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

  private async registerVerify(url: URL, body: any, now: number): Promise<Response> {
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
    return this.startSession(now);
  }

  private async loginOptions(url: URL, now: number): Promise<Response> {
    const options = await generateAuthenticationOptions({ rpID: url.hostname, userVerification: 'required' });
    this.keepChallenge(options.challenge, 'login', now);
    return json(options);
  }

  private async loginVerify(url: URL, body: any, now: number): Promise<Response> {
    const response = body.response as AuthenticationResponseJSON | undefined;
    const passkey = this.sql
      .exec<{ public_key: ArrayBuffer; counter: number }>(
        'SELECT public_key, counter FROM passkeys WHERE id = ?',
        String(response?.id),
      )
      .toArray()[0];
    if (!response || !passkey) return fail('passkey_refused', 400);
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
    return this.startSession(now);
  }
}

function sessionToken(request: Request): string | null {
  const match = new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f]{64})`).exec(request.headers.get('cookie') ?? '');
  return match?.[1] ?? null;
}

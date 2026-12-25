// The real Worker with WMATA replaced by made-up test replies, for runs in a local browser or a simulated iPhone.
// With --var TRAINS:moving the trains move with the clock, as in test/moving-trains.ts. Otherwise they never leave.
// GET /made-up?down=ADDRESS,ADDRESS&gone=STOP&ahead=MS&first=STATION:MS&hold=SECONDS sets what happens from then on:
// which WMATA addresses stop answering, which bus stop leaves the stop list, how far ahead of the real time the Worker's
// clock runs, when a train leaves a station, and how long one in three is held on its way there.
// GET /made-up/sign-in?token=TOKEN&routes=FROM-TO:NAME,... signs one device in without a passkey, and all others out, and
// leaves only these routes saved. TOKEN is 64 characters of 0-9a-f.
// GET /made-up/passkey is a page that makes the one passkey there is, for a phone where a test cannot rely on typing.
// GET /made-up/reads tells how often the saved routes were asked for since the last call of /made-up.
import worker, { Store as Real } from '../src/index';
import type { Env } from '../src/store';
import stations from './fixtures/stations.json';
import { heldUp, movingPredictions, movingTrips, type Wanted } from './moving-trains';
import { madeUpWmata } from './recorded';

let down: string[] = [];
let gone: string | null = null;
let ahead = 0;
let moving = false;
let wanted: Wanted = { hold: 300 };
let reads = 0;

const now = Date.now;
Date.now = () => now() + ahead;

async function wmata(url: string, init?: RequestInit): Promise<Response> {
  if (down.some((address) => url.includes(address))) return new Response('down', { status: 503 });
  if (moving && url.includes('/GetPrediction/')) return Response.json(movingPredictions(wanted, Date.now()));
  if (moving && url.includes('/rail-gtfsrt-tripupdates')) return new Response(movingTrips(wanted, Date.now()));
  if (moving && url.endsWith('/json/Incidents')) return Response.json(heldUp);
  const answer = await madeUpWmata(url, init);
  if (!gone || !url.includes('/jStops')) return answer;
  const { Stops } = (await answer.json()) as { Stops: { StopID: string }[] };
  return Response.json({ Stops: Stops.filter(({ StopID }) => StopID !== gone) });
}

const real = globalThis.fetch;
globalThis.fetch = ((url: RequestInfo, init?: RequestInit) =>
  String(url).startsWith('https://api.wmata.com/') ? wmata(String(url), init) : real(url, init)) as typeof fetch;

const name = (code: string) => stations.Stations.find(({ Code }) => Code === code)!.Name;

/**
 * iOS puts a passkey of the same account in place of the one before, so the phone too has only one. The page asks by itself,
 * because a Safari that was never open before, on iOS 26, makes no click of a test's first tap on a button.
 */
const passkeyPage = `<!doctype html><meta name="viewport" content="width=device-width"><title>Passkey</title>
<script src="/vendor/simplewebauthn.js"></script><script>
const post = async (path, body) => (await fetch('/api/auth/register/' + path, { method: 'POST', body: JSON.stringify(body) })).json();
(async () => {
  const optionsJSON = await post('options', { code: 'LOCAL' });
  optionsJSON.user.id = 'bWFkZS11cA';
  const response = await SimpleWebAuthnBrowser.startRegistration({ optionsJSON });
  const { error } = await post('verify', { code: 'LOCAL', response });
  document.body.textContent = error ?? 'The passkey is made';
})();
</script>`;

export class Store extends Real {
  override async fetch(request: Request): Promise<Response> {
    const { pathname, searchParams } = new URL(request.url);
    const { sql } = this.ctx.storage;
    if (pathname === '/made-up/passkey') {
      sql.exec('DELETE FROM passkeys; DELETE FROM used_codes;');
      return new Response(passkeyPage, { headers: { 'content-type': 'text/html' } });
    }
    if (pathname !== '/made-up/sign-in') return super.fetch(request);
    const token = searchParams.get('token')!;
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
    sql.exec('DELETE FROM routes; DELETE FROM sessions;');
    sql.exec(
      'INSERT INTO sessions (hash, expires) VALUES (?, ?)',
      [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join(''),
      Date.now() + 90 * 24 * 60 * 60 * 1000,
    );
    for (const route of searchParams.get('routes')?.split(',').filter(Boolean) ?? []) {
      const [, from, to, called] = route.match(/^(\w+)-(\w+):(.*)$/)!;
      sql.exec('INSERT INTO routes (from_code, to_code, from_name, to_name, name) VALUES (?, ?, ?, ?, ?)', from!, to!, name(from!), name(to!), called!);
    }
    await this.ctx.storage.sync();
    // The trains read last are held for a while, and may be from before /made-up moved them.
    this.ctx.abort('starting afresh');
    return new Response('set');
  }
}

export default {
  async fetch(request, env, ctx) {
    const { pathname, searchParams } = new URL(request.url);
    moving = env.TRAINS === 'moving';
    if (pathname === '/api/board') reads++;
    if (!pathname.startsWith('/made-up')) return worker.fetch(request, env, ctx);
    if (pathname === '/made-up/reads') return new Response(String(reads));
    reads = 0;
    const store = env.STORE.get(env.STORE.idFromName('owner'));
    if (pathname === '/made-up/passkey') return store.fetch(request);
    if (pathname === '/made-up/sign-in') {
      await store.fetch(request).catch(() => {});
      return new Response('set');
    }
    down = searchParams.get('down')?.split(',').filter(Boolean) ?? [];
    gone = searchParams.get('gone');
    ahead = Number(searchParams.get('ahead'));
    const [station, at] = searchParams.get('first')?.split(':') ?? [];
    wanted = { hold: Number(searchParams.get('hold') ?? 300), first: station ? { station, at: Number(at) } : undefined };
    return new Response('set');
  },
} satisfies ExportedHandler<Env & { TRAINS?: string }>;

// The real Worker with WMATA replaced by made-up test replies, for runs in a local browser.
// GET /made-up?down=ADDRESS,ADDRESS&gone=STOP&ahead=MS sets what goes wrong from then on: which WMATA addresses
// stop answering, which bus stop leaves the stop list, and how far ahead of the real time the Worker's clock runs.
import worker from '../src/index';
import type { Env } from '../src/store';
import { madeUpWmata } from './recorded';

let down: string[] = [];
let gone: string | null = null;
let ahead = 0;

const now = Date.now;
Date.now = () => now() + ahead;

async function wmata(url: string, init?: RequestInit): Promise<Response> {
  if (down.some((address) => url.includes(address))) return new Response('down', { status: 503 });
  const answer = await madeUpWmata(url, init);
  if (!gone || !url.includes('/jStops')) return answer;
  const { Stops } = (await answer.json()) as { Stops: { StopID: string }[] };
  return Response.json({ Stops: Stops.filter(({ StopID }) => StopID !== gone) });
}

const real = globalThis.fetch;
globalThis.fetch = ((url: RequestInfo, init?: RequestInit) =>
  String(url).startsWith('https://api.wmata.com/') ? wmata(String(url), init) : real(url, init)) as typeof fetch;

export { Store } from '../src/index';
export default {
  async fetch(request, env, ctx) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname !== '/made-up') return worker.fetch(request, env, ctx);
    down = searchParams.get('down')?.split(',') ?? [];
    gone = searchParams.get('gone');
    ahead = Number(searchParams.get('ahead'));
    return new Response('set');
  },
} satisfies ExportedHandler<Env>;

// Anonymous counts of visits and use. The page posts short notes; only the events and values listed here are passed
// on to PostHog, in a new request that takes nothing from the visitor's but those notes and a country.
import type { Env } from './store';

type Properties = Record<string, string | undefined>;

const oneOf = (property: string, values: string[]) => (value: unknown) =>
  typeof value === 'string' && values.includes(value) ? { [property]: value } : null;

const REASONS: Record<string, string> = { offline: 'no_signal', unavailable: 'not_answering', rejected_key: 'key_refused' };

/** Ends in letters, so an internet address is never taken for a site's name. */
const SITE = /^(?=.{1,60}$)([a-z0-9-]+\.)+[a-z]{2,}$/;

/** What each event may carry. Null drops the note. */
const EVENTS: Record<string, (value: unknown, country?: string) => Properties | null> = {
  landing_opened: (value, country) => {
    if (!Array.isArray(value) || value.length !== 2) return null;
    const [site, device] = value;
    if (site !== '' && !(typeof site === 'string' && SITE.test(site))) return null;
    if (device !== 'phone' && device !== 'computer') return null;
    return { from_site: site || undefined, device, country };
  },
  section_reached: oneOf('section', ['trips', 'delays', 'signal', 'ads', 'rides', 'sign-in', 'set-up']),
  sign_in_pressed: oneOf('button', ['top', 'bottom']),
  sign_in_ended: oneOf('result', ['worked', 'cancelled', 'refused', 'no_answer']),
  app_opened: oneOf('opened_from', ['home_screen', 'browser']),
  screen_opened: oneOf('screen', ['routes', 'live', 'settings', 'add']),
  setup_finished: (value) => (value === null ? {} : null),
  times_failed: (value) => (typeof value === 'string' && Object.hasOwn(REASONS, value) ? { reason: REASONS[value] } : null),
};

const VISIT = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ROBOTS = /bot|crawl|spider|slurp|headless|lighthouse|preview/i;
const MAX_BODY = 8000;
const MAX_NOTES = 50;
const DAY = 24 * 60 * 60 * 1000;
/**
 * Cloudflare can name the visitor's address to a server outside its network in this header, so it is set to
 * the address Cloudflare itself uses for a Worker's requests.
 */
const NO_VISITOR = '2a06:98c0:3600::103';

export async function count(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (request.method !== 'POST' || request.headers.get('origin') !== new URL(request.url).origin)
    return new Response(null, { status: 403 });
  const done = new Response(null, { status: 204 });
  if (!env.POSTHOG_KEY || request.headers.get('sec-gpc') === '1' || ROBOTS.test(request.headers.get('user-agent') ?? ''))
    return done;
  const text = await request.text();
  if (text.length > MAX_BODY) return done;
  const batch = read(text, request.cf?.country as string | undefined);
  if (!batch.length) return done;
  // The reply never waits for PostHog, and nothing that goes wrong there reaches the page.
  ctx.waitUntil(
    fetch(`${env.POSTHOG_HOST}/batch/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': NO_VISITOR },
      body: JSON.stringify({ api_key: env.POSTHOG_KEY, batch }),
      signal: AbortSignal.timeout(5000),
    }).then(
      () => {},
      () => {},
    ),
  );
  return done;
}

/** The listed events among the notes, as PostHog takes them. */
function read(text: string, country?: string) {
  let sent: { v?: unknown; n?: unknown } | null;
  try {
    sent = JSON.parse(text);
  } catch {
    return [];
  }
  const { v: visit, n: notes } = sent ?? {};
  if (typeof visit !== 'string' || !VISIT.test(visit) || !Array.isArray(notes)) return [];
  const now = Date.now();
  return notes.slice(0, MAX_NOTES).flatMap((note) => {
    if (!Array.isArray(note)) return [];
    const [event, value, ago] = note;
    if (typeof event !== 'string' || !Object.hasOwn(EVENTS, event) || !(ago >= 0 && ago <= DAY)) return [];
    const properties = EVENTS[event](value, country);
    if (!properties) return [];
    return [
      {
        event,
        distinct_id: visit,
        timestamp: new Date(now - ago).toISOString(),
        properties: { ...properties, $process_person_profile: false, $geoip_disable: true },
      },
    ];
  });
}

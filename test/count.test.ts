// Intent: the ask for analytics that are anonymous. Only the listed counts and values reach PostHog, in a request
// that holds nothing of the visitor's: no address, cookie or browser name, no profile and no location lookup. A
// person who asked not to be tracked and known robots are not counted, and the page's reply never waits on PostHog.
import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import type { Env } from '../src/store';

const ORIGIN = 'https://metro.example';
const VISIT = '3f1c9a52-7b44-4d0e-9a61-5c2e8f0b17aa';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
const counting: Env = { ...(env as unknown as Env), POSTHOG_KEY: 'test-posthog-key', POSTHOG_HOST: 'https://posthog.example' };

/** What a browser at home would send with a count. */
const VISITOR = {
  origin: ORIGIN,
  'user-agent': IPHONE,
  cookie: '__Host-session=secret',
  referer: `${ORIGIN}/#route-7`,
  'cf-connecting-ip': '203.0.113.9',
  'x-forwarded-for': '203.0.113.9',
  'accept-language': 'en-US',
};

async function send(notes: unknown, headers: Record<string, string> = {}, to: Env = counting, method = 'POST') {
  const request = new Request(`${ORIGIN}/api/count`, {
    method,
    body: method === 'POST' ? JSON.stringify({ v: VISIT, n: notes }) : undefined,
    headers: { ...VISITOR, ...headers },
    cf: { country: 'US', city: 'Arlington' },
  });
  const ctx = createExecutionContext();
  const response = await worker.fetch(request as Parameters<typeof worker.fetch>[0], to, ctx);
  return { response, ctx };
}

function posthog(answer: () => Promise<Response> = async () => new Response()) {
  const fetch = vi.fn((_url: string, _init: RequestInit) => answer());
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('passes on only the listed events and values, in a request of its own', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-05-01T12:00:00Z'));
  const fetch = posthog();
  const { response, ctx } = await send([
    ['landing_opened', ['www.example.com', 'phone'], 2000],
    ['section_reached', 'sign-in', 0],
    ['sign_in_pressed', 'top', 0],
    ['sign_in_ended', 'no_answer', 0],
    ['app_opened', 'home_screen', 0],
    ['screen_opened', 'add', 0],
    ['setup_finished', null, 0],
    ['times_failed', 'unavailable', 0],
    // None of these is on the list.
    ['route_saved', { from: 'Cedar Row' }, 0],
    ['screen_opened', 'Cedar Row', 0],
    ['setup_finished', 'Cedar Row', 0],
    ['times_failed', 'Cedar Row', 0],
    ['times_failed', 'toString', 0],
    ['constructor', null, 0],
    ['landing_opened', ['www.example.com/cedar-row', 'phone'], 0],
    ['landing_opened', ['203.0.113.9', 'phone'], 0],
    ['landing_opened', ['', 'phone', 'Cedar Row'], 0],
    ['app_opened', 'browser', -1],
    ['app_opened', 'browser', 'Cedar Row'],
    'Cedar Row',
  ]);
  await waitOnExecutionContext(ctx);

  expect(response.status).toBe(204);
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, init] = fetch.mock.calls[0];
  expect(url).toBe('https://posthog.example/batch/');
  // The visitor's address is overwritten with Cloudflare's own for a Worker, and nothing else is carried over.
  expect(init.headers).toEqual({ 'content-type': 'application/json', 'cf-connecting-ip': '2a06:98c0:3600::103' });
  const event = (name: string, properties: object, timestamp = '2026-05-01T12:00:00.000Z') => ({
    event: name,
    distinct_id: VISIT,
    timestamp,
    properties: { ...properties, $process_person_profile: false, $geoip_disable: true },
  });
  expect(JSON.parse(init.body as string)).toEqual({
    api_key: 'test-posthog-key',
    batch: [
      event('landing_opened', { from_site: 'www.example.com', device: 'phone', country: 'US' }, '2026-05-01T11:59:58.000Z'),
      event('section_reached', { section: 'sign-in' }),
      event('sign_in_pressed', { button: 'top' }),
      event('sign_in_ended', { result: 'no_answer' }),
      event('app_opened', { opened_from: 'home_screen' }),
      event('screen_opened', { screen: 'add' }),
      event('setup_finished', {}),
      event('times_failed', { reason: 'not_answering' }),
    ],
  });
});

const ONE = [['app_opened', 'browser', 0]];

it.each([
  ['another site', { origin: 'https://other.example' }, 'POST'],
  ['a read', {}, 'GET'],
])('refuses a count from %s', async (_name, headers, method) => {
  const fetch = posthog();
  const { response } = await send(ONE, headers, counting, method);
  expect(response.status).toBe(403);
  expect(fetch).not.toHaveBeenCalled();
});

describe('counts nothing', () => {
  it.each([
    ['for a person who asked not to be tracked', { 'sec-gpc': '1' }, counting],
    ['for a known robot', { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' }, counting],
    ['with no PostHog key set', {}, { ...counting, POSTHOG_KEY: undefined }],
  ])('%s', async (_name, headers, to) => {
    const fetch = posthog();
    const { response, ctx } = await send(ONE, headers, to);
    await waitOnExecutionContext(ctx);
    expect(response.status).toBe(204);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('the reply', () => {
  it('does not wait for PostHog', async () => {
    let answer!: (response: Response) => void;
    const fetch = posthog(() => new Promise((resolve) => (answer = resolve)));
    const { response, ctx } = await send(ONE);
    expect(response.status).toBe(204);
    expect(fetch).toHaveBeenCalledTimes(1);
    answer(new Response());
    await waitOnExecutionContext(ctx);
  });

  it('is the same when PostHog cannot be reached', async () => {
    posthog(() => Promise.reject(new Error('unreachable')));
    const { response, ctx } = await send(ONE);
    await expect(waitOnExecutionContext(ctx)).resolves.toBeUndefined();
    expect(response.status).toBe(204);
  });
});

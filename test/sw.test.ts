// Intent: the plan's plain message when there is no signal, which needs the page itself to open on a
// weak signal that never answers.
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('opens the stored page when the network has not answered after 3 seconds', async () => {
  vi.useFakeTimers();
  const handlers: Record<string, (event: unknown) => void> = {};
  vi.stubGlobal('self', { addEventListener: (type: string, handler: (event: unknown) => void) => (handlers[type] = handler) });
  vi.stubGlobal('caches', { match: async () => new Response('stored page'), open: async () => ({ put: async () => {} }) });
  vi.stubGlobal('fetch', () => new Promise<Response>(() => {}));
  // @ts-expect-error The page's own script is plain JavaScript.
  await import('../public/sw.js');
  let answer: Promise<Response> | undefined;
  handlers.fetch!({
    request: new Request('https://metro.example/'),
    respondWith: (response: Promise<Response>) => (answer = response),
    waitUntil: () => {},
  });
  let shown: string | undefined;
  void answer!.then(async (response) => (shown = await response.text()));
  await vi.advanceTimersByTimeAsync(3000);
  expect(shown).toBe('stored page');
});

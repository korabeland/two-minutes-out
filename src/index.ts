// The page itself is public static files that hold no data; under /api, counts go to the counting code and the rest
// to the store.
import { count } from './count';
import type { Env } from './store';

export { Store } from './store';

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const { pathname } = new URL(request.url);
    // Ahead of the store: a visitor who is not signed in is counted, and nothing about a count is kept here.
    if (pathname === '/api/count') return count(request, env, ctx);
    if (pathname.startsWith('/api/'))
      return env.STORE.get(env.STORE.idFromName('owner')).fetch(request);
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;

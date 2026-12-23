// The page itself is public static files that hold no data; everything under /api goes to the store.
import type { Env } from './store';

export { Store } from './store';

export default {
  async fetch(request, env): Promise<Response> {
    if (new URL(request.url).pathname.startsWith('/api/'))
      return env.STORE.get(env.STORE.idFromName('owner')).fetch(request);
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;

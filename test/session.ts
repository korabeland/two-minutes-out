// Calls the store as a signed-in owner, or as anyone else, for tests run inside the Worker.
import { env, runInDurableObject, SELF } from 'cloudflare:test';
import { SESSION_LIFE, type Env } from '../src/store';

export const ORIGIN = 'https://metro.example';
const TOKEN = 'ab'.repeat(32);
export const SESSION = `__Host-session=${TOKEN}`;
const bindings = env as unknown as Env;
export const store = () => bindings.STORE.get(bindings.STORE.idFromName('owner'));

export async function signIn() {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(TOKEN));
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  await runInDurableObject(store(), (_, state) => {
    state.storage.sql.exec('INSERT OR REPLACE INTO sessions VALUES (?, ?)', hash, Date.now() + SESSION_LIFE);
  });
}

export const call = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) =>
  SELF.fetch(`${ORIGIN}/api/${path}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { origin: ORIGIN, cookie: SESSION, ...headers },
  });

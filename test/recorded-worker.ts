// The real Worker with WMATA replaced by made-up test replies, for runs in a local browser.
import { madeUpWmata } from './recorded';

const real = globalThis.fetch;
globalThis.fetch = ((url: RequestInfo, init?: RequestInit) =>
  String(url).startsWith('https://api.wmata.com/') ? madeUpWmata(String(url), init) : real(url, init)) as typeof fetch;

export { default, Store } from '../src/index';

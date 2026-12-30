// Asks the published app what only a working one answers. The publish job runs this after publishing, and a failure
// turns its run red. Nothing is rolled back: AGENTS.md says how to go back. It cannot tell whether Metro's data works.
// node scripts/live.mjs [address]
import app from '../app-name.json' with { type: 'json' };

/** The published app's address, which this check keeps here only. */
const ADDRESS = 'https://two-minutes-out.korabeland.workers.dev';
const TRIES = 3;
/** Milliseconds. Before the first try too: a publish can take some seconds to replace the old version everywhere. */
const PAUSE = 10_000;

/** What is wrong with the app at `address`, asked as a stranger, or undefined when nothing is. */
export async function wrong(address, ask = fetch) {
  const get = async (path) => {
    const response = await ask(new URL(path, address), { signal: AbortSignal.timeout(10_000) });
    return { status: response.status, body: await response.text() };
  };
  const json = (body) => {
    try {
      return JSON.parse(body);
    } catch {
      return undefined;
    }
  };
  try {
    const page = await get('/');
    if (page.status !== 200 || !page.body.includes(`<title>${app.name}</title>`)) return `the page did not open (${page.status})`;
    const status = await get('/api/auth/status');
    if (status.status !== 200 || json(status.body)?.signedIn !== false) return `sign-in status was not answered (${status.status})`;
    const board = await get('/api/board');
    if (board.status !== 401 || json(board.body)?.error !== 'signed_out') return `a stranger was not refused the trains (${board.status})`;
  } catch (error) {
    return `no answer: ${error.cause?.message || error.cause?.code || error.message}`;
  }
}

/** Whether one of the tries finds nothing wrong. */
export async function live(address, { ask = fetch, wait = () => new Promise((r) => setTimeout(r, PAUSE)), say = console.log } = {}) {
  for (let attempt = 1; attempt <= TRIES; attempt++) {
    await wait();
    const problem = await wrong(address, ask);
    say(`try ${attempt} of ${TRIES}: ${problem ?? `${address} is live`}`);
    if (!problem) return true;
  }
  return false;
}

if (import.meta.main) {
  // Node allows each of a name's addresses 250 ms to connect, then reports a healthy app on a slower line as ETIMEDOUT.
  // Imported here because the tests load this file where there is no node:net.
  (await import('node:net')).setDefaultAutoSelectFamilyAttemptTimeout(2000);
  if (!(await live(process.argv[2] ?? ADDRESS))) {
    // GitHub shows a line starting this way at the top of the run.
    console.log('::error::The live check failed. The new version is still the live one; see "Publishing" in AGENTS.md to go back.');
    process.exitCode = 1;
  }
}

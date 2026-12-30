// Intent: the ask that after each publish a check opens the page, asks for the sign-in status and confirms a stranger
// is refused, tries three times, and fails otherwise. The browser journey runs the same check against the real app.
import { expect, it } from 'vitest';
import app from '../app-name.json';
// @ts-expect-error The script is plain JavaScript.
import { live } from '../scripts/live.mjs';

/** A published app as a stranger sees it, with the trains answered as told. */
const published = (board: () => Response) => async (url: URL) => {
  if (url.pathname === '/') return new Response(`<title>${app.name}</title>`);
  if (url.pathname === '/api/auth/status') return Response.json({ signedIn: false, hasPasskey: true });
  return board();
};
const refused = () => Response.json({ error: 'signed_out' }, { status: 401 });
const check = async (board: () => Response) => {
  const said: string[] = [];
  const passed = await live('https://metro.example', { ask: published(board), wait: async () => {}, say: (line: string) => said.push(line) });
  return { passed, said };
};

it('fails after three tries when a stranger is given the trains', async () => {
  const { passed, said } = await check(() => Response.json({ routes: [] }));
  expect(passed).toBe(false);
  expect(said).toEqual([1, 2, 3].map((n) => `try ${n} of 3: a stranger was not refused the trains (200)`));
});

it('passes when only the third try finds the app well', async () => {
  let asked = 0;
  const { passed, said } = await check(() => (++asked < 3 ? new Response('down', { status: 503 }) : refused()));
  expect(passed).toBe(true);
  expect(said).toHaveLength(3);
});

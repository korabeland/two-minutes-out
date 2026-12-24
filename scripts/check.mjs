// Runs the project's checks side by side and fails if any one of them fails. Each part is its own process, so the
// browser journey's two halves each start their own Worker, port and data. Every part's result is printed as it
// finishes, and a part that fails has its whole output printed too. npm run check runs this, and publishing waits
// for it.
import { spawn } from 'node:child_process';

const parts = [
  { name: 'typecheck', command: 'npm', args: ['run', '-s', 'typecheck'] },
  { name: 'unit tests', command: 'npm', args: ['run', '-s', 'test'] },
  { name: 'browser journey, routes and sign-in', command: process.execPath, args: ['test/e2e-routes.mjs'] },
  { name: 'browser journey, bus stops', command: process.execPath, args: ['test/e2e-buses.mjs'] },
];

/** Starts one part and resolves with its exit code, its output and how long it took. */
function run({ command, args }) {
  const started = Date.now();
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (piece) => (output += piece));
  child.stderr.on('data', (piece) => (output += piece));
  return new Promise((resolve) => {
    child.on('error', (error) => resolve({ code: 1, output: error.message, seconds: (Date.now() - started) / 1000 }));
    child.on('close', (code) => resolve({ code, output, seconds: (Date.now() - started) / 1000 }));
  });
}

const started = Date.now();
const results = await Promise.all(
  parts.map(async (part) => {
    const result = await run(part);
    const verdict = result.code === 0 ? 'passed' : `FAILED (exit ${result.code})`;
    console.log(`${verdict}: ${part.name}, ${result.seconds.toFixed(1)} s`);
    if (result.code !== 0) console.log(result.output);
    return { ...part, ...result };
  }),
);

const failed = results.filter(({ code }) => code !== 0);
console.log(`${((Date.now() - started) / 1000).toFixed(1)} s together`);
if (failed.length) {
  console.log(`check failed: ${failed.map(({ name }) => name).join('; ')}`);
  process.exit(1);
}
console.log('check passed: every part');

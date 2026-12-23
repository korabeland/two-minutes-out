// Intent: the ask to back off on errors and show how old the data is.
import { expect, it } from 'vitest';
// @ts-expect-error The page's own script is plain JavaScript.
import { age, delayAfter } from '../public/refresh.js';

it('waits longer after each failure, up to five minutes', () => {
  expect([0, 1, 2, 3, 4, 20].map(delayAfter)).toEqual([25_000, 50_000, 100_000, 200_000, 300_000, 300_000]);
});

it('words the age of the data', () => {
  expect([1, 40, 150].map(age)).toEqual(['1 second', '40 seconds', '2 min']);
});

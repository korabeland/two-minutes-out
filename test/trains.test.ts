// Intent: the approved design shows trains moving toward the rider, so a train keeps its place in the
// drawing from one read to the next and stands between the stations it is between.
import { expect, it } from 'vitest';
// @ts-expect-error The page's own script is plain JavaScript.
import { coming, whereabouts } from '../public/trains.js';

const train = (min: string) => ({ line: 'RD', destination: 'Oak Gate', min });
const at = (seconds: number) => 1_800_000_000_000 + seconds * 1000;

it('follows each train to the next read, after the first of them has left', () => {
  const first = coming([train('ARR'), train('6'), train('14')], at(0), at(0));
  const next = coming([train('5'), train('13'), train('22')], at(75), at(75), first);
  expect(next.map(({ id }: { id: string }) => id)).toEqual([first[1].id, first[2].id, expect.any(String)]);
  expect(first.map(({ id }: { id: string }) => id)).not.toContain(next[2].id);
});

it('counts the minutes down between reads and drops a train that has left', () => {
  const now = coming([train('1'), train('6')], at(0), at(125));
  expect(now.map(({ minutes }: { minutes: number }) => minutes)).toEqual([4]);
});

it.each([
  ['halfway between two stations', [[2, 60], [3, 180]], 120, 2.5],
  ['at a station it is standing in', [[2, 60], [3, 180]], 70, 2],
  ['before the first station shown', [[0, 240]], 0, -2],
  ['nowhere once it has left the last one', [[2, 60]], 100, null],
])('places a train %s', (_, calls, elapsed, row) => {
  expect(whereabouts(calls, elapsed)).toBe(row);
});

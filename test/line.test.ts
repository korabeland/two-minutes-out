// Intent: the approved design draws each route as a line with 45-degree bends and shows its trains moving
// toward the rider.
import { expect, it } from 'vitest';
// @ts-expect-error The page's own script is plain JavaScript.
import { across, sketch, strip } from '../public/line.js';

const route = { legs: [{ lines: ['OR', 'SV'], stops: ['A', 'B', 'C'] }, { lines: ['GR'], stops: ['C', 'D'] }] };

/** The angle of each straight piece of an SVG path, in degrees. */
const angles = (d: string) => {
  const pieces = [...d.matchAll(/([MLQ])([^MLQ]+)/g)].map(([, letter, numbers]) => ({ letter, at: numbers!.trim().split(' ').map(Number) }));
  return pieces.slice(1).flatMap(({ letter, at }, i) => {
    const [x, y] = pieces[i]!.at.slice(-2);
    const [dx, dy] = [at[0]! - x!, at[1]! - y!];
    return letter === 'L' && Math.hypot(dx, dy) > 1 ? [Math.round((Math.atan2(dy, dx) * 180) / Math.PI)] : [];
  });
};

it.each([
  ['a saved route', across(route, 393), [0, 45]],
  ['a saved route on a narrow phone', across(route, 320), [0, 45]],
  ['a new route', sketch(route, 393), [0, 45]],
  ['an open route', strip(route, [20, 61, 102, 143, 184, 225], 1, 250), [45, 90, 135]],
])('bends only by 45 degrees for %s', (_, drawing, expected) => {
  const seen = new Set(drawing.strokes.flatMap((stroke: { d: string }) => angles(stroke.d)));
  expect([...seen].sort((a: any, b: any) => a - b)).toEqual(expected);
});

it('brings a train closer each minute, up to the ring where the rider gets on', () => {
  const places = [12, 8, 4, 1, 0].map((minutes) => {
    const drawing = across({ ...route, trains: [{ id: 'a', minutes }] }, 393);
    return { train: drawing.trains[0].at[0], ring: drawing.at.from[0] };
  });
  const ring = places[0]!.ring;
  const x = places.map(({ train }) => train);
  expect(x).toEqual([...x].sort((a, b) => a - b));
  expect(new Set(x).size).toBe(5);
  expect(x[0]).toBeGreaterThan(0);
  expect(x.at(-1)).toBeLessThan(ring);
});

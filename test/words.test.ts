// Intent: the approved design never tells anything by color alone, reads each route aloud as line, minutes
// and stations, and shows a delay as a warning but planned work as a quiet note.
import { expect, it } from 'vitest';
// @ts-expect-error The page's own script is plain JavaScript.
import { notices, spoken } from '../public/words.js';

const route = {
  name: 'Gym',
  from: 'Prairie Fields',
  to: 'Rhode Island Ave',
  legs: [
    { lines: ['RD'], stops: ['Prairie Fields', 'Cedar Row'] },
    { lines: ['GR', 'YL'], stops: ['Cedar Row', 'Rhode Island Ave'] },
  ],
  changes: ['Cedar Row'],
  trains: [{ line: 'RD', destination: 'Oak Gate', min: '4', sure: true }],
};

it('reads a route aloud as its line, minutes and stations', () => {
  expect(spoken({ route, next: route.trains, lead: { big: '4', unit: 'min', then: ['12', '20'] }, notices: {} })).toBe(
    'Gym. Red Line to Oak Gate, 4 minutes, then 12 and 20 minutes. Prairie Fields to Rhode Island Avenue, change at Cedar Row for Green or Yellow.',
  );
});

it.each([
  ['Red Line: Trains are single tracking between two stations because of a track problem.', 'Service disrupted on the Red Line', null],
  ['Red Line: Residual delays in both directions after an earlier train problem.', 'Delays on the Red Line', null],
  ['Green Line: No trains between two stations. Shuttle buses replace them.', 'Service disrupted on the Green Line', null],
  ['Red Line: Trains run every 12 minutes on weekends. No delays are expected.', null, 'Alert for the Red Line'],
])('tells a delay from a planned notice: %s', (description, slow, other) => {
  const line = description.startsWith('Red') ? 'RD' : 'GR';
  const found = notices({ ...route, delays: [{ lines: [line, 'BL'], description }] });
  expect([found.slow?.title ?? null, found.other?.title ?? null]).toEqual([slow, other]);
  expect(found.broken).toEqual(slow ? [line] : []);
});

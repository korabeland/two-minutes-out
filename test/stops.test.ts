// Intent, from the approved plan for bus stops: one search box takes a corner in any order and spelling, a bus or
// the number on the stop's sign; the name filled in can be saved as it stands. From the ask that no chosen bus goes
// missing with nothing said, and that the screen never says there is no bus when it does not know: the sentence of
// a stop in the cases the browser journey does not set up. The corners and buses are made up.
import { expect, it } from 'vitest';
// @ts-expect-error The page's own script is plain JavaScript.
import { find, index, nameFor } from '../public/find.js';
// @ts-expect-error The page's own script is plain JavaScript.
import { stopView } from '../public/stops.js';

const corners = index([
  ['1400 Park Rd', [['9000010', ['M20']]]],
  ['14th St and Park Rd NW', [['9000001', ['D50', 'D5X']], ['9000002', ['D50']]]],
  ['Cloud Ave and Rain St NW', [['9000005', ['D70', 'D74']]]],
  ['Rainbow Ln and Meadow Ln', [['9000011', ['M20']]]],
  ['22 St NW', [['9000012', ['D80']]]],
  ['N Thunder Ave', [['9000013', ['M20']]]],
]);

it.each([
  ['the streets the other way around', 'park 14th', '14th St and Park Rd NW'],
  ['words spelled out and joined', '14 Street & Park Road', '14th St and Park Rd NW'],
  ['a word that joins them', 'rain at cloud', 'Cloud Ave and Rain St NW'],
  ['a bus', 'd74', 'Cloud Ave and Rain St NW'],
  ['the number on the sign', '9000011', 'Rainbow Ln and Meadow Ln'],
  ['a word not typed to its end', 'mead', 'Rainbow Ln and Meadow Ln'],
])('finds a corner by %s', (_, typed, name) => {
  expect(find(corners, typed)[0]?.name).toBe(name);
});

// A fault once seen: "No stop matches" in the middle of a word that found the corner once it was typed.
it.each([
  ['14th street and park road', '14th St and Park Rd NW'],
  ['22nd street', '22 St NW'],
  ['cloud avenue northwest at rain', 'Cloud Ave and Rain St NW'],
  ['bus stop at north thunder', 'N Thunder Ave'],
  ['stop 9000011', 'Rainbow Ln and Meadow Ln'],
])('finds a corner at every letter on the way to "%s"', (typed, name) => {
  const names = [...typed].map((_, i) => find(corners, typed.slice(0, i + 1))?.map((corner: { name: string }) => corner.name) ?? 'nothing typed yet');
  expect(names.filter((found) => !found.length)).toEqual([]);
  expect(names.at(-1)[0]).toBe(name);
});

it('lists a corner with the very word typed before one that only begins with it', () => {
  expect(find(corners, 'rain').map(({ name }: { name: string }) => name)).toEqual(['Cloud Ave and Rain St NW', 'Rainbow Ln and Meadow Ln']);
  expect(find(corners, '14 park')[0].name).toBe('14th St and Park Rd NW');
});

it('finds nothing for a word no corner has', () => {
  expect(find(corners, 'rain zebra')).toEqual([]);
});

it.each([
  ['3636 Cloud Ave', 'Cloud Ave bus'],
  ['Cloud Mountain Parkway NW and Rain St NW', 'Cloud Mountain bus'],
])('names the stop at %s "%s", within the 18 characters the server takes', (corner, name) => {
  expect(nameFor(corner)).toBe(name);
});

const NOW = Date.parse('2026-12-23T12:00:00-05:00');
const bus = (number: string, destination: string, minutes: number) => ({ bus: number, destination, at: NOW / 1000 + minutes * 60 });
const stop = { stop: '9000005', name: 'Home', corner: 'Cloud Ave and Rain St NW', direction: 'South', listed: true, buses: ['D70', 'D74'], arrivals: [], quiet: [], timetable: [] };
const quiet = (number: string, ends = false) => ({ bus: number, next: null, ends });
const D70 = [bus('D70', 'Archives', 6)];
const WHERE = 'Cloud Avenue and Rain Street NW, southbound.';

it.each([
  ['a bus at the stop', { buses: ['D70'], arrivals: [bus('D70', 'Archives', 0), bus('D70', 'Archives', 1)], timetable: null }, null,
    'Home. D70 to Archives, arriving now, then D70 in 1 minute.'],
  ['a chosen bus missing while the timetable is not read', { arrivals: D70, quiet: [quiet('D74')], timetable: null }, null,
    'Home. D70 to Archives, 6 minutes. No live D74 now. The timetable could not be read.'],
  ['a chosen bus that now only ends here', { arrivals: D70, quiet: [quiet('D74', true)] }, null,
    'Home. D70 to Archives, 6 minutes. D74 only ends here, so you cannot board it.'],
  ['only buses that end here', { quiet: [quiet('D70', true), quiet('D74', true)] }, null,
    'Home. No bus to board here. D70 and D74 only end here, so you cannot board them.'],
  ['no live bus while the timetable is not read', { quiet: [quiet('D70'), quiet('D74')], timetable: null }, null,
    'Home. No live bus now. The timetable could not be read, so a later bus is not known.'],
  ['neither live times nor a timetable read', { quiet: [quiet('D70'), quiet('D74')], timetable: null }, 'unavailable',
    'Home. Metro’s bus list is not answering. No bus times.'],
])('says no more than is known of %s', (_, answer, unread, words) => {
  const view = stopView({ ...stop, ...answer }, { readAt: unread ? null : NOW, unread, offline: false, now: NOW });
  expect(view.spoken).toBe(`${words} ${WHERE}`);
});

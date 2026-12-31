// Intent: the plan that each saved route shows its next trains, including trains that run past their
// line's usual ends, whether the route or the train's destination is the part out there. Some Silver trains run to Glimmer Commons and some Yellow to Opal Terrace;
// the test data holds neither, so those two signs are written here.
// From the check that found faults passing every test: a sign cut short that fits two stations is not guessed.
import { expect, it } from 'vitest';
import { Network } from '../src/routes';
import { Wmata, type Prediction } from '../src/wmata';
import { madeUpWmata } from './recorded';

const wmata = new Wmata('test-metro-key', madeUpWmata);
const train = (line: string, destinationName: string, destinationCode: string | null): Prediction => ({
  station: '',
  line,
  destinationName,
  destinationCode,
  min: '5',
  cars: '8',
  platform: '1',
});

it.each([
  ['Mesa Commons to Quarry Point, a sign that fits several stations', 'D05', 'D11', train('OR', 'Glimmer', null), 'unknown'],
  ['Rowan Commons to Fennel Hill', 'N12', 'C01', train('SV', 'Glimmer Commons', 'D13'), 'yes'],
  ['Fennel Hill to Rowan Commons', 'C01', 'N12', train('SV', 'Glimmer Commons', 'D13'), 'no'],
  ['Rowan Commons to Fennel Hill, sign only', 'N12', 'C01', train('SV', 'GlimmerCommons', null), 'yes'],
  ['Rowan Commons to Thistle Gate', 'N12', 'G05', train('SV', 'Glimmer Commons', 'D13'), 'no'],
  ['Reef Park to Cedar Row', 'C15', 'F01', train('YL', 'Opal Terrace', 'E10'), 'yes'],
  ['Cedar Row to Reef Park', 'F01', 'C15', train('YL', 'Opal Terrace', 'E10'), 'no'],
  ['Glimmer Commons to Fennel Hill', 'D13', 'C01', train('SV', 'Rowan Commons', 'N12'), 'yes'],
  ['Opal Terrace to L’Enfant Plaza', 'E10', 'F03', train('YL', 'Reef Park', 'C15'), 'yes'],
  ['L’Enfant Plaza to Quarry Point', 'D03', 'D11', train('SV', 'Glimmer Commons', 'D13'), 'yes'],
  ['L’Enfant Plaza to Quarry Point, ThistleGate train', 'D03', 'D11', train('SV', 'Thistle Gate', 'G05'), 'no'],
  ['L’Enfant Plaza to Opal Terrace', 'F03', 'E10', train('YL', 'Reef Park', 'C15'), 'no'],
  ['Rowan Hill to L’Enfant Plaza, Blue train', 'C07', 'F03', train('BL', 'Thistle Gate', 'G05'), 'no'],
])('judges a train for %s', async (_, from, to, sign, expected) => {
  const network = new Network(await wmata.stations(), await wmata.lineStations());
  const [leg] = network.legs(from, to)!;
  expect(network.serves(leg!, sign)).toBe(expected);
});

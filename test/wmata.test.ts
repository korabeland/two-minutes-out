// Intent: the ask that one server module reads stations, next trains, incidents, elevator
// outages, fare, and each train's time at the stops ahead, and copes with rows lacking a
// destination or line. Expected values were read from the test data with a separate reader.
import { describe, expect, it } from 'vitest';
import tripUpdates from './fixtures/trip-updates.bin';
import vehiclePositions from './fixtures/vehicle-positions.bin';
import { parseTripUpdates, parseVehiclePositions, Wmata, WmataError } from '../src/wmata';
import { madeUpWmata } from './recorded';

const wmata = new Wmata('test-metro-key', madeUpWmata);

describe('the real-time rail feeds', () => {
  it('give the trip, vehicle and time at each stop ahead', () => {
    const trips = parseTripUpdates(new Uint8Array(tripUpdates));
    expect(trips).toHaveLength(97);
    expect(trips[1]).toMatchObject({ tripId: '67373922_49778', vehicleId: '101' });
    expect(trips[1]!.stops).toHaveLength(27);
    expect(trips[1]!.stops.slice(0, 2)).toEqual([
      { station: 'A15', arrival: null, departure: 1797951520 },
      { station: 'A14', arrival: 1797954212, departure: null },
    ]);
  });

  it('give the time WMATA made the trip updates', async () => {
    const feed = new Wmata('test-metro-key', async () => new Response(tripUpdates));
    expect((await feed.tripFeed()).at).toBe(1797933618);
  });

  it('give each vehicle its trip, station and time', () => {
    const vehicles = parseVehiclePositions(new Uint8Array(vehiclePositions));
    expect(vehicles).toHaveLength(74);
    expect(vehicles[1]).toEqual({ tripId: '50827745_78843', vehicleId: '858', station: 'F03', timestamp: 1797933618 });
  });
});

describe('the JSON feeds', () => {
  it('keep a train with no destination code and one with no line', async () => {
    const trains = await wmata.nextTrains(['B03']);
    expect(trains).toHaveLength(6);
    expect(trains[0]).toMatchObject({ line: 'RD', destinationName: 'Yarrow Cmmns', destinationCode: null, min: '5' });
    expect(trains[5]).toMatchObject({ line: null, min: null, cars: null });
  });

  it('leave out a train length WMATA does not know', async () => {
    const trains = await wmata.nextTrains(['B10']);
    expect(trains.filter((t) => t.destinationName === 'Yarrow Commons' && t.min === '7').map((t) => t.cars)).toEqual(['8', null]);
  });

  it('report elevators and leave out escalators', async () => {
    const outages = await wmata.elevatorOutages();
    expect(outages.map((o) => o.station)).toEqual(['A14', 'B01', 'B11', 'D06', 'E09', 'G03', 'N07']);
  });

  it('give travel time and fare', async () => {
    expect(await wmata.travelInfo('A01', 'C15')).toEqual({ minutes: 27, peakFare: 5.25, offPeakFare: 2.75 });
  });

  it('name a missing key and a refused key differently', async () => {
    await expect(new Wmata(undefined, madeUpWmata).stations()).rejects.toEqual(new WmataError('missing_key'));
    const refusing = new Wmata('wrong', async () => new Response('', { status: 401 }));
    await expect(refusing.stations()).rejects.toEqual(new WmataError('rejected_key'));
  });

  it('send the key in a header and never in the address', async () => {
    const seen: string[] = [];
    await new Wmata('test-metro-key', (url, init) => {
      seen.push(url, new Headers(init.headers).get('api_key')!);
      return madeUpWmata(url, init);
    }).stations();
    expect(seen).toEqual(['https://api.wmata.com/Rail.svc/json/jStations', 'test-metro-key']);
  });
});

// Stands in for api.wmata.com with made-up test replies in the same formats as its feeds.
import { tripFeed } from './feed';
import elevators from './fixtures/elevators.json';
import incidents from './fixtures/incidents.json';
import predictions from './fixtures/predictions.json';
import standardRoutes from './fixtures/standard-routes.json';
import stations from './fixtures/stations.json';
import travel from './fixtures/travel-a01-c15.json';

export async function madeUpWmata(url: string, init: RequestInit = {}): Promise<Response> {
  const { pathname, searchParams } = new URL(url);
  if (!new Headers(init.headers).get('api_key')) return new Response('no key', { status: 401 });
  if (pathname === '/Rail.svc/json/jStations') return Response.json(stations);
  if (pathname === '/TrainPositions/StandardRoutes') return Response.json(standardRoutes);
  if (pathname === '/Incidents.svc/json/Incidents') return Response.json(incidents);
  if (pathname === '/Incidents.svc/json/ElevatorIncidents') return Response.json(elevators);
  if (pathname === '/Rail.svc/json/jSrcStationToDstStationInfo') {
    const known = searchParams.get('FromStationCode') === 'A01' && searchParams.get('ToStationCode') === 'C15';
    return Response.json(known ? travel : { StationToStationInfos: [] });
  }
  if (pathname === '/gtfs/rail-gtfsrt-tripupdates.pb') return new Response(madeUpTrains(Math.floor(Date.now() / 1000)));
  const next = /^\/StationPrediction\.svc\/json\/GetPrediction\/(.+)$/.exec(pathname);
  if (next) {
    const codes = next[1]!.split(',');
    return Response.json({ Trains: predictions.Trains.filter((t) => codes.includes(t.LocationCode)) });
  }
  return new Response('no made-up reply for this request', { status: 404 });
}

/** One Red Line train that is always 14 minutes from Prairie Fields, matching the made-up next trains. */
function madeUpTrains(now: number) {
  const leaves = now + 14 * 60;
  return tripFeed(now, [
    {
      trip: 'made-up-trip',
      train: '901',
      stops: [
        ['A03', null, leaves],
        ['B01', leaves + 360, null],
        ['B03', leaves + 600, null],
        ['B11', leaves + 1500, null],
      ],
    },
  ]);
}

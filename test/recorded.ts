// Stands in for api.wmata.com with made-up test replies in the same formats as its feeds.
import { busFeed, busSchedule, busStops, madeUpArrivals } from './bus-data';
import elevators from './fixtures/elevators.json';
import incidents from './fixtures/incidents.json';
import predictions from './fixtures/predictions.json';
import standardRoutes from './fixtures/standard-routes.json';
import stations from './fixtures/stations.json';
import travel from './fixtures/travel-a01-c15.json';
import { madeUpTrips, tripFeed } from './trips';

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
  if (pathname === '/gtfs/rail-gtfsrt-tripupdates.pb') return new Response(tripFeed(madeUpTrips(), Date.now()));
  const next = /^\/StationPrediction\.svc\/json\/GetPrediction\/(.+)$/.exec(pathname);
  if (next) {
    const codes = next[1]!.split(',');
    return Response.json({ Trains: predictions.Trains.filter((t) => codes.includes(t.LocationCode)) });
  }
  if (pathname === '/Bus.svc/json/jStops') return Response.json(busStops);
  if (pathname === '/Bus.svc/json/jStopSchedule')
    return Response.json(busSchedule(searchParams.get('StopID')!, searchParams.get('Date')!));
  if (pathname === '/gtfs/bus-gtfsrt-tripupdates.pb') {
    const now = Math.floor(Date.now() / 1000);
    return new Response(busFeed(now, madeUpArrivals(now)));
  }
  return new Response('no made-up reply for this request', { status: 404 });
}

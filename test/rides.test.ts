// Intent: the ask to tap a train on a saved route and have the server follow it to the end station
// with the page closed, saving one audit: promised and actual departure and arrival, minutes late
// against the arrival promised at the start, train and cars. A repeated alarm changes nothing; an
// error still sets the next alarm; one ride at a time, ending on arrival, on Stop or after 3 hours;
// a train that disappears leaves an incomplete ride. Audits can be corrected, deleted and exported
// as CSV with one row per ride. The trains here are made up.
import { abortAllDurableObjects, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tripFeed, type MadeUpTrip } from './feed';
import { madeUpWmata } from './recorded';
import { call, signIn, store } from './session';

/** 2:00:00 pm in Washington on 4 January 2057, ahead of any real clock so no alarm fires by itself. */
const T = 2745860400;
let feed: { at: number; trips: MadeUpTrip[] } | null;

/** A Red Line train from Prairie Fields (A03) through Cedar Row (B01) and Nimbus Hill (B03) to Oak Gate (B11). */
const train = (leaves: number, arrives: number, { trip = 'trip-1', number = '901' } = {}): MadeUpTrip => ({
  trip,
  train: number,
  stops: [
    ['A03', null, leaves],
    ['B03', arrives, null],
    ['B11', arrives + 900, null],
  ],
});

const api = async (path: string, method = 'GET', body?: unknown) => (await call(path, method, body)).json() as any;
const rides = async () => (await api('rides')).rides;

/** Moves the clock to `seconds` after T, and runs the alarm that reads the feed. */
async function reading(seconds: number, trips: MadeUpTrip[] | null) {
  vi.setSystemTime((T + seconds) * 1000);
  feed = trips && { at: T + seconds, trips };
  return runDurableObjectAlarm(store());
}

const tapped = { line: 'RD', destination: 'Oak Gate', min: '14', cars: '8' };
let route: number;

async function start(trips: MadeUpTrip[] = [train(T + 840, T + 1440)]) {
  feed = { at: Math.floor(Date.now() / 1000), trips };
  return call('rides', 'POST', { route, ...tapped });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T * 1000);
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (!url.endsWith('/rail-gtfsrt-tripupdates.pb')) return madeUpWmata(url, init);
    return feed ? new Response(tripFeed(feed.at, feed.trips)) : new Response('down', { status: 500 });
  });
  await runInDurableObject(store(), async (_, state) => {
    state.storage.sql.exec('DELETE FROM routes; DELETE FROM sessions; DELETE FROM kept; DELETE FROM rides; DELETE FROM readings;');
    await state.storage.deleteAlarm();
  });
  await abortAllDurableObjects();
  await signIn();
  route = (await api('routes', 'POST', { from: 'A03', to: 'B03' })).routes[0].id;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const alarmSet = () => runInDurableObject(store(), async (_, state) => (await state.storage.getAlarm()) !== null);

describe('a followed ride', () => {
  it('ends on arrival with the promised and actual times and the minutes late', async () => {
    expect((await start()).status).toBe(200);
    // Leaves 30 seconds late; the arrival then slips, and Metro moves the train to another trip ID.
    await reading(880, [train(T + 870, T + 1500)]);
    await reading(1200, [train(T + 1100, T + 1620, { number: '555' }), train(T + 870, T + 1640, { trip: 'trip-2' })]);
    await reading(1660, [train(T + 870, T + 1650, { trip: 'trip-2' })]);
    expect((await rides())[0].status).toBe('running');
    // The arrival stops moving and is now 70 seconds past.
    await reading(1720, [train(T + 870, T + 1650, { trip: 'trip-2' })]);

    expect((await rides())[0]).toMatchObject({
      status: 'arrived',
      from: 'Prairie Fields',
      to: 'Nimbus Hill',
      train: '901',
      cars: '8',
      promisedDeparture: T + 840,
      actualDeparture: T + 870,
      promisedArrival: T + 1440,
      actualArrival: T + 1650,
      // 210 seconds.
      minutesLate: 4,
    });
    expect(await alarmSet()).toBe(false);
  });

  it('keeps the train once a number replaces the stand-in shown before it leaves', async () => {
    await start([train(T + 840, T + 1440, { number: 'A1540500' })]);
    await reading(20, [train(T + 840, T + 1440, { number: '345' })]);
    expect((await rides())[0]).toMatchObject({ status: 'running', train: '345', missing: false });
  });

  it('keeps the train when Metro renumbers it mid-run, but not another given its trip', async () => {
    await start();
    await reading(900, [train(T + 840, T + 1440)]);
    await reading(920, [train(T + 840, T + 1460, { number: '006' })]);
    expect((await rides())[0]).toMatchObject({ train: '006', missing: false });
    await reading(940, [train(T + 840, T + 2000, { number: '300' })]);
    expect((await rides())[0]).toMatchObject({ train: '006', missing: true });
  });

  it('is not changed by a repeated alarm', async () => {
    await start();
    await reading(20, [train(T + 840, T + 1440)]);
    const id = (await rides())[0].id;
    const before = [await rides(), await api(`rides/${id}/log`)];
    await reading(21, [train(T + 840, T + 1500)]);
    expect([await rides(), await api(`rides/${id}/log`)]).toEqual(before);
    expect(await alarmSet()).toBe(true);
  });

  it('sets the next alarm when the feed cannot be read, and reads again after it', async () => {
    await start();
    for (const seconds of [20, 40, 60, 80, 100, 120, 140]) await reading(seconds, null);
    expect(await alarmSet()).toBe(true);
    await reading(160, [train(T + 840, T + 1500)]);
    expect((await rides())[0]).toMatchObject({ status: 'running', readAt: (T + 160) * 1000 });
  });

  it('survives one reading without the train', async () => {
    await start();
    await reading(20, []);
    expect((await rides())[0]).toMatchObject({ status: 'running', missing: true });
    await reading(40, [train(T + 840, T + 1440)]);
    expect((await rides())[0]).toMatchObject({ status: 'running', missing: false });
  });

  it('is incomplete, not late, when the train is gone for two minutes before arriving', async () => {
    await start();
    await reading(900, [train(T + 840, T + 1440)]);
    await reading(920, []);
    await reading(1025, []);
    expect((await rides())[0].status).toBe('running');
    await reading(1040, []);
    expect((await rides())[0]).toMatchObject({
      status: 'incomplete',
      reason: 'lost',
      actualDeparture: T + 840,
      actualArrival: null,
      minutesLate: null,
    });
    expect(await alarmSet()).toBe(false);
  });

  it('arrives when the train leaves the feed just as it was due', async () => {
    await start();
    await reading(1420, [train(T + 840, T + 1440)]);
    await reading(1440, []);
    await reading(1560, []);
    expect((await rides())[0]).toMatchObject({ status: 'arrived', actualArrival: T + 1440, minutesLate: 0 });
  });

  it('does not take an old prediction for the arrival when the train vanished long before it', async () => {
    await start();
    await reading(1300, [train(T + 840, T + 1440)]);
    await reading(1400, []);
    await reading(1525, []);
    expect((await rides())[0]).toMatchObject({ status: 'incomplete', reason: 'lost', actualArrival: null });
  });

  it('claims no departure for a train last seen before it was due to leave', async () => {
    await start();
    await reading(20, [train(T + 840, T + 1440)]);
    await reading(900, []);
    await reading(1030, []);
    expect((await rides())[0]).toMatchObject({ status: 'incomplete', actualDeparture: null });
  });

  it('has arrived when stopped after the train got there', async () => {
    await start();
    await reading(1450, [train(T + 840, T + 1440)]);
    expect((await rides())[0].status).toBe('running');
    await call(`rides/${(await rides())[0].id}/stop`, 'POST', {});
    expect((await rides())[0]).toMatchObject({ status: 'arrived', actualArrival: T + 1440, minutesLate: 0 });
  });

  it('is incomplete, not late, when stopped early', async () => {
    await start();
    const { id } = (await rides())[0];
    vi.setSystemTime((T + 2000) * 1000);
    await call(`rides/${id}/stop`, 'POST', {});
    expect((await rides())[0]).toMatchObject({
      status: 'incomplete',
      reason: 'stopped',
      actualArrival: null,
      minutesLate: null,
    });
    expect(await alarmSet()).toBe(false);
  });

  it('ends after 3 hours', async () => {
    await start();
    await reading(3 * 3600 - 1, [train(T + 840, T + 20_000)]);
    expect((await rides())[0].status).toBe('running');
    await reading(3 * 3600 + 20, [train(T + 840, T + 20_000)]);
    expect((await rides())[0]).toMatchObject({ status: 'incomplete', reason: 'time_limit' });
    expect(await alarmSet()).toBe(false);
  });

  it('keeps its alarm when saving the reading fails', async () => {
    await start();
    await runInDurableObject(store(), async (_, state) => {
      const broken = () => {
        throw new Error('storage failed');
      };
      vi.spyOn(state.storage, 'transactionSync').mockImplementation(broken);
      const exec = state.storage.sql.exec.bind(state.storage.sql);
      vi.spyOn(state.storage.sql, 'exec').mockImplementation((query: string, ...values: any[]) =>
        query.startsWith('INSERT OR IGNORE INTO readings') ? broken() : exec(query, ...values),
      );
    });
    // Past 3 hours, where the ride is ended without a feed read.
    await reading(3 * 3600 + 20, null);
    expect(await alarmSet()).toBe(true);
    vi.restoreAllMocks();
    await reading(3 * 3600 + 40, null);
    expect((await rides())[0]).toMatchObject({ status: 'incomplete', reason: 'time_limit' });
  });

  it('is the only one', async () => {
    await start();
    const second = await start();
    expect([second.status, await second.json()]).toEqual([409, { error: 'ride_running' }]);
    expect(await rides()).toHaveLength(1);
  });
});

describe('the tapped train', () => {
  it('is the one with its destination and time, not a nearer one bound elsewhere', async () => {
    const elsewhere: MadeUpTrip = { trip: 'other', train: '700', stops: [['A03', null, T + 840], ['B03', T + 1400, null]] };
    await start([elsewhere, train(T + 1500, T + 2100, { number: '800' }), train(T + 900, T + 1500)]);
    expect((await rides())[0]).toMatchObject({ train: '901', promisedDeparture: T + 900 });
  });

  it('is not a short trip when its destination cannot be read', async () => {
    const short: MadeUpTrip = { trip: 'short', train: '700', stops: [['A03', null, T + 840], ['A01', T + 1100, null]] };
    feed = { at: Math.floor(Date.now() / 1000), trips: [short] };
    const response = await call('rides', 'POST', { route, ...tapped, destination: 'Nowhere Known' });
    expect([response.status, await response.json()]).toEqual([409, { error: 'no_train' }]);
  });

  it('is refused when the feed shows no train at that time', async () => {
    const response = await start([train(T + 1500, T + 2100)]);
    expect([response.status, await response.json()]).toEqual([409, { error: 'no_train' }]);
    expect(await rides()).toEqual([]);
    expect(await alarmSet()).toBe(false);
  });
});

describe('a saved audit', () => {
  beforeEach(async () => {
    await start();
    await reading(900, [train(T + 840, T + 1440)]);
    await reading(1600, [train(T + 840, T + 1500)]);
  });

  const only = async () => (await rides())[0];
  const csv = async () => (await (await call('rides.csv')).text()).trimEnd().split('\r\n');

  it('exports one row per ride', async () => {
    await start([train(T + 2440, T + 3040)]);
    await call(`rides/${(await only()).id}/stop`, 'POST', {});
    expect(await csv()).toEqual([
      'Date,From,To,Line,Train,Cars,Result,Promised departure,Actual departure,Promised arrival,Actual arrival,Minutes late',
      '2057-01-04,Prairie Fields,Nimbus Hill,RD,901,8,arrived,2057-01-04 14:14:00,2057-01-04 14:14:00,2057-01-04 14:24:00,2057-01-04 14:25:00,1',
      '2057-01-04,Prairie Fields,Nimbus Hill,RD,901,8,incomplete (stopped),2057-01-04 14:40:40,,2057-01-04 14:50:40,,',
    ]);
  });

  it('can be corrected, and its minutes late follow', async () => {
    const { id } = await only();
    await call(`rides/${id}`, 'PATCH', { actualArrival: T + 1800, cars: '6' });
    expect(await only()).toMatchObject({ actualArrival: T + 1800, cars: '6', minutesLate: 6 });
    await call(`rides/${id}`, 'PATCH', { actualArrival: null });
    expect(await only()).toMatchObject({ status: 'incomplete', minutesLate: null });
  });

  it('refuses a correction of anything else', async () => {
    const { id } = await only();
    const response = await call(`rides/${id}`, 'PATCH', { fromName: 'Elsewhere' });
    expect(response.status).toBe(400);
    expect((await only()).from).toBe('Prairie Fields');
  });

  it('cannot put a formula into the spreadsheet', async () => {
    await call(`rides/${(await only()).id}`, 'PATCH', { train: '=1+1', cars: 'a,"b' });
    expect((await csv())[1]).toContain(",'=1+1,\"a,\"\"b\",");
  });

  it('is deleted with its log', async () => {
    const { id } = await only();
    expect((await api(`rides/${id}/log`)).readings).not.toEqual([]);
    await call(`rides/${id}`, 'DELETE');
    expect(await rides()).toEqual([]);
    expect((await api(`rides/${id}/log`)).readings).toEqual([]);
    expect(await csv()).toHaveLength(1);
  });

  it('never carries the Metro key to the browser', async () => {
    for (const path of ['rides', 'rides.csv', `rides/${(await only()).id}/log`])
      expect(await (await call(path)).text()).not.toContain('test-metro-key');
  });
});

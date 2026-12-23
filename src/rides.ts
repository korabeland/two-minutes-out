// The ride being followed, the saved audits and each ride's log of readings.
import { advance, findTrain, reached, type Ending, type Followed, type Tapped } from './follow';
import type { Network, Leg } from './routes';
import type { Wmata } from './wmata';

export const EVERY = 20_000;
export const RIDE_LIMIT = 3 * 60 * 60 * 1000;
/** A reading this soon after the last is a repeated alarm, not the next one. */
const REPEAT = 10_000;

/** The parts of an audit the owner can correct. Times are Unix seconds. */
const TIMES = ['promisedDeparture', 'actualDeparture', 'promisedArrival', 'actualArrival'] as const;
const TEXTS = ['train', 'cars'] as const;

export interface Audit {
  id: number;
  status: 'running' | 'arrived' | 'incomplete';
  reason: 'lost' | 'stopped' | 'time_limit' | null;
  from: string;
  to: string;
  line: string | null;
  destination: string | null;
  train: string | null;
  cars: string | null;
  startedAt: number;
  promisedDeparture: number | null;
  actualDeparture: number | null;
  promisedArrival: number | null;
  actualArrival: number | null;
}

type Row = Omit<Audit, 'from' | 'to'> & { fromName: string; toName: string; followed: string | null; readAt: number | null };

/** Whole minutes past the promised arrival. Only a ride that arrived has an arrival time. */
export function minutesLate(audit: Audit): number | null {
  if (audit.actualArrival === null || audit.promisedArrival === null) return null;
  return Math.max(0, Math.round((audit.actualArrival - audit.promisedArrival) / 60));
}

export class Rides {
  private readonly sql: SqlStorage;

  constructor(
    private readonly storage: DurableObjectStorage,
    private readonly wmata: () => Wmata,
  ) {
    this.sql = storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS rides (id INTEGER PRIMARY KEY AUTOINCREMENT, status TEXT NOT NULL, reason TEXT,
        fromName TEXT NOT NULL, toName TEXT NOT NULL, line TEXT, destination TEXT, train TEXT, cars TEXT,
        startedAt INTEGER NOT NULL, promisedDeparture INTEGER, actualDeparture INTEGER, promisedArrival INTEGER,
        actualArrival INTEGER, followed TEXT, readAt INTEGER);
      CREATE TABLE IF NOT EXISTS readings (ride INTEGER NOT NULL, at INTEGER NOT NULL, feedAt INTEGER, note TEXT NOT NULL,
        PRIMARY KEY (ride, at)) WITHOUT ROWID;
    `);
  }

  private rows(where = '', ...values: unknown[]): Row[] {
    return this.sql.exec(`SELECT * FROM rides ${where} ORDER BY id DESC`, ...values).toArray() as unknown as Row[];
  }

  private running(): Row | null {
    return this.rows("WHERE status = 'running'")[0] ?? null;
  }

  private shown({ fromName, toName, followed, readAt, ...rest }: Row) {
    const audit: Audit = { ...rest, from: fromName, to: toName };
    const missing = !!followed && (JSON.parse(followed) as Followed).missingSince !== null;
    return {
      ...audit,
      minutesLate: minutesLate(audit),
      ...(audit.status === 'running' && { readAt, missing }),
    };
  }

  async list() {
    // Puts the alarm back should one ever be lost while a ride runs.
    if (this.running() && (await this.storage.getAlarm()) === null) await this.storage.setAlarm(Date.now() + EVERY);
    return this.rows().map((row) => this.shown(row));
  }

  /** Starts following the tapped train, unless a ride already runs or the feed does not show the train. */
  async start(
    network: Network,
    leg: Leg,
    names: { from: string },
    tapped: Tapped & { cars: string | null },
  ): Promise<'ride_running' | 'no_train' | 'started'> {
    if (this.running()) return 'ride_running';
    const feed = await this.wmata().tripFeed();
    const now = Date.now();
    const match = findTrain(feed.trips, network, leg, tapped, feed.at);
    if (!match) return 'no_train';
    // Checked again because reading the feed yields, and two taps could both get this far.
    if (this.running()) return 'ride_running';
    const { followed } = match;
    await this.storage.setAlarm(now + EVERY);
    this.storage.transactionSync(() => {
      this.sql.exec(
        `INSERT INTO rides (status, fromName, toName, line, destination, train, cars, startedAt,
           promisedDeparture, promisedArrival, followed, readAt)
         VALUES ('running', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        names.from,
        network.name(match.target),
        tapped.line,
        tapped.destination,
        followed.vehicleId,
        tapped.cars,
        Math.floor(now / 1000),
        followed.departure,
        followed.arrival,
        JSON.stringify(followed),
        now,
      );
      this.note(this.running()!.id, now, feed.at, followed, 'started');
    });
    return 'started';
  }

  private note(ride: number, at: number, feedAt: number | null, followed: Followed | null, event: string) {
    const train = followed && {
      trip: followed.tripId,
      train: followed.vehicleId,
      departure: followed.departure,
      arrival: followed.arrival,
    };
    this.sql.exec('INSERT OR IGNORE INTO readings VALUES (?, ?, ?, ?)', ride, at, feedAt, JSON.stringify({ event, ...train }));
  }

  private finish(ride: number, followed: Followed, ending: Ending) {
    this.sql.exec(
      `UPDATE rides SET status = ?, reason = ?, train = ?, actualDeparture = ?, actualArrival = ?, followed = NULL
       WHERE id = ?`,
      ending.status,
      ending.status === 'incomplete' ? ending.reason : null,
      followed.vehicleId,
      followed.departure !== null && followed.departure <= followed.seenAt ? followed.departure : null,
      ending.status === 'arrived' ? followed.arrival : null,
      ride,
    );
  }

  /** One alarm. The next is set before anything that can fail, so a fault costs one reading. */
  async tick(): Promise<void> {
    const now = Date.now();
    await this.storage.setAlarm(now + EVERY);
    let ride: Row | null = null;
    try {
      ride = this.running();
      if (!ride) return await this.storage.deleteAlarm();
      if (ride.readAt !== null && now - ride.readAt < REPEAT) return;
      const expired = now - ride.startedAt * 1000 >= RIDE_LIMIT;
      const feed = expired ? null : await this.wmata().tripFeed();
      // Stop may have been pressed while the feed was read.
      const current = this.running();
      if (current?.id !== ride.id) return;
      const followed = JSON.parse(current.followed!) as Followed;
      // Awaited so that a failure lands in the catch below.
      if (!feed) return await this.end(current, followed, { status: 'incomplete', reason: 'time_limit' }, now);
      const step = advance(followed, feed.trips, feed.at, current.startedAt);
      this.storage.transactionSync(() => {
        this.sql.exec(
          'UPDATE rides SET followed = ?, train = ?, readAt = ? WHERE id = ?',
          JSON.stringify(step.followed),
          step.followed.vehicleId,
          now,
          current.id,
        );
        this.note(current.id, now, feed.at, step.followed, step.seen ? 'seen' : 'missing');
        if (step.ending) this.finish(current.id, step.followed, step.ending);
      });
      if (step.ending) await this.storage.deleteAlarm();
    } catch (error) {
      console.error('ride reading failed', error instanceof Error ? error.name : '');
      try {
        if (ride) this.note(ride.id, now, null, null, 'unread');
      } catch {
        // Storage itself may be what failed. The line above has already recorded it.
      }
    }
  }

  private async end(ride: Row, followed: Followed, ending: Ending, now: number) {
    this.storage.transactionSync(() => {
      this.note(ride.id, now, null, followed, ending.status === 'incomplete' ? ending.reason : ending.status);
      this.finish(ride.id, followed, ending);
    });
    await this.storage.deleteAlarm();
  }

  /** Stop pressed. A ride whose train had already got there arrived. */
  async stop(id: number): Promise<boolean> {
    const ride = this.running();
    if (ride?.id !== id) return false;
    const followed = JSON.parse(ride.followed!) as Followed;
    const ending: Ending = reached(followed) ? { status: 'arrived' } : { status: 'incomplete', reason: 'stopped' };
    await this.end(ride, followed, ending, Date.now());
    return true;
  }

  /** Changes the given parts of a finished audit. An arrival time makes it arrived; removing it, incomplete. */
  correct(id: number, changes: Record<string, unknown>): 'corrected' | 'not_found' | 'bad_request' {
    const ride = this.rows('WHERE id = ?', id)[0];
    if (!ride || ride.status === 'running') return 'not_found';
    const set: [string, unknown][] = [];
    for (const [name, value] of Object.entries(changes)) {
      const time = (TIMES as readonly string[]).includes(name);
      if (!time && !(TEXTS as readonly string[]).includes(name)) return 'bad_request';
      if (value !== null && (time ? !Number.isSafeInteger(value) : typeof value !== 'string' || value.length > 20))
        return 'bad_request';
      set.push([name, value]);
    }
    if ('actualArrival' in changes) {
      const arrived = changes.actualArrival !== null;
      set.push(['status', arrived ? 'arrived' : 'incomplete']);
      set.push(['reason', arrived ? null : (ride.reason ?? 'stopped')]);
    }
    if (set.length)
      // Column names come from the lists above, never from the request.
      this.sql.exec(
        `UPDATE rides SET ${set.map(([name]) => `${name} = ?`).join(', ')} WHERE id = ?`,
        ...set.map(([, value]) => value),
        id,
      );
    return 'corrected';
  }

  delete(id: number): 'deleted' | 'ride_running' {
    if (this.running()?.id === id) return 'ride_running';
    this.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM readings WHERE ride = ?', id);
      this.sql.exec('DELETE FROM rides WHERE id = ?', id);
    });
    return 'deleted';
  }

  log(id: number) {
    return this.sql
      .exec<{ at: number; feedAt: number | null; note: string }>(
        'SELECT at, feedAt, note FROM readings WHERE ride = ? ORDER BY at',
        id,
      )
      .toArray()
      .map(({ at, feedAt, note }) => ({ at, feedAt, ...(JSON.parse(note) as object) }));
  }

  /** One row per finished ride. */
  csv(): string {
    const rows = this.rows("WHERE status != 'running'")
      .reverse()
      .map((row) => this.shown(row));
    const table = [
      ['Date', 'From', 'To', 'Line', 'Train', 'Cars', 'Result', 'Promised departure', 'Actual departure',
        'Promised arrival', 'Actual arrival', 'Minutes late'],
      ...rows.map((r) => [
        eastern(r.startedAt).slice(0, 10), r.from, r.to, r.line, r.train, r.cars,
        r.status === 'arrived' ? 'arrived' : `incomplete (${(r.reason ?? '').replace('_', ' ')})`,
        eastern(r.promisedDeparture), eastern(r.actualDeparture), eastern(r.promisedArrival), eastern(r.actualArrival),
        r.minutesLate,
      ]),
    ];
    return table.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
  }
}

const clock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** A time as Washington reads it, or nothing. */
const eastern = (seconds: number | null) => (seconds === null ? '' : clock.format(seconds * 1000).replace(',', ''));

function cell(value: string | number | null): string {
  let text = value === null ? '' : String(value);
  // A spreadsheet runs a cell that starts like a formula.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

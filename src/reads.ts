// How WMATA is read: once for everyone who asks at the same time, at a pace it accepts, and for friends only so often.

/** Storage that outlives the object's memory, which Cloudflare clears after seconds without a request. */
export interface Kept {
  get(key: string): { at: number; value: unknown } | null;
  put(key: string, at: number, value: unknown): void;
  keys(prefix: string): string[];
  drop(key: string): void;
}

/** More than twenty stops over two days for several people, and small enough for the object's memory. */
const MANY = 200;

/** A map that forgets its oldest entries, so that no one's requests can fill the object's memory. */
export class Recent<Value> extends Map<string, Value> {
  override set(key: string, value: Value): this {
    super.set(key, value);
    if (this.size > MANY) this.delete(this.keys().next().value!);
    return this;
  }
}

/** For the lists that are stored and read again once a day: how soon after a failed read the next may follow. */
export const LIST_AGAIN = 60_000;

/**
 * Holds what was last read, so that one WMATA request serves everyone who asks for the same. A failure is held as
 * long: friends could otherwise cause any number of reads while WMATA fails, and use up the owner's.
 */
export class Reads {
  private readonly held = new Recent<{ at: number; value: Promise<unknown> }>();

  async read<T>(key: string, maxAge: number, now: number, load: () => Promise<T>) {
    let entry = this.held.get(key);
    if (!entry || now - entry.at >= maxAge) {
      entry = { at: now, value: load() };
      this.held.set(key, entry);
    }
    return { at: entry.at, value: (await entry.value) as T };
  }
}

/** An answer for the page waits this long for what it can do without. */
export const WAIT = 3_000;

/** The answer, or null when it takes longer than the time given; the work carries on. */
export function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([work, new Promise<null>((done) => (timer = setTimeout(done, ms, null)))]).finally(() =>
    clearTimeout(timer),
  );
}

/** WMATA allows 10 requests a second, and a first look can need a timetable for every saved stop. */
export const SPACING = 110;
/** Slower for friends, which leaves room in each second for the owner's trains, delays and live buses. */
const FRIEND_SPACING = 250;

/** Sends out one read at a time. The owner's waiting reads go before every friend's. */
export class Pace {
  private readonly owner: (() => void)[] = [];
  private readonly friends: (() => void)[] = [];
  private busy = false;

  turn(friend: boolean): Promise<void> {
    return new Promise((go) => {
      (friend ? this.friends : this.owner).push(go);
      if (!this.busy) this.next();
    });
  }

  private next() {
    const spacing = this.owner.length ? SPACING : FRIEND_SPACING;
    const go = this.owner.shift() ?? this.friends.shift();
    this.busy = !!go;
    if (!go) return;
    go();
    setTimeout(() => this.next(), spacing);
  }
}

/** As many stops as can be saved need this many timetables just after midnight, when two days' count. */
const FULL = 40;
/**
 * One read comes back every five seconds, 17,280 a day. The reads everyone shares come to about 27,400 on a day with
 * someone always looking, and 31,700 if every one of them fails, so both stay under the 50,000 a day that WMATA is
 * reported to allow.
 */
const COMES_BACK = 5_000;

/**
 * How many reads friends may still cause on top of the shared ones, for all friends together. It is only in memory,
 * because nothing is stored for a friend. A waiting timer keeps the object in memory for up to 15 minutes, and this
 * one runs until the allowance is full again, so losing the memory never gives friends a read they had used.
 */
export class Allowance {
  private left = FULL;
  private waiting = false;

  take(): boolean {
    if (this.left <= 0) return false;
    this.left--;
    this.refill();
    return true;
  }

  private refill() {
    if (this.waiting || this.left >= FULL) return;
    this.waiting = true;
    setTimeout(() => {
      this.waiting = false;
      this.left++;
      this.refill();
    }, COMES_BACK);
  }
}

import { redis } from '@devvit/web/server';

/**
 * An in-memory Redis for tests, patched onto the real client. It has real
 * WATCH/EXEC semantics: EXEC returns null when any watched key was written
 * since WATCH. Every call takes a few milliseconds, so simultaneous requests
 * genuinely interleave instead of running one after another.
 *
 * It also keeps a log of every call (`callLog`). With `virtualClock` the
 * latency is simulated rather than slept: each call advances a virtual clock
 * by `latencyMs`, calls made side by side (`Promise.all`) overlap, and calls
 * that wait on one another add up. `roundTrips()` then says how many round
 * trips deep a piece of work was, which is what a request's latency is made
 * of. The result does not depend on the machine's speed, and a test that
 * measures hundreds of round trips still finishes at once.
 *
 * Cost model, so the numbers mean the same thing everywhere: every call on the
 * client costs one round trip (`watch` included). The commands queued inside a
 * transaction between `multi` and `exec` are logged (`queued: true`) but are
 * not charged a round trip of their own, and neither is `multi`; `exec` is.
 */
type Value = string | Record<string, string>;
type Run = (...args: never[]) => unknown;

export type FakeRedisOptions = {
  /** Simulate latency on a virtual clock instead of sleeping. See the class comment. */
  virtualClock?: boolean;
};

/** One call on the fake client, in the order issued. */
export type CallRecord = {
  name: string;
  /** The key (or first key) the call was about, when it has one. */
  key: string | undefined;
  /** True for a command queued inside a transaction: logged, but not a round trip of its own. */
  queued: boolean;
  /** Virtual time the call was issued at (always 0 without `virtualClock`). */
  at: number;
};

export const createFakeRedis = (latencyMs = 3, options: FakeRedisOptions = {}) => {
  const virtual = options.virtualClock === true;
  const data = new Map<string, Value>();
  const versions = new Map<string, number>();
  const ttls = new Map<string, number>();
  const delCalls: number[] = [];
  const hGetAllKeys: string[] = [];
  const watchedKeys = new Set<string>();
  let delInFlight = 0;
  let maxDelInFlight = 0;
  let failNextExec = false;

  const callLog: CallRecord[] = [];
  const log = (name: string, args: readonly unknown[], queued: boolean) => {
    const first = args[0];
    callLog.push({ name, key: typeof first === 'string' ? first : undefined, queued, at: virtualNow });
  };

  // Virtual time. A call that sleeps is parked until the clock reaches its due
  // time. The clock only moves when every chain of work that could issue more
  // calls has run to its next await (a setImmediate runs after all pending
  // microtasks), and then it jumps to the earliest due time and wakes everything
  // due at that moment together. That is what lets parallel calls overlap.
  let virtualNow = 0;
  let sequence = 0;
  let pumping = false;
  const parked: Array<{ due: number; order: number; wake: () => void }> = [];
  const pump = () => {
    if (pumping || parked.length === 0) return;
    pumping = true;
    setImmediate(() => {
      pumping = false;
      if (parked.length === 0) return;
      parked.sort((x, y) => x.due - y.due || x.order - y.order);
      virtualNow = Math.max(virtualNow, parked[0]?.due ?? virtualNow);
      while (parked.length > 0 && (parked[0]?.due ?? Infinity) <= virtualNow) parked.shift()?.wake();
      pump();
    });
  };
  const sleep = (ms: number): Promise<void> =>
    virtual
      ? new Promise<void>((wake) => { parked.push({ due: virtualNow + ms, order: sequence++, wake }); pump(); })
      : new Promise<void>((resolve) => setTimeout(resolve, ms));
  const bump = (key: string) => versions.set(key, (versions.get(key) ?? 0) + 1);
  const hash = (key: string): Record<string, string> => {
    let h = data.get(key) as Record<string, string> | undefined;
    if (!h) data.set(key, (h = {}));
    return h;
  };
  const readHash = (key: string): Record<string, string> =>
    (data.get(key) as Record<string, string> | undefined) ?? {};

  const ops = {
    get: (key: string) => data.get(key) as string | undefined,
    set: (key: string, value: string, options?: { expiration?: Date }) => {
      data.set(key, value);
      bump(key);
      if (options?.expiration) ttls.set(key, Math.max(1, Math.round((options.expiration.getTime() - Date.now()) / 1000)));
      return 'OK';
    },
    del: (...keys: string[]) => { for (const key of keys) { data.delete(key); bump(key); } },
    expire: (key: string, seconds: number) => { ttls.set(key, seconds); },
    hGet: (key: string, field: string) => readHash(key)[field],
    hGetAll: (key: string) => ({ ...readHash(key) }),
    hMGet: (key: string, fields: string[]) => fields.map((field) => readHash(key)[field] ?? null),
    hSet: (key: string, fields: Record<string, string>) => { Object.assign(hash(key), fields); bump(key); return Object.keys(fields).length; },
    hSetNX: (key: string, field: string, value: string) => {
      const h = hash(key);
      if (field in h) return 0;
      h[field] = value;
      bump(key);
      return 1;
    },
    hDel: (key: string, fields: string[]) => {
      const h = data.get(key) as Record<string, string> | undefined;
      let removed = 0;
      if (h) for (const field of fields) if (field in h) { delete h[field]; removed++; }
      bump(key);
      return removed;
    },
    hIncrBy: (key: string, field: string, by: number) => {
      const h = hash(key);
      h[field] = String((parseInt(h[field] ?? '0', 10) || 0) + by);
      bump(key);
      return Number(h[field]);
    },
    hScan: (key: string, cursor: number, _pattern?: string, count = 10) => {
      const names = Object.keys(readHash(key)).sort();
      const slice = names.slice(cursor, cursor + count);
      const next = cursor + count >= names.length ? 0 : cursor + count;
      return { cursor: next, fieldValues: slice.map((field) => ({ field, value: readHash(key)[field] ?? '' })) };
    },
  };
  type OpName = keyof typeof ops;
  const names = Object.keys(ops) as OpName[];

  const fake: Record<string, unknown> = {};
  for (const name of names) {
    fake[name] = async (...args: unknown[]) => {
      log(name, args, false);
      if (name === 'hGetAll') hGetAllKeys.push(String(args[0]));
      if (name === 'del') {
        delCalls.push(args.length);
        maxDelInFlight = Math.max(maxDelInFlight, ++delInFlight);
      }
      try {
        await sleep(latencyMs);
        return (ops[name] as Run)(...(args as never[]));
      } finally {
        if (name === 'del') delInFlight--;
      }
    };
  }
  fake['watch'] = async (...keys: string[]) => {
    log('watch', keys, false);
    for (const key of keys) watchedKeys.add(key);
    await sleep(latencyMs);
    const snapshot = keys.map((key) => [key, versions.get(key) ?? 0] as const);
    let queue: Array<() => unknown> | null = null;
    const tx: Record<string, unknown> = {
      unwatch: async () => { log('unwatch', [], false); await sleep(latencyMs); },
      multi: async () => { log('multi', [], true); queue = []; },
      exec: async () => {
        log('exec', [], false);
        await sleep(latencyMs);
        if (failNextExec) { failNextExec = false; throw new Error('redis down'); }
        if (snapshot.some(([key, version]) => (versions.get(key) ?? 0) !== version)) return null;
        return (queue ?? []).map((run) => run());
      },
    };
    for (const name of names) {
      tx[name] = async (...args: unknown[]) => {
        log(name, args, true);
        queue?.push(() => (ops[name] as Run)(...(args as never[])));
        return tx;
      };
    }
    return tx;
  };

  const real = redis as unknown as Record<string, unknown>;
  const saved = Object.fromEntries(Object.keys(fake).map((name) => [name, real[name]]));

  return {
    install: () => { Object.assign(real, fake); },
    restore: () => { Object.assign(real, saved); },
    reset: () => {
      data.clear(); versions.clear(); ttls.clear();
      delCalls.length = 0; hGetAllKeys.length = 0; watchedKeys.clear(); callLog.length = 0;
      maxDelInFlight = 0; failNextExec = false;
    },
    /** Reads and writes that skip the simulated latency, for test setup and checks. */
    ops,
    has: (key: string) => data.has(key),
    ttl: (key: string) => ttls.get(key),
    keyCount: () => data.size,
    delCalls,
    hGetAllKeys,
    /** Every key any transaction has WATCHed since the last reset. */
    watchedKeys,
    maxDelInFlight: () => maxDelInFlight,
    /** Makes the next EXEC fail as if Redis dropped the connection. */
    failNextExec: () => { failNextExec = true; },
    /** Every call since the last `reset`, in the order issued. */
    callLog,
    /** Round trips made since the last `reset`: every call except the commands queued inside a transaction. */
    callCount: () => callLog.filter((call) => !call.queued).length,
    /** The virtual time now, in ms. Always 0 without `virtualClock`. Take it before and after some work and pass the first to `roundTrips`. */
    clock: () => virtualNow,
    /**
     * How many round trips deep the work since `since` (a `clock()` reading)
     * was: elapsed virtual time over the latency of one call. Only meaningful
     * with `virtualClock`.
     */
    roundTrips: (since = 0) => {
      if (!virtual) throw new Error('roundTrips() needs createFakeRedis(latency, { virtualClock: true })');
      return (virtualNow - since) / latencyMs;
    },
    /**
     * The most round trips that were on the wire at the same moment, among the
     * calls from `from` (an index into `callLog`) on. A call is on the wire
     * for one latency from the moment it is issued; commands queued inside a
     * transaction are not calls of their own. This is the burst a request
     * puts on Redis, which `callCount` (the total) does not show. Only
     * meaningful with `virtualClock`.
     */
    peakInFlight: (from = 0) => {
      if (!virtual) throw new Error('peakInFlight() needs createFakeRedis(latency, { virtualClock: true })');
      const issued = callLog.slice(from).filter((call) => !call.queued).map((call) => call.at);
      let peak = 0;
      for (const at of issued) {
        const onTheWire = issued.filter((other) => other <= at && at < other + latencyMs).length;
        peak = Math.max(peak, onTheWire);
      }
      return peak;
    },
  };
};

export type FakeRedis = ReturnType<typeof createFakeRedis>;

/** One read: a function that starts it. `together` calls it, so a throw before it returns a promise is caught. */
type Read = () => unknown;

/** What `together` resolves to: each read's value, in the order listed, each with its own type. */
type Together<T extends readonly Read[]> = {
  -readonly [K in keyof T]: T[K] extends () => infer R ? Awaited<R> : never;
};

export type TogetherOptions = {
  /**
   * How long to keep waiting for the other reads once one has failed, in
   * milliseconds. Defaults to DEFAULT_GRACE_MS. 0 answers at the first failure.
   */
  graceMs?: number;
};

/**
 * Long enough for a read that was about to land to land (a Redis round trip is
 * a few milliseconds), short enough that a request with a failed read does not
 * sit behind a slow one.
 */
export const DEFAULT_GRACE_MS = 250;

/**
 * Starts every read at once and waits for them. It is `Promise.all` with three
 * differences that matter for a request:
 *
 * - It takes functions, not promises, and starts each one itself. With an
 *   array of promises, a read that throws before it returns one (a bad
 *   argument, say) would leave the reads written above it running with no
 *   handler, and nothing in the types would say so. Here a throw is that
 *   read's failure, like any other, and every read that was started has a
 *   handler.
 * - A failure does not answer at once. The other reads get `graceMs` to
 *   finish, so the request does not leave them running unobserved when they
 *   were about to land anyway, and does not wait on one that is slow or stuck.
 *   When the grace runs out the request answers with the failure; the reads
 *   still running finish on their own, and their results are dropped.
 * - When several fail it rethrows the first in the order listed among those
 *   that had failed by then, not the first to land, so which error a request
 *   ends with does not depend on timing for reads that land within the grace.
 *   A caller that tells error types apart (BattlesUnavailableError, say) lists
 *   the read whose error should win first.
 *
 * The error is the original object, not a copy, so `instanceof` still works.
 * Nothing here can cancel a read that is already running: a Redis call cannot
 * be aborted, only stopped being waited for.
 */
export const together = <const T extends readonly Read[]>(
  reads: T,
  options: TogetherOptions = {}
): Promise<Together<T>> => {
  const graceMs = options.graceMs ?? DEFAULT_GRACE_MS;
  return new Promise<Together<T>>((resolve, reject) => {
    const values: unknown[] = new Array<unknown>(reads.length);
    const failures: Array<{ reason: unknown } | undefined> = new Array<{ reason: unknown } | undefined>(reads.length);
    let pending = reads.length;
    let answered = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const answer = () => {
      if (answered) return;
      answered = true;
      if (timer !== undefined) clearTimeout(timer);
      const first = failures.find((failure) => failure !== undefined);
      if (first) reject(first.reason);
      else resolve(values as Together<T>);
    };
    const landed = () => {
      pending -= 1;
      if (pending === 0) answer();
    };

    if (reads.length === 0) {
      resolve([] as unknown as Together<T>);
      return;
    }
    reads.forEach((read, index) => {
      let started: Promise<unknown>;
      try {
        started = Promise.resolve(read());
      } catch (reason) {
        started = Promise.reject(reason);
      }
      // Every read gets both handlers the moment it starts, so none can end as
      // an unhandled rejection, before or after the request has answered.
      started.then(
        (value) => {
          values[index] = value;
          landed();
        },
        (reason: unknown) => {
          failures[index] = { reason };
          if (!answered && timer === undefined && pending > 1) timer = setTimeout(answer, graceMs);
          landed();
        }
      );
    });
  });
};

// Serial queue for model and file operations with early-save tracking (#597).
// `waitChanges()` waits for every active file-changing job, never dropping a later queued job when an earlier change's
// save finishes ahead of OpenModelica's re-read.

export type FileQueue = {
  /** Runs `job` after earlier queued jobs and makes `waitChanges()` wait for it. */
  enqueue: <T>(job: () => Promise<T>) => Promise<T>;
  /** Runs `job` after earlier queued jobs without making `waitChanges()` wait for it. */
  ask: <T>(job: () => Promise<T>) => Promise<T>;
  /** Runs `job` in the queue; `waitChanges()` waits until `job` ends or `early` resolves first. */
  change: <T>(job: () => Promise<T>, early: Promise<void>) => Promise<T>;
  /** Queues a fallback save that `waitChanges()` skips once `early` resolves to `true`. */
  fallback: <T>(job: () => Promise<T>, early: Promise<boolean>) => Promise<T>;
  /** Resolves once every currently tracked file-changing job (or its early save) has settled. */
  waitChanges: () => Promise<void>;
  /** The serial tail of every queued job (for callers that must wait for OpenModelica too, e.g. `settle()`). */
  tail: () => Promise<unknown>;
};

export function createFileQueue(): FileQueue {
  let queue: Promise<unknown> = Promise.resolve();
  const pending = new Set<Promise<unknown>>();

  const track = (job: Promise<unknown>) => {
    const done = job.catch(() => undefined);
    pending.add(done);
    void done.finally(() => pending.delete(done));
  };

  const push = <T>(job: () => Promise<T>): Promise<T> => {
    const next = queue.then(job, job);
    queue = next.catch(() => undefined);
    return next;
  };

  return {
    enqueue<T>(job: () => Promise<T>) {
      const next = push(job);
      track(next);
      return next;
    },
    ask: push,
    change<T>(job: () => Promise<T>, early: Promise<void>) {
      const done = push(job);
      track(Promise.race([done.catch(() => undefined), early]));
      return done;
    },
    fallback<T>(job: () => Promise<T>, early: Promise<boolean>) {
      const inPlace = push(job);
      const settled = inPlace.catch(() => undefined);
      track(
        Promise.race([
          settled,
          early.then(
            (w) => (w ? undefined : settled),
            () => settled,
          ),
        ]),
      );
      return inPlace;
    },
    async waitChanges() {
      await Promise.all([...pending]);
    },
    tail: () => queue,
  };
}

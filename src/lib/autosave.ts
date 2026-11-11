/**
 * Save queue: the one place that decides when an edited record is written.
 *
 * Guarantees, each covered by a test in `tests/autosave.test.ts`:
 *
 *  1. Latest wins. The queue keeps only the newest state of a record; a write always carries the
 *     state that was current when the write started.
 *  2. One write at a time. A queued write never starts while another is in flight, so an older state
 *     cannot land after a newer one — whatever the adapter does internally.
 *  3. "Unsaved" means unsaved. The status stays `unsaved` until the newest tracked state has been
 *     written, not merely until some write has finished.
 *  4. Records do not shadow each other. Unsaved state is kept per record id, so switching to another
 *     analysis cannot drop the pending change of the previous one.
 *  5. A bounded wait. Edits restart a short quiet period, but never postpone a write for longer than
 *     `maxWaitMs`; continuous editing still reaches the store.
 *  6. Hiding the page does not wait. `flushNow()` copies every state that is not durable yet to the
 *     synchronous journal and issues the writes in the same task — see `persistence/journal.ts` for
 *     why both. This is the only path that lets two writes overlap, and it relies on the adapter
 *     applying writes in the order they were issued (`AnalysisRepository.save` states that contract).
 *  7. Failure is kept, not hidden. A failed write leaves the state queued and reports the error; the
 *     next flush tries again with the newest state.
 *  8. Discarded means gone. `discard(id)` drops the queued state and the journal entry and waits for
 *     writes in flight, so a deleted record cannot be written back.
 */

export interface SaveStatus {
  /** True while any tracked state has not been written yet (queued or in flight). */
  unsaved: boolean;
  saving: boolean;
  /** Message of the last failed write; cleared by the next successful one. */
  error: string | null;
}

export interface SaveQueueOptions<T extends { id: string }> {
  /** Writes one record. Must issue the write without waiting for a further turn of the event loop. */
  write: (record: T) => Promise<void>;
  /** Quiet period after an edit before the write starts. */
  delayMs?: number;
  /** Longest time continuous edits can postpone a write. */
  maxWaitMs?: number;
  /** Synchronous copy used when the page is hidden. `write` returns whether the copy was stored. */
  journal?: { write: (record: T) => boolean; clear: (id: string) => void };
  onChange?: (status: SaveStatus) => void;
}

export interface SaveQueue<T extends { id: string }> {
  /** Records the newest state of a record. `schedule: false` tracks it without starting the timer. */
  track(record: T, options?: { schedule?: boolean }): void;
  /** Writes everything that is waiting, one record at a time. Resolves when the queue is idle. */
  flush(): Promise<void>;
  /** For page-hide: journals and issues every waiting write in the current task. */
  flushNow(): Promise<void>;
  /** Forgets a record: queued state, journal entry, and waits for its writes in flight. */
  discard(id: string): Promise<void>;
  discardAll(): Promise<void>;
  status(): SaveStatus;
  hasUnsaved(id: string): boolean;
  /** Stops the timer. Queued state stays queued. */
  dispose(): void;
}

export const DEFAULT_SAVE_DELAY_MS = 450;
export const DEFAULT_SAVE_MAX_WAIT_MS = 2000;

interface Job<T> {
  record: T;
  revision: number;
}

interface Flight<T> {
  job: Job<T>;
  done: Promise<boolean>;
}

export const createSaveQueue = <T extends { id: string }>(options: SaveQueueOptions<T>): SaveQueue<T> => {
  const delayMs = options.delayMs ?? DEFAULT_SAVE_DELAY_MS;
  const maxWaitMs = options.maxWaitMs ?? DEFAULT_SAVE_MAX_WAIT_MS;

  /** Newest unsaved state per record. Insertion order is the order writes are issued in. */
  const pending = new Map<string, Job<T>>();
  const inFlight = new Set<Flight<T>>();
  /** Revision that was copied to the journal, per record. */
  const journaled = new Map<string, number>();
  const discarding = new Set<string>();

  let revision = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let waitingSince: number | null = null;
  let draining = false;
  let drained: Promise<void> = Promise.resolve();
  let error: string | null = null;
  let announced = "";

  const status = (): SaveStatus => ({
    unsaved: pending.size > 0 || inFlight.size > 0,
    saving: inFlight.size > 0,
    error,
  });

  const notify = () => {
    const next = status();
    const signature = `${next.unsaved}|${next.saving}|${next.error ?? ""}`;
    if (signature === announced) return;
    announced = signature;
    options.onChange?.(next);
  };

  const cancelTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    waitingSince = null;
  };

  const journal = (job: Job<T>) => {
    if (!options.journal) return;
    if ((journaled.get(job.record.id) ?? -1) >= job.revision) return;
    if (options.journal.write(job.record)) journaled.set(job.record.id, job.revision);
  };

  /** Starts one write. `options.write` is called before this function returns. */
  const run = (job: Job<T>): Promise<boolean> => {
    const id = job.record.id;
    const flight: Flight<T> = { job, done: Promise.resolve(false) };
    inFlight.add(flight);
    flight.done = (async () => {
      try {
        await options.write(job.record);
        error = null;
        // The journal entry is only as new as `journaled`; keep it if a newer state was journaled since.
        const mark = journaled.get(id);
        if (mark !== undefined && mark <= job.revision) {
          options.journal?.clear(id);
          journaled.delete(id);
        }
        return true;
      } catch (cause) {
        error = cause instanceof Error ? cause.message : String(cause);
        // Keep the state for the next attempt unless a newer one is already waiting or the record was discarded.
        if (!discarding.has(id) && !pending.has(id)) pending.set(id, job);
        return false;
      } finally {
        inFlight.delete(flight);
        notify();
      }
    })();
    notify();
    return flight.done;
  };

  const drain = async (): Promise<void> => {
    try {
      for (;;) {
        if (inFlight.size > 0) {
          await Promise.all([...inFlight].map((flight) => flight.done));
          continue;
        }
        const next = pending.entries().next();
        if (next.done) return;
        const [id, job] = next.value;
        pending.delete(id);
        // A failed write was put back; stop here and let the next flush try again.
        if (!(await run(job))) return;
      }
    } finally {
      // Reset in the same step as the return, so a flush requested right after it starts a new pass
      // instead of receiving a promise that has already finished.
      draining = false;
    }
  };

  const flush = (): Promise<void> => {
    cancelTimer();
    if (!draining) {
      draining = true;
      drained = drain();
    }
    return drained;
  };

  const arm = () => {
    const now = Date.now();
    if (waitingSince === null) waitingSince = now;
    const remaining = Math.max(0, waitingSince + maxWaitMs - now);
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(
      () => {
        timer = null;
        void flush();
      },
      Math.min(delayMs, remaining)
    );
  };

  const track = (record: T, { schedule = true }: { schedule?: boolean } = {}) => {
    revision += 1;
    pending.set(record.id, { record, revision });
    if (schedule) arm();
    notify();
  };

  const flushNow = (): Promise<void> => {
    cancelTimer();
    // 1. A synchronous copy of everything that is not durable: what is waiting, and what is in
    //    flight with nothing newer waiting (its completion is no longer certain).
    for (const job of pending.values()) journal(job);
    for (const { job } of inFlight) if (!pending.has(job.record.id)) journal(job);
    // 2. Issue every waiting write now, in order, without waiting for writes in flight.
    const jobs = [...pending.values()];
    pending.clear();
    const started = jobs.map((job) => run(job));
    return Promise.all([...started, ...[...inFlight].map((flight) => flight.done)]).then(() => undefined);
  };

  const discard = async (id: string): Promise<void> => {
    discarding.add(id);
    try {
      pending.delete(id);
      journaled.delete(id);
      options.journal?.clear(id);
      await Promise.all([...inFlight].filter((flight) => flight.job.record.id === id).map((flight) => flight.done));
      // Clear once more: the page may have been hidden while the write was in flight, which journals it.
      pending.delete(id);
      journaled.delete(id);
      options.journal?.clear(id);
    } finally {
      discarding.delete(id);
      notify();
    }
  };

  const discardAll = async (): Promise<void> => {
    cancelTimer();
    const ids = new Set<string>([...pending.keys(), ...[...inFlight].map((flight) => flight.job.record.id)]);
    await Promise.all([...ids].map((id) => discard(id)));
  };

  return {
    track,
    flush,
    flushNow,
    discard,
    discardAll,
    status,
    hasUnsaved: (id) => pending.has(id) || [...inFlight].some((flight) => flight.job.record.id === id),
    dispose: cancelTimer,
  };
};

// ------------------------------------------------------------------------------- page lifecycle

interface EventSource {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface PageLifecycle {
  /** `document`: `visibilitychange` fires here; `visibilityState` says whether the page is hidden. */
  document: EventSource & { visibilityState: string };
  /** `window`: `pagehide` fires here, also when the page enters the back/forward cache. */
  window: EventSource;
}

/**
 * Calls `onHide` whenever the page stops being visible or is about to go away.
 *
 * `visibilitychange → hidden` is the last event a browser reliably delivers (tab switch, minimise,
 * app switch on mobile, and in current engines also reload, navigation and close). `pagehide` covers
 * engines and cases where the first does not fire on unload. `beforeunload` / `unload` are not used:
 * they are unreliable on mobile and keep the page out of the back/forward cache.
 *
 * Returns a function that removes the listeners.
 */
export const onPageHide = (onHide: () => void, lifecycle?: PageLifecycle): (() => void) => {
  const env =
    lifecycle ??
    (typeof document !== "undefined" && typeof window !== "undefined" ? { document, window } : null);
  if (!env) return () => undefined;
  const onVisibility = () => {
    if (env.document.visibilityState === "hidden") onHide();
  };
  env.document.addEventListener("visibilitychange", onVisibility);
  env.window.addEventListener("pagehide", onHide);
  return () => {
    env.document.removeEventListener("visibilitychange", onVisibility);
    env.window.removeEventListener("pagehide", onHide);
  };
};

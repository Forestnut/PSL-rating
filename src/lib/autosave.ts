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
 *  9. A refused write is held, not retried. When `write` answers `"held"` — the store found a
 *     newer record from another tab — the state stays queued and unsaved, is still journaled when the
 *     page is hidden, and is not written again until `release(id)`. Other records are unaffected.
 * 10. A change does not wait for the page to leave. With `journal.onChange`, every tracked state is
 *     copied to the synchronous journal before `track` returns, so a page that dies without telling
 *     anybody — a killed process, a crashed renderer, a discarded tab; no `visibilitychange`, no
 *     `pagehide`, no `beforeunload` — has already left its last change where the next start finds
 *     it. The quiet period then only delays the store write, not the safety of the change. When the
 *     journal cannot take the copy (storage blocked or full), the store write is issued at once
 *     instead of after the quiet period: nothing durable holds the change, so it must not wait.
 *
 * What none of this can promise: a browser process that crashes, or a machine that loses power,
 * within the moment before the browser has put what it accepted on disk. No web API closes that
 * window; what is described above is what the page itself can do.
 */

export interface SaveStatus {
  /** True while any tracked state has not been written yet (queued or in flight). */
  unsaved: boolean;
  saving: boolean;
  /** Message of the last failed write; cleared by the next successful one. */
  error: string | null;
  /** Records whose write was refused and that wait for `release` (always part of `unsaved`). */
  held: string[];
}

export interface SaveQueueOptions<T extends { id: string }> {
  /**
   * Writes one record, issuing the write as early as it can. Resolving with `"held"` means the
   * write was refused for a reason a retry cannot fix; the queue then keeps the state and stops
   * writing that record until `release`.
   */
  write: (record: T) => Promise<void | "held">;
  /** Quiet period after an edit before the write starts. */
  delayMs?: number;
  /** Longest time continuous edits can postpone a write. */
  maxWaitMs?: number;
  /**
   * Synchronous copy of a state the store has not confirmed. `write` returns whether the copy was
   * stored. It is made when the page is hidden; with `onChange` also the moment a change is tracked
   * (guarantee 10).
   */
  journal?: { write: (record: T) => boolean; clear: (id: string) => void; onChange?: boolean };
  onChange?: (status: SaveStatus) => void;
}

export interface SaveQueue<T extends { id: string }> {
  /**
   * Records the newest state of a record. `schedule: false` tracks it without starting the timer;
   * `journaled: true` says the journal already holds exactly this state (it was read from there).
   */
  track(record: T, options?: { schedule?: boolean; journaled?: boolean }): void;
  /** Writes everything that is waiting, one record at a time. Resolves when the queue is idle. */
  flush(): Promise<void>;
  /** For page-hide: journals and issues every waiting write in the current task. */
  flushNow(): Promise<void>;
  /** Stops writing a record until `release`; its queued state is kept. */
  hold(id: string): void;
  /** Lets a held record be written again. Call `flush` to write it now. */
  release(id: string): void;
  /** The newest state of a record that has not been written yet, if any. */
  unsavedState(id: string): T | undefined;
  /**
   * Removes a record's unsaved state in the same task as the check, for a state a caller has
   * already dealt with — a decision by a person, or a copy that now holds it.
   *
   * `false` says nothing was removed, and nothing was thrown away either: an edit was tracked after
   * `state` (it is that edit's, not the caller's, to drop), or a write for the record is in flight
   * (the caller waits for it with `discard`).
   */
  dropCurrent(id: string, state: T): boolean;
  /** Ids of every record with a state that has not been written yet. */
  unsavedIds(): string[];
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
  /** Records whose write was refused; see guarantee 9. */
  const held = new Set<string>();
  /** Newest revision of each record that the store has confirmed. */
  const written = new Map<string, number>();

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
    held: [...held],
  });

  const notify = () => {
    const next = status();
    const signature = `${next.unsaved}|${next.saving}|${next.error ?? ""}|${next.held.join(",")}`;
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

  /** Copies a state to the journal unless it holds that state already. Returns whether it holds it now. */
  const journal = (job: Job<T>): boolean => {
    if (!options.journal) return false;
    if ((journaled.get(job.record.id) ?? -1) >= job.revision) return true;
    if (!options.journal.write(job.record)) return false;
    journaled.set(job.record.id, job.revision);
    return true;
  };

  /**
   * Returns a state whose write did not go through to the queue — unless a newer state of the same
   * record is waiting, is being written, or has been written. Hiding the page lets two writes of one
   * record overlap (`flushNow`), so the one that comes back is not necessarily the newest; putting it
   * back regardless would write an older state over a newer one on the next flush.
   */
  const putBack = (job: Job<T>): boolean => {
    const id = job.record.id;
    if (discarding.has(id)) return false;
    if ((written.get(id) ?? -1) >= job.revision) return false;
    if ((pending.get(id)?.revision ?? -1) >= job.revision) return false;
    for (const flight of inFlight) {
      if (flight.job !== job && flight.job.record.id === id && flight.job.revision > job.revision) return false;
    }
    pending.set(id, job);
    return true;
  };

  /** Starts one write. `options.write` is called before this function returns. */
  const run = (job: Job<T>): Promise<boolean> => {
    const id = job.record.id;
    const flight: Flight<T> = { job, done: Promise.resolve(false) };
    inFlight.add(flight);
    flight.done = (async () => {
      try {
        if ((await options.write(job.record)) === "held") {
          // Refused, and trying again would be refused again. Keep the state and leave the journal
          // entry alone: it may be the only copy.
          const superseded = (written.get(id) ?? -1) >= job.revision;
          if (!superseded && !discarding.has(id)) held.add(id);
          putBack(job);
          return true;
        }
        written.set(id, Math.max(written.get(id) ?? -1, job.revision));
        error = null;
        // The journal entry is only as new as `journaled`; keep it if a newer state was journaled since.
        const mark = journaled.get(id);
        if (mark !== undefined && mark <= job.revision) {
          options.journal?.clear(id);
          journaled.delete(id);
        }
        return true;
      } catch (cause) {
        // A failure of a state that a newer, stored one has replaced is nothing to report.
        if ((written.get(id) ?? -1) < job.revision) error = cause instanceof Error ? cause.message : String(cause);
        putBack(job);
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
        // The first record that may be written; held ones stay where they are.
        const next = [...pending.entries()].find(([candidate]) => !held.has(candidate));
        if (!next) return;
        const [id, job] = next;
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
      Math.min(delayMs, remaining),
    );
  };

  const track = (
    record: T,
    { schedule = true, journaled: inJournal = false }: { schedule?: boolean; journaled?: boolean } = {},
  ) => {
    revision += 1;
    const job: Job<T> = { record, revision };
    pending.set(record.id, job);
    if (inJournal) journaled.set(record.id, revision);
    // Guarantee 10: the copy exists before this function returns. A held record is copied as well —
    // the journal may be the only place its newest state is kept.
    const copied = options.journal?.onChange ? journal(job) : null;
    if (schedule) {
      // Nothing durable took the change: the store has to, now. (`flush` joins a pass that is
      // already running, so this cannot start a second write next to one in flight.)
      if (copied === false) void flush();
      else arm();
    }
    notify();
  };

  const flushNow = (): Promise<void> => {
    cancelTimer();
    // 1. A synchronous copy of everything that is not durable: what is waiting, and what is in
    //    flight with nothing newer waiting (its completion is no longer certain).
    for (const job of pending.values()) journal(job);
    for (const { job } of inFlight) if (!pending.has(job.record.id)) journal(job);
    // 2. Issue every waiting write now, in order, without waiting for writes in flight. A held
    //    record is journaled above and stays queued: its write would only be refused again.
    const jobs = [...pending.values()].filter((job) => !held.has(job.record.id));
    for (const job of jobs) pending.delete(job.record.id);
    const started = jobs.map((job) => run(job));
    return Promise.all([...started, ...[...inFlight].map((flight) => flight.done)]).then(() => undefined);
  };

  const discard = async (id: string): Promise<void> => {
    discarding.add(id);
    try {
      const forget = () => {
        held.delete(id);
        pending.delete(id);
        journaled.delete(id);
        options.journal?.clear(id);
      };
      forget();
      await Promise.all([...inFlight].filter((flight) => flight.job.record.id === id).map((flight) => flight.done));
      // Once more: the page may have been hidden while the write was in flight, which journals it.
      forget();
      written.delete(id);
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
    hold: (id) => {
      held.add(id);
      notify();
    },
    release: (id) => {
      held.delete(id);
      notify();
    },
    unsavedState: (id) => {
      // Usually the waiting state; a state in flight can be the newer one after overlapping writes.
      let newest = pending.get(id);
      for (const { job } of inFlight)
        if (job.record.id === id && (!newest || job.revision > newest.revision)) newest = job;
      return newest?.record;
    },
    unsavedIds: () => [...new Set([...pending.keys(), ...[...inFlight].map((flight) => flight.job.record.id)])],
    dropCurrent: (id, state) => {
      const job = pending.get(id);
      if (!job || job.record !== state) return false;
      if ([...inFlight].some((flight) => flight.job.record.id === id)) return false;
      pending.delete(id);
      held.delete(id);
      journaled.delete(id);
      options.journal?.clear(id);
      notify();
      return true;
    },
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
  /** `window`: `pagehide` / `pageshow` fire here, also for the back/forward cache. */
  window: EventSource;
}

const pageLifecycle = (lifecycle?: PageLifecycle): PageLifecycle | null =>
  lifecycle ?? (typeof document !== "undefined" && typeof window !== "undefined" ? { document, window } : null);

/**
 * Calls `onShow` whenever the page is in front of the user again: the tab becomes visible, or the
 * page is shown — which includes being restored from the back/forward cache, where it sat frozen
 * and heard nothing. Used to compare what the tab holds with what is stored meanwhile.
 *
 * Returns a function that removes the listeners.
 */
export const onPageShow = (onShow: () => void, lifecycle?: PageLifecycle): (() => void) => {
  const env = pageLifecycle(lifecycle);
  if (!env) return () => undefined;
  const onVisibility = () => {
    if (env.document.visibilityState === "visible") onShow();
  };
  env.document.addEventListener("visibilitychange", onVisibility);
  env.window.addEventListener("pageshow", onShow);
  return () => {
    env.document.removeEventListener("visibilitychange", onVisibility);
    env.window.removeEventListener("pageshow", onShow);
  };
};

/**
 * Calls `onHide` whenever the page stops being visible or is about to go away.
 *
 * `visibilitychange → hidden` is the last event a browser reliably delivers (tab switch, minimise,
 * app switch on mobile, and in current engines also reload, navigation and close). `pagehide` covers
 * engines and cases where the first does not fire on unload. `unload` is not used: it is unreliable
 * on mobile and keeps the page out of the back/forward cache. For `beforeunload` see `onPageLeaving`.
 *
 * Returns a function that removes the listeners.
 */
export const onPageHide = (onHide: () => void, lifecycle?: PageLifecycle): (() => void) => {
  const env = pageLifecycle(lifecycle);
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

export interface LeaveGuard {
  /** Adds the listener (`true`) or removes it (`false`). Idempotent. */
  arm(on: boolean): void;
  remove(): void;
}

/**
 * Calls `onLeave` when the page is asked to unload (`beforeunload`): a reload, a navigation away,
 * closing the tab. Never asks the user anything.
 *
 * Why this exists next to `onPageHide`: a conditional write has to read the stored record before it
 * may replace it, which takes one more turn of the event loop — and a page that is being torn down
 * does not get one (measured in Chromium, 2026-11-12: of 24 writes issued at `pagehide`, none
 * landed; the journal restored all 24). `beforeunload` fires earlier, while the page still runs —
 * for a reload or a navigation until the next document arrives — so the write issued here usually
 * completes. It is a head start, not a guarantee: the event is not delivered on mobile or to a tab
 * that is killed, and then the journal copy made when the change was (guarantee 10) carries it.
 *
 * The listener exists only while armed. A `beforeunload` listener can keep a page out of the
 * back/forward cache, so it is there only while something is unsaved.
 */
export const onPageLeaving = (onLeave: () => void, lifecycle?: PageLifecycle): LeaveGuard => {
  const env = pageLifecycle(lifecycle);
  let armed = false;
  return {
    arm(on) {
      if (!env || on === armed) return;
      armed = on;
      if (on) env.window.addEventListener("beforeunload", onLeave);
      else env.window.removeEventListener("beforeunload", onLeave);
    },
    remove() {
      this.arm(false);
    },
  };
};

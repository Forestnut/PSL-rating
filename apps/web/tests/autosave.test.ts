/**
 * The save path: when an edited analysis is written, and what happens when the page goes away first.
 *
 * Reported defect: autosave waited 450 ms and nothing was written when the page was hidden, so an
 * immediate reload, a closed tab or a hard navigation dropped the last change. The same timer saved
 * "whatever is open when it fires", so opening another analysis within that window dropped the change
 * of the previous one, and deleting an analysis or all local data could be undone by the pending save.
 *
 * Three layers are tested: the queue with a stand-in writer (timing and ordering), the journal against
 * a real IndexedDB (`fake-indexeddb`), and the store end to end.
 */
import "fake-indexeddb/auto";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSaveQueue, onPageHide, onPageLeaving, onPageShow, type SaveStatus } from "../src/lib/autosave";
import { emptyAnalysis, type Analysis, type AnalysisSnapshot } from "@facelab/domain/analysis/types";
import { BUILT_IN_PROFILES, cloneProfile } from "@facelab/domain/scoring/profiles";
import {
  LEGACY_JOURNAL_PREFIX,
  UNSAVED_JOURNAL_PREFIX,
  createUnsavedJournal,
  getDatabase,
  guardOf,
  migrateAnalysis,
  replayUnsavedJournal,
  repositories,
  resetDatabaseConnection,
  writeToken,
  type SaveOutcome,
} from "../src/lib/persistence";

// ------------------------------------------------------------------------------------ helpers

/** In-memory `localStorage`. `quota` makes `setItem` fail like a full or blocked store. */
const memoryStorage = (quota = Number.POSITIVE_INFINITY) => {
  const data = new Map<string, string>();
  return {
    data,
    get length() {
      return data.size;
    },
    key: (index: number) => [...data.keys()][index] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (value.length > quota) throw new DOMException("quota", "QuotaExceededError");
      data.set(key, value);
    },
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
  };
};

/**
 * The journal entries of one analysis that are in storage — from any page session, and from a build
 * that kept one slot per analysis. An assertion that there is none has to look under every key an
 * entry can be under.
 */
const journalSlots = (storage: ReturnType<typeof memoryStorage>, id: string) =>
  [...storage.data.entries()]
    .filter(([key]) => key === `${LEGACY_JOURNAL_PREFIX}${id}` || key.startsWith(`${UNSAVED_JOURNAL_PREFIX}${id}~`))
    .map(([key, raw]) => ({
      key,
      raw,
      entry: JSON.parse(raw) as { updatedAt: number; session?: string; analysis: { name: string } },
    }));

const freshDatabase = () => {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  (globalThis as unknown as { IDBKeyRange: typeof IDBKeyRange }).IDBKeyRange = IDBKeyRange;
  resetDatabaseConnection();
};

const analysis = (id: string, updatedAt: number, name = `state@${updatedAt}`): Analysis => ({
  ...emptyAnalysis(id, cloneProfile(BUILT_IN_PROFILES[0])),
  name,
  updatedAt,
});

/** A writer whose writes finish only when the test says so. `resolve("held")` is a refused write. */
const manualWriter = <T extends { id: string }>() => {
  const calls: { record: T; resolve: (answer?: "held") => void; reject: (error: Error) => void }[] = [];
  const write = (record: T) =>
    new Promise<void | "held">((resolve, reject) => {
      calls.push({ record, resolve, reject });
    });
  return { calls, write };
};

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
/** Lets promise continuations run without advancing any timer. */
const settle = async () => {
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
};

type Item = { id: string; value: number };

// ------------------------------------------------------------------------------------- queue

describe("save queue: timing", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("waits for a quiet period, then writes the newest state once", async () => {
    const writer = manualWriter<Item>();
    const queue = createSaveQueue<Item>({ write: writer.write, delayMs: 450 });
    queue.track({ id: "a", value: 1 });
    vi.advanceTimersByTime(300);
    queue.track({ id: "a", value: 2 });
    vi.advanceTimersByTime(449);
    expect(writer.calls).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(writer.calls.map((call) => call.record.value)).toEqual([2]);
  });

  it("never postpones a write for longer than the maximum wait", () => {
    const writer = manualWriter<Item>();
    const queue = createSaveQueue<Item>({ write: writer.write, delayMs: 450, maxWaitMs: 2000 });
    // An edit every 300 ms restarts the quiet period forever; before the cap nothing was written at all.
    for (let step = 0; step < 10; step += 1) {
      queue.track({ id: "a", value: step });
      vi.advanceTimersByTime(300);
    }
    expect(writer.calls.length).toBeGreaterThanOrEqual(1);
    // The first write started no later than two seconds after the first edit and carried the state of that moment.
    expect(writer.calls[0].record.value).toBe(6);
  });

  it("flush writes immediately, and the timer does not write a second time", async () => {
    const writer = manualWriter<Item>();
    const queue = createSaveQueue<Item>({ write: writer.write });
    queue.track({ id: "a", value: 1 });
    const flushed = queue.flush();
    expect(writer.calls).toHaveLength(1);
    writer.calls[0].resolve();
    await flushed;
    vi.advanceTimersByTime(5000);
    expect(writer.calls).toHaveLength(1);
    expect(queue.status()).toEqual({ unsaved: false, saving: false, error: null, held: [] });
  });
});

describe("save queue: ordering", () => {
  it("writes a change made during a write afterwards, never in parallel, and stays unsaved until then", async () => {
    const writer = manualWriter<Item>();
    const seen: SaveStatus[] = [];
    const queue = createSaveQueue<Item>({ write: writer.write, onChange: (status) => seen.push(status) });
    queue.track({ id: "a", value: 1 });
    const flushed = queue.flush();
    expect(writer.calls).toHaveLength(1);

    // The user keeps editing while the first write is in flight.
    queue.track({ id: "a", value: 2 });
    void queue.flush();
    await settle();
    expect(writer.calls).toHaveLength(1); // not started: one write at a time

    writer.calls[0].resolve();
    await settle();
    // The old code reported "saved" here although state 2 had never been written.
    expect(queue.status().unsaved).toBe(true);
    expect(writer.calls.map((call) => call.record.value)).toEqual([1, 2]);

    writer.calls[1].resolve();
    await flushed;
    expect(queue.status()).toEqual({ unsaved: false, saving: false, error: null, held: [] });
    expect(seen.at(-1)?.unsaved).toBe(false);
    expect(seen.filter((status) => !status.unsaved)).toHaveLength(1); // "saved" was announced exactly once, at the end
  });

  it("keeps unsaved state per record, so another record cannot shadow it", async () => {
    const writer = manualWriter<Item>();
    const queue = createSaveQueue<Item>({ write: writer.write });
    queue.track({ id: "first", value: 1 });
    queue.track({ id: "second", value: 1 }); // another analysis is opened and edited within the quiet period
    const flushed = queue.flush();
    await settle();
    writer.calls[0].resolve();
    await settle();
    writer.calls[1].resolve();
    await flushed;
    expect(writer.calls.map((call) => call.record.id)).toEqual(["first", "second"]);
  });

  it("starts a new pass when a flush is requested right after the previous one finished", async () => {
    const writer = manualWriter<Item>();
    const queue = createSaveQueue<Item>({ write: writer.write });
    queue.track({ id: "a", value: 1 });
    const first = queue.flush();
    writer.calls[0].resolve();
    // Queue the follow-up from a continuation of the very write that ends the pass.
    const second = first.then(() => {
      queue.track({ id: "a", value: 2 });
      return queue.flush();
    });
    await settle();
    expect(writer.calls.map((call) => call.record.value)).toEqual([1, 2]);
    writer.calls[1].resolve();
    await second;
    expect(queue.status().unsaved).toBe(false);
  });

  it("keeps the state when a write fails, reports the error and writes the newest state on the retry", async () => {
    const writer = manualWriter<Item>();
    const queue = createSaveQueue<Item>({ write: writer.write });
    queue.track({ id: "a", value: 1 });
    const flushed = queue.flush();
    writer.calls[0].reject(new Error("QuotaExceededError"));
    await flushed;
    expect(queue.status()).toEqual({ unsaved: true, saving: false, error: "QuotaExceededError", held: [] });

    queue.track({ id: "a", value: 2 });
    const retried = queue.flush();
    await settle();
    expect(writer.calls.at(-1)?.record.value).toBe(2);
    writer.calls.at(-1)?.resolve();
    await retried;
    expect(queue.status()).toEqual({ unsaved: false, saving: false, error: null, held: [] });
  });

  it("discard drops the queued state and waits for a write that is in flight", async () => {
    const writer = manualWriter<Item>();
    const cleared: string[] = [];
    const queue = createSaveQueue<Item>({
      write: writer.write,
      journal: { write: () => true, clear: (id) => cleared.push(id) },
    });
    queue.track({ id: "a", value: 1 });
    void queue.flush();
    queue.track({ id: "a", value: 2 });

    let discarded = false;
    const discarding = queue.discard("a").then(() => {
      discarded = true;
    });
    await settle();
    expect(discarded).toBe(false); // a delete must not overtake the write that is already on its way
    writer.calls[0].resolve();
    await discarding;
    await settle();
    expect(writer.calls).toHaveLength(1); // state 2 is never written
    expect(queue.hasUnsaved("a")).toBe(false);
    expect(cleared).toContain("a");
  });

  it("does not put a failed write back for a record that is being discarded", async () => {
    const writer = manualWriter<Item>();
    const queue = createSaveQueue<Item>({ write: writer.write });
    queue.track({ id: "a", value: 1 });
    void queue.flush();
    const discarding = queue.discard("a");
    writer.calls[0].reject(new Error("failed"));
    await discarding;
    await queue.flush();
    expect(writer.calls).toHaveLength(1);
    expect(queue.hasUnsaved("a")).toBe(false);
  });
});

describe("save queue: hiding the page", () => {
  it("journals and issues the write in the same task, without waiting for the timer", () => {
    const writer = manualWriter<Item>();
    const journal: Item[] = [];
    const queue = createSaveQueue<Item>({
      write: writer.write,
      journal: { write: (record) => journal.push(record) > 0, clear: () => undefined },
    });
    queue.track({ id: "a", value: 1 });
    void queue.flushNow();
    // No await before these assertions: both happened before `flushNow` returned.
    expect(journal).toEqual([{ id: "a", value: 1 }]);
    expect(writer.calls.map((call) => call.record.value)).toEqual([1]);
  });

  it("does not wait for a write in flight, and keeps the journal until the newest write is confirmed", async () => {
    const writer = manualWriter<Item>();
    const journal = new Map<string, Item>();
    const queue = createSaveQueue<Item>({
      write: writer.write,
      journal: { write: (record) => !!journal.set(record.id, record), clear: (id) => void journal.delete(id) },
    });
    queue.track({ id: "a", value: 1 });
    void queue.flush();
    queue.track({ id: "a", value: 2 });

    const hidden = queue.flushNow();
    expect(writer.calls.map((call) => call.record.value)).toEqual([1, 2]); // issued at once, in order
    expect(journal.get("a")?.value).toBe(2);

    writer.calls[0].resolve(); // the older write is confirmed first…
    await settle();
    expect(journal.get("a")?.value).toBe(2); // …which says nothing about the newer state
    writer.calls[1].resolve();
    await hidden;
    expect(journal.size).toBe(0);
    expect(queue.status().unsaved).toBe(false);
  });

  it("journals a write that is in flight when nothing newer is waiting", () => {
    const writer = manualWriter<Item>();
    const journal: Item[] = [];
    const queue = createSaveQueue<Item>({
      write: writer.write,
      journal: { write: (record) => journal.push(record) > 0, clear: () => undefined },
    });
    queue.track({ id: "a", value: 1 });
    void queue.flush(); // in flight, not confirmed
    void queue.flushNow();
    void queue.flushNow(); // `visibilitychange` and `pagehide` both fire on unload
    expect(journal).toEqual([{ id: "a", value: 1 }]); // once
    expect(writer.calls).toHaveLength(1); // and no duplicate write
  });

  it("is a no-op when everything is saved", () => {
    const writer = manualWriter<Item>();
    const journal: Item[] = [];
    const queue = createSaveQueue<Item>({
      write: writer.write,
      journal: { write: (record) => journal.push(record) > 0, clear: () => undefined },
    });
    void queue.flushNow();
    expect(writer.calls).toHaveLength(0);
    expect(journal).toHaveLength(0);
  });
});

describe("save queue: a change is journaled when it is made", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** A journal that counts what it was asked to do. `refuse` makes it answer like a full or blocked store. */
  const countingJournal = () => {
    const held = new Map<string, Item>();
    const log: string[] = [];
    const control = { refuse: false };
    return {
      held,
      log,
      control,
      options: {
        write: (record: Item) => {
          if (control.refuse) {
            log.push(`refused ${record.id}=${record.value}`);
            return false;
          }
          log.push(`write ${record.id}=${record.value}`);
          held.set(record.id, record);
          return true;
        },
        clear: (id: string) => {
          log.push(`clear ${id}`);
          held.delete(id);
        },
        onChange: true,
      },
    };
  };

  it("copies the state before `track` returns, while the store write still waits for the quiet period", async () => {
    const writer = manualWriter<Item>();
    const journal = countingJournal();
    const queue = createSaveQueue<Item>({ write: writer.write, delayMs: 450, journal: journal.options });

    queue.track({ id: "a", value: 1 });
    // No await, no timer: this is the state of the world if the page were killed on the next line.
    expect(journal.held.get("a")).toEqual({ id: "a", value: 1 });
    expect(writer.calls).toHaveLength(0);

    vi.advanceTimersByTime(449);
    expect(writer.calls).toHaveLength(0); // the store write is not earlier than before
    vi.advanceTimersByTime(1);
    expect(writer.calls.map((call) => call.record.value)).toEqual([1]);
    expect(journal.held.get("a")?.value).toBe(1); // issued is not confirmed
    writer.calls[0].resolve();
    await settle();
    expect(journal.held.size).toBe(0);
    expect(journal.log).toEqual(["write a=1", "clear a"]);
    expect(queue.status()).toEqual({ unsaved: false, saving: false, error: null, held: [] });
  });

  it("holds the newest state at every moment of an edit that overlaps a write", async () => {
    const writer = manualWriter<Item>();
    const journal = countingJournal();
    const queue = createSaveQueue<Item>({ write: writer.write, journal: journal.options });

    queue.track({ id: "a", value: 1 });
    const first = queue.flush(); // in flight
    queue.track({ id: "a", value: 2 }); // edited during the write
    expect(journal.held.get("a")?.value).toBe(2);
    queue.track({ id: "a", value: 3 });
    expect(journal.held.get("a")?.value).toBe(3);

    writer.calls[0].resolve(); // the first write is confirmed: it says nothing about states 2 and 3
    await settle();
    expect(journal.held.get("a")?.value).toBe(3);
    expect(writer.calls.map((call) => call.record.value)).toEqual([1, 3]); // one write at a time, newest state next
    writer.calls[1].resolve();
    await first;
    expect(journal.held.size).toBe(0);
    expect(journal.log).toEqual(["write a=1", "write a=2", "write a=3", "clear a"]);
  });

  it("keeps records apart: switching between two analyses leaves a copy of each until each is stored", async () => {
    const writer = manualWriter<Item>();
    const journal = countingJournal();
    const queue = createSaveQueue<Item>({ write: writer.write, journal: journal.options });

    queue.track({ id: "a", value: 1 });
    queue.track({ id: "b", value: 1 });
    queue.track({ id: "a", value: 2 });
    expect([...journal.held.values()]).toEqual([
      { id: "a", value: 2 },
      { id: "b", value: 1 },
    ]);

    const flushed = queue.flush();
    writer.calls[0].resolve(); // "a"
    await settle();
    expect([...journal.held.keys()]).toEqual(["b"]);
    writer.calls[1].resolve();
    await flushed;
    expect(journal.held.size).toBe(0);
  });

  it("does not copy the same state again when the page is hidden afterwards", () => {
    const writer = manualWriter<Item>();
    const journal = countingJournal();
    const queue = createSaveQueue<Item>({ write: writer.write, journal: journal.options });
    queue.track({ id: "a", value: 1 });
    void queue.flushNow();
    void queue.flushNow();
    expect(journal.log).toEqual(["write a=1"]);
    expect(writer.calls).toHaveLength(1);
  });

  it("keeps the copy when the store write fails, and removes it once a retry is stored", async () => {
    const writer = manualWriter<Item>();
    const journal = countingJournal();
    const queue = createSaveQueue<Item>({ write: writer.write, journal: journal.options });
    queue.track({ id: "a", value: 1 });
    const failed = queue.flush();
    writer.calls[0].reject(new Error("database unavailable"));
    await failed;
    expect(queue.status()).toEqual({ unsaved: true, saving: false, error: "database unavailable", held: [] });
    expect(journal.held.get("a")?.value).toBe(1);

    const retried = queue.flush();
    writer.calls[1].resolve();
    await retried;
    expect(journal.held.size).toBe(0);
    expect(journal.log).toEqual(["write a=1", "clear a"]); // the retry did not need a second copy
  });

  it("copies a held record too: the journal may be the only place its newest state is kept", async () => {
    const writer = manualWriter<Item>();
    const journal = countingJournal();
    const queue = createSaveQueue<Item>({ write: writer.write, journal: journal.options });
    queue.track({ id: "a", value: 1 });
    const refused = queue.flush();
    writer.calls[0].resolve("held");
    await refused;
    expect(journal.held.get("a")?.value).toBe(1); // a refused write does not remove the copy

    queue.track({ id: "a", value: 2 }); // editing goes on while a person has not decided
    expect(journal.held.get("a")?.value).toBe(2);
    vi.advanceTimersByTime(60_000);
    await settle();
    expect(writer.calls).toHaveLength(1); // and still no second write
  });

  it("issues the store write at once when the journal cannot take the copy", async () => {
    const writer = manualWriter<Item>();
    const journal = countingJournal();
    journal.control.refuse = true; // storage blocked or full
    const queue = createSaveQueue<Item>({ write: writer.write, delayMs: 450, journal: journal.options });

    queue.track({ id: "a", value: 1 });
    // Nothing durable holds the change, so it does not wait 450 ms for a quiet period.
    expect(writer.calls.map((call) => call.record.value)).toEqual([1]);

    // Still one write at a time: changes made meanwhile wait for it, and the newest goes next.
    queue.track({ id: "a", value: 2 });
    queue.track({ id: "a", value: 3 });
    expect(writer.calls).toHaveLength(1);
    writer.calls[0].resolve();
    await settle();
    expect(writer.calls.map((call) => call.record.value)).toEqual([1, 3]);
    writer.calls[1].resolve();
    await settle();
    expect(queue.status().unsaved).toBe(false);
    expect(journal.log).toEqual(["refused a=1", "refused a=2", "refused a=3"]);

    // The journal works again: back to the quiet period.
    journal.control.refuse = false;
    queue.track({ id: "a", value: 4 });
    expect(writer.calls).toHaveLength(2);
    expect(journal.held.get("a")?.value).toBe(4);
    vi.advanceTimersByTime(450);
    expect(writer.calls.map((call) => call.record.value)).toEqual([1, 3, 4]);
  });

  it("does not write a held record because the journal failed, nor a record tracked without scheduling", async () => {
    const writer = manualWriter<Item>();
    const journal = countingJournal();
    const queue = createSaveQueue<Item>({ write: writer.write, journal: journal.options });
    queue.track({ id: "a", value: 1 });
    const refused = queue.flush();
    writer.calls[0].resolve("held");
    await refused;

    journal.control.refuse = true;
    queue.track({ id: "a", value: 2 });
    queue.track({ id: "b", value: 1 }, { schedule: false });
    await settle();
    vi.advanceTimersByTime(60_000);
    await settle();
    expect(writer.calls).toHaveLength(1);
    expect(queue.unsavedIds().sort()).toEqual(["a", "b"]);
  });

  it("removes the copy when the record is discarded, also while its write is in flight", async () => {
    const writer = manualWriter<Item>();
    const journal = countingJournal();
    const queue = createSaveQueue<Item>({ write: writer.write, journal: journal.options });
    queue.track({ id: "a", value: 1 });
    void queue.flush(); // in flight
    queue.track({ id: "a", value: 2 }); // journaled, waiting
    const discarded = queue.discard("a");
    expect(journal.held.size).toBe(0); // gone before the write in flight has answered
    writer.calls[0].resolve();
    await discarded;
    await settle();
    vi.advanceTimersByTime(60_000);
    await settle();
    expect(journal.held.size).toBe(0);
    expect(writer.calls).toHaveLength(1); // state 2 is never written
    expect(queue.status().unsaved).toBe(false);
  });

  it("journals only when the page is hidden unless asked to journal on change", () => {
    const writer = manualWriter<Item>();
    const journal = countingJournal();
    const queue = createSaveQueue<Item>({ write: writer.write, journal: { ...journal.options, onChange: false } });
    queue.track({ id: "a", value: 1 });
    expect(journal.log).toEqual([]);
    void queue.flushNow();
    expect(journal.log).toEqual(["write a=1"]);
  });
});

describe("save queue: a refused write", () => {
  it("holds the record, keeps its state, writes other records, and does not try again until released", async () => {
    const writer = manualWriter<Item>();
    const seen: SaveStatus[] = [];
    const queue = createSaveQueue<Item>({ write: writer.write, onChange: (status) => seen.push(status) });
    queue.track({ id: "a", value: 1 });
    queue.track({ id: "b", value: 1 });
    const flushed = queue.flush();
    expect(writer.calls.map((call) => call.record.id)).toEqual(["a"]);
    writer.calls[0].resolve("held"); // the store found another tab's record
    await settle();
    expect(writer.calls.map((call) => call.record.id)).toEqual(["a", "b"]); // the next record is not blocked
    writer.calls[1].resolve();
    await flushed;

    expect(queue.status()).toEqual({ unsaved: true, saving: false, error: null, held: ["a"] });
    expect(queue.unsavedState("a")).toEqual({ id: "a", value: 1 });
    expect(queue.unsavedIds()).toEqual(["a"]);
    expect(seen.at(-1)?.held).toEqual(["a"]);

    await queue.flush();
    await queue.flushNow();
    expect(writer.calls).toHaveLength(2); // refused once is refused again: no retry

    queue.release("a");
    expect(queue.status().held).toEqual([]);
    const retried = queue.flush();
    expect(writer.calls.map((call) => `${call.record.id}${call.record.value}`)).toEqual(["a1", "b1", "a1"]);
    writer.calls[2].resolve();
    await retried;
    expect(queue.status()).toEqual({ unsaved: false, saving: false, error: null, held: [] });
    expect(queue.unsavedState("a")).toBeUndefined();
  });

  it("keeps the newest state while held: edits replace it, and only the newest is written after release", async () => {
    const writer = manualWriter<Item>();
    const queue = createSaveQueue<Item>({ write: writer.write });
    queue.track({ id: "a", value: 1 });
    const flushed = queue.flush();
    writer.calls[0].resolve("held");
    await flushed;

    queue.track({ id: "a", value: 2 });
    queue.track({ id: "a", value: 3 });
    await queue.flush();
    expect(writer.calls).toHaveLength(1);
    expect(queue.unsavedState("a")).toEqual({ id: "a", value: 3 });

    queue.release("a");
    const retried = queue.flush();
    expect(writer.calls.map((call) => call.record.value)).toEqual([1, 3]);
    writer.calls[1].resolve();
    await retried;
    expect(queue.status().unsaved).toBe(false);
  });

  it("copies a held state to the journal when the page is hidden, without issuing its write, and keeps the entry", async () => {
    const writer = manualWriter<Item>();
    const journal = new Map<string, Item>();
    const queue = createSaveQueue<Item>({
      write: writer.write,
      journal: { write: (record) => !!journal.set(record.id, record), clear: (id) => void journal.delete(id) },
    });
    queue.track({ id: "a", value: 1 });
    const flushed = queue.flush();
    writer.calls[0].resolve("held");
    await flushed;
    expect(journal.size).toBe(0);

    queue.track({ id: "a", value: 2 });
    void queue.flushNow();
    expect(journal.get("a")).toEqual({ id: "a", value: 2 }); // the only copy outside this page
    expect(writer.calls).toHaveLength(1);

    queue.release("a");
    const retried = queue.flush();
    writer.calls[1].resolve();
    await retried;
    expect(journal.size).toBe(0); // written, so the copy is no longer needed
  });

  it("holds a record on request and forgets the hold when the record is discarded", async () => {
    const writer = manualWriter<Item>();
    const queue = createSaveQueue<Item>({ write: writer.write });
    queue.track({ id: "a", value: 1 });
    queue.hold("a");
    await queue.flush();
    expect(writer.calls).toHaveLength(0);
    expect(queue.status()).toEqual({ unsaved: true, saving: false, error: null, held: ["a"] });

    await queue.discard("a");
    expect(queue.status()).toEqual({ unsaved: false, saving: false, error: null, held: [] });
    queue.track({ id: "a", value: 2 }); // a new record under the same id is written normally
    const flushed = queue.flush();
    expect(writer.calls.map((call) => call.record.value)).toEqual([2]);
    writer.calls[0].resolve();
    await flushed;
  });
});

describe("save queue: two overlapping writes of one record", () => {
  /** State 1 is in flight; the page is hidden, which issues state 2 without waiting. */
  const overlapping = () => {
    const writer = manualWriter<Item>();
    const queue = createSaveQueue<Item>({ write: writer.write });
    queue.track({ id: "a", value: 1 });
    void queue.flush();
    queue.track({ id: "a", value: 2 });
    const hidden = queue.flushNow();
    expect(writer.calls.map((call) => call.record.value)).toEqual([1, 2]);
    return { writer, queue, hidden };
  };

  it.each([
    ["the older fails first", [0, 1]],
    ["the newer fails first", [1, 0]],
  ])("keeps the newer state when both fail (%s)", async (_name, order) => {
    const { writer, queue, hidden } = overlapping();
    for (const index of order) {
      writer.calls[index].reject(new Error(`write ${index + 1} failed`));
      await settle();
    }
    await hidden;
    // The older state used to be put back first and then shadowed the newer one.
    expect(queue.unsavedState("a")).toEqual({ id: "a", value: 2 });
    const retried = queue.flush();
    expect(writer.calls.map((call) => call.record.value)).toEqual([1, 2, 2]);
    writer.calls[2].resolve();
    await retried;
    expect(queue.status()).toEqual({ unsaved: false, saving: false, error: null, held: [] });
  });

  it.each([
    ["the failure is reported first", [0, 1]],
    ["the success is reported first", [1, 0]],
  ])("never writes the older state after the newer one was stored (%s)", async (_name, order) => {
    const { writer, queue, hidden } = overlapping();
    for (const index of order) {
      if (index === 0) writer.calls[0].reject(new Error("the older write failed"));
      else writer.calls[1].resolve();
      await settle();
    }
    await hidden;
    // State 2 is stored. Putting state 1 back would write it over state 2 with the next flush.
    expect(queue.status()).toEqual({ unsaved: false, saving: false, error: null, held: [] });
    await queue.flush();
    expect(writer.calls).toHaveLength(2);
  });

  it("keeps the newer state when both are refused", async () => {
    const { writer, queue, hidden } = overlapping();
    writer.calls[0].resolve("held");
    await settle();
    writer.calls[1].resolve("held");
    await hidden;
    expect(queue.status().held).toEqual(["a"]);
    expect(queue.unsavedState("a")).toEqual({ id: "a", value: 2 });
  });

  it("reports the state in flight as the unsaved one while nothing newer is waiting", () => {
    const writer = manualWriter<Item>();
    const queue = createSaveQueue<Item>({ write: writer.write });
    expect(queue.unsavedState("a")).toBeUndefined();
    queue.track({ id: "a", value: 1 });
    void queue.flush();
    expect(queue.unsavedState("a")).toEqual({ id: "a", value: 1 });
    queue.track({ id: "a", value: 2 });
    expect(queue.unsavedState("a")).toEqual({ id: "a", value: 2 });
    expect(queue.unsavedIds()).toEqual(["a"]);
  });
});

describe("save queue: giving a state up after a decision", () => {
  /** A state the queue holds, as the store hands it over — the same object it tracked. */
  const state = (value: number): Item => ({ id: "a", value });

  it("removes exactly the state the caller already dealt with, and says so", () => {
    const writer = manualWriter<Item>();
    const queue = createSaveQueue<Item>({ write: writer.write });
    const first = state(1);
    queue.track(first);
    expect(queue.dropCurrent("a", first)).toBe(true);
    expect(queue.unsavedState("a")).toBeUndefined();
    expect(queue.status().unsaved).toBe(false);
    expect(writer.calls).toHaveLength(0); // nothing was written: a decision took the state instead
  });

  it("refuses when an edit was tracked after that state: the newer state is not the caller's to drop", () => {
    const writer = manualWriter<Item>();
    const queue = createSaveQueue<Item>({ write: writer.write });
    const first = state(1);
    const second = state(2);
    queue.track(first);
    queue.track(second);
    expect(queue.dropCurrent("a", first)).toBe(false);
    expect(queue.unsavedState("a")).toEqual(second);
    expect(queue.hasUnsaved("a")).toBe(true);
  });

  it("refuses while a write is in flight, so a state is not thrown away under it", async () => {
    const writer = manualWriter<Item>();
    const queue = createSaveQueue<Item>({ write: writer.write });
    const first = state(1);
    queue.track(first);
    const flushed = queue.flush();
    expect(writer.calls).toHaveLength(1);
    expect(queue.dropCurrent("a", first)).toBe(false);
    writer.calls[0].resolve();
    await flushed;
    expect(queue.status()).toEqual({ unsaved: false, saving: false, error: null, held: [] });
  });

  it("forgets the journal entry with the state, and leaves other records alone", () => {
    const cleared: string[] = [];
    const journal = { write: () => true, clear: (id: string) => void cleared.push(id) };
    const queue = createSaveQueue<Item>({ write: async () => undefined, journal });
    const a = state(1);
    queue.track(a);
    queue.track({ id: "b", value: 9 });
    expect(queue.dropCurrent("a", a)).toBe(true);
    expect(queue.unsavedIds()).toEqual(["b"]);
    expect(cleared).toEqual(["a"]);
  });

  it("releases a refused record too, so a settled decision is not held for ever", async () => {
    const queue = createSaveQueue<Item>({ write: async () => "held" });
    queue.track(state(1));
    await queue.flush();
    expect(queue.status().held).toEqual(["a"]);
    const held = queue.unsavedState("a")!;
    expect(queue.dropCurrent("a", held)).toBe(true);
    expect(queue.status()).toEqual({ unsaved: false, saving: false, error: null, held: [] });
  });

  it("says nothing was dropped for a record it does not hold", () => {
    const queue = createSaveQueue<Item>({ write: async () => undefined });
    expect(queue.dropCurrent("a", state(1))).toBe(false);
  });
});

describe("save queue: a state that came from the journal", () => {
  it("is not journaled a second time, and its entry is removed once the state is written", async () => {
    const writer = manualWriter<Item>();
    const written: Item[] = [];
    const cleared: string[] = [];
    const queue = createSaveQueue<Item>({
      write: writer.write,
      journal: { write: (record) => written.push(record) > 0, clear: (id) => void cleared.push(id) },
    });
    queue.track({ id: "a", value: 1 }, { schedule: false, journaled: true });
    queue.hold("a");
    void queue.flushNow();
    expect(written).toEqual([]); // the journal already holds exactly this state
    expect(writer.calls).toHaveLength(0);

    queue.release("a");
    const flushed = queue.flush();
    writer.calls[0].resolve();
    await flushed;
    expect(cleared).toEqual(["a"]);
  });
});

describe("page lifecycle", () => {
  it("reports the page coming back into view: visible again, or shown (also from the back/forward cache)", () => {
    const document = Object.assign(new EventTarget(), { visibilityState: "hidden" });
    const window = new EventTarget();
    const onShow = vi.fn();
    const remove = onPageShow(onShow, { document, window });

    document.dispatchEvent(new Event("visibilitychange")); // still hidden
    expect(onShow).toHaveBeenCalledTimes(0);
    document.visibilityState = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    expect(onShow).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("pageshow"));
    expect(onShow).toHaveBeenCalledTimes(2);

    remove();
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("pageshow"));
    expect(onShow).toHaveBeenCalledTimes(2);
    expect(() => onPageShow(() => undefined)()).not.toThrow(); // outside a browser
  });

  it("listens for beforeunload only while armed", () => {
    const document = Object.assign(new EventTarget(), { visibilityState: "visible" });
    const window = new EventTarget();
    const added = vi.spyOn(window, "addEventListener");
    const removed = vi.spyOn(window, "removeEventListener");
    const onLeave = vi.fn();
    const guard = onPageLeaving(onLeave, { document, window });

    window.dispatchEvent(new Event("beforeunload"));
    expect(onLeave).toHaveBeenCalledTimes(0); // nothing unsaved: no listener at all
    expect(added).not.toHaveBeenCalled();

    guard.arm(true);
    guard.arm(true);
    expect(added).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("beforeunload"));
    expect(onLeave).toHaveBeenCalledTimes(1);

    guard.arm(false);
    expect(removed).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("beforeunload"));
    expect(onLeave).toHaveBeenCalledTimes(1);

    guard.arm(true);
    guard.remove();
    window.dispatchEvent(new Event("beforeunload"));
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(() => onPageLeaving(() => undefined).arm(true)).not.toThrow(); // outside a browser
  });

  it("fires when the page becomes hidden and on pagehide, not when it becomes visible", () => {
    const document = Object.assign(new EventTarget(), { visibilityState: "visible" });
    const window = new EventTarget();
    const onHide = vi.fn();
    const remove = onPageHide(onHide, { document, window });

    document.dispatchEvent(new Event("visibilitychange")); // still visible
    expect(onHide).toHaveBeenCalledTimes(0);
    document.visibilityState = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    expect(onHide).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("pagehide"));
    expect(onHide).toHaveBeenCalledTimes(2);

    remove();
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("pagehide"));
    expect(onHide).toHaveBeenCalledTimes(2);
  });

  it("does nothing outside a browser", () => {
    expect(() => onPageHide(() => undefined)()).not.toThrow();
  });
});

// ------------------------------------------------------------------------------------ journal

describe("unsaved-change journal", () => {
  const snapshot = (id: string): AnalysisSnapshot => ({ id, createdAt: 1 }) as AnalysisSnapshot;
  const slot = (id: string, session: string) => `${UNSAVED_JOURNAL_PREFIX}${id}~${session}`;
  /** An entry as a build before per-session slots wrote it: one key per analysis, no session. */
  const legacyEntry = (id: string, updatedAt: number, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ version: 1, id, updatedAt, writtenAt: updatedAt, analysis: analysis(id, updatedAt), ...extra });

  it("stores the analysis without its snapshot history, in the slot of its page session", () => {
    const storage = memoryStorage();
    const journal = createUnsavedJournal(() => storage, "s1");
    const record = { ...analysis("a", 10), snapshots: [snapshot("s1")], snapshot: snapshot("s1") };
    expect(journal.write(record)).toBe(true);

    const [entry] = journal.entries();
    expect(entry.id).toBe("a");
    expect(entry.version).toBe(2);
    expect(entry.session).toBe("s1");
    expect(entry.updatedAt).toBe(10);
    expect(entry.analysis.name).toBe("state@10");
    expect("snapshots" in entry.analysis).toBe(false);
    expect("snapshot" in entry.analysis).toBe(false);
    expect([...storage.data.keys()]).toEqual([slot("a", "s1")]);
  });

  it("stays small enough for localStorage whatever the snapshot history holds", () => {
    const storage = memoryStorage();
    const journal = createUnsavedJournal(() => storage);
    const bulky = {
      ...snapshot("s"),
      results: { front: new Array(2000).fill({ metricId: "x", value: 1 }) },
    } as unknown as AnalysisSnapshot;
    journal.write({ ...analysis("a", 10), snapshots: new Array(40).fill(bulky), snapshot: bulky });
    expect([...storage.data.values()][0].length).toBeLessThan(40_000);
  });

  it("never throws when storage is blocked or full", () => {
    const blocked = createUnsavedJournal(() => null);
    expect(blocked.write(analysis("a", 1))).toBe(false);
    expect(blocked.entries()).toEqual([]);
    expect(blocked.entry("a")).toBeNull();
    expect(blocked.entriesOf("a")).toEqual([]);
    expect(() => blocked.clear("a")).not.toThrow();
    expect(() => blocked.clearAll()).not.toThrow();

    const tiny = memoryStorage(10);
    const full = createUnsavedJournal(() => tiny);
    expect(full.write(analysis("a", 1))).toBe(false);
    expect(tiny.data.size).toBe(0);
  });

  it("removes entries it cannot read and ignores foreign keys", () => {
    const storage = memoryStorage();
    storage.setItem(slot("broken", "s9"), "{not json");
    storage.setItem(`${LEGACY_JOURNAL_PREFIX}broken`, "{not json");
    // The body names another analysis than the key, …
    storage.setItem(
      `${LEGACY_JOURNAL_PREFIX}mismatch`,
      JSON.stringify({ version: 1, id: "other", updatedAt: 1, analysis: { id: "other" } }),
    );
    // … another session than the key, …
    storage.setItem(
      slot("a", "s9"),
      JSON.stringify({ version: 2, id: "a", session: "s8", updatedAt: 1, analysis: { id: "a" } }),
    );
    // … or is a per-session entry filed under the shared key of an earlier build.
    storage.setItem(
      `${LEGACY_JOURNAL_PREFIX}a`,
      JSON.stringify({ version: 2, id: "a", session: "s8", updatedAt: 1, analysis: { id: "a" } }),
    );
    storage.setItem("facelab.settings.v2", "{}");
    const journal = createUnsavedJournal(() => storage, "s1");
    journal.write(analysis("good", 5));
    expect(journal.entries().map((entry) => entry.id)).toEqual(["good"]);
    expect([...storage.data.keys()].sort()).toEqual(["facelab.settings.v2", slot("good", "s1")]);
    journal.clearAll();
    expect([...storage.data.keys()]).toEqual(["facelab.settings.v2"]);
  });

  it("gives each page session its own slot: two tabs with unsaved changes of one analysis do not replace each other's copy", () => {
    const storage = memoryStorage();
    const first = createUnsavedJournal(() => storage, "s1");
    const second = createUnsavedJournal(() => storage, "s2");
    first.write(analysis("a", 10, "first tab"));
    second.write(analysis("a", 20, "second tab"));
    expect([...storage.data.keys()].sort()).toEqual([slot("a", "s1"), slot("a", "s2")]);

    // Each journal reads every slot, newest change first.
    expect(first.entries().map((entry) => [entry.session, entry.analysis.name])).toEqual([
      ["s2", "second tab"],
      ["s1", "first tab"],
    ]);
    expect(first.entry("a")?.analysis.name).toBe("second tab");
    expect(second.entriesOf("a").map((entry) => entry.session)).toEqual(["s2", "s1"]);
    expect(first.entriesOf("b")).toEqual([]);

    // A newer state of the same session replaces that session's slot and nothing else.
    first.write(analysis("a", 30, "first tab, later"));
    expect(second.entries().map((entry) => entry.analysis.name)).toEqual(["first tab, later", "second tab"]);

    // Clearing — a confirmed write, a discarded change — is about the caller's own slot.
    second.clear("a");
    expect([...storage.data.keys()]).toEqual([slot("a", "s1")]);
    second.clear("a");
    expect(first.entry("a")?.analysis.name).toBe("first tab, later");
    first.clear("a");
    expect(storage.data.size).toBe(0);
  });

  it("still reads and removes the shared slot of an earlier build, and never writes one", () => {
    const storage = memoryStorage();
    storage.setItem(`${LEGACY_JOURNAL_PREFIX}a`, legacyEntry("a", 10, { expect: ["tab.1@5"], writeId: "tab.2" }));
    storage.setItem(`${LEGACY_JOURNAL_PREFIX}b`, legacyEntry("b", 12)); // from before write ids: no guard either
    const journal = createUnsavedJournal(() => storage, "s1");

    const entries = journal.entries();
    expect(entries.map((entry) => [entry.id, entry.version, entry.session])).toEqual([
      ["b", 1, undefined],
      ["a", 1, undefined],
    ]);
    expect(guardOf(journal.entry("a")!)).toEqual({ expect: ["tab.1@5"], writeId: "tab.2" });
    expect(guardOf(journal.entry("b")!)).toBeUndefined();

    // This session's change of the same analysis goes to its own slot; the old one is left alone …
    journal.write(analysis("a", 20, "this session"));
    expect([...storage.data.keys()].sort()).toEqual(
      [`${LEGACY_JOURNAL_PREFIX}a`, `${LEGACY_JOURNAL_PREFIX}b`, slot("a", "s1")].sort(),
    );
    journal.clear("a");
    expect([...storage.data.keys()].sort()).toEqual([`${LEGACY_JOURNAL_PREFIX}a`, `${LEGACY_JOURNAL_PREFIX}b`]);

    // … until it is removed as the entry it is.
    journal.remove(entries[1]);
    expect([...storage.data.keys()]).toEqual([`${LEGACY_JOURNAL_PREFIX}b`]);
    journal.clearAll();
    expect(storage.data.size).toBe(0);
  });

  it("removes another session's entry only while it is the one the caller saw", () => {
    const storage = memoryStorage();
    const owner = createUnsavedJournal(() => storage, "s1");
    const starting = createUnsavedJournal(() => storage, "s2");
    owner.write(analysis("a", 10), { expect: ["x@1"], writeId: "s1.1" });
    const [seen] = starting.entries();

    owner.write(analysis("a", 20), { expect: ["x@1"], writeId: "s1.2" }); // its tab is alive and journals a newer state meanwhile
    starting.remove(seen);
    expect(starting.entries().map((entry) => entry.updatedAt)).toEqual([20]);

    // Same edit time, another state: the write id tells them apart.
    const [current] = starting.entries();
    starting.remove({ ...current, writeId: "s1.1" });
    expect(starting.entries().map((entry) => entry.writeId)).toEqual(["s1.2"]);

    starting.remove(current);
    expect(starting.entries()).toEqual([]);
    expect(() => starting.remove(current)).not.toThrow(); // already gone
  });
});

describe("recovery at start-up", () => {
  beforeEach(freshDatabase);

  const journalOn = (storage: ReturnType<typeof memoryStorage>) => createUnsavedJournal(() => storage);

  const snapshot = (id: string): AnalysisSnapshot => ({ id, createdAt: 1 }) as AnalysisSnapshot;

  it("applies a journaled change that is newer than the stored record and keeps the stored snapshot history", async () => {
    await repositories.analyses.save({
      ...analysis("a", 10, "stored"),
      snapshots: [snapshot("s1")],
      snapshot: snapshot("s1"),
    });
    const journal = journalOn(memoryStorage());
    journal.write(analysis("a", 20, "last edit"));

    const replay = await replayUnsavedJournal(journal, repositories.analyses.recover);
    expect(replay).toEqual({ recovered: ["a"], stale: [], missing: [], conflict: [], failed: [] });
    const stored = await repositories.analyses.load("a");
    expect(stored?.name).toBe("last edit");
    expect(stored?.updatedAt).toBe(20);
    expect(stored?.snapshots.map((item) => item.id)).toEqual(["s1"]);
    expect(stored?.snapshot?.id).toBe("s1");
    expect(journal.entries()).toEqual([]);
  });

  it("strips mesh3d in the localStorage journal while keeping stored mesh3d on crash recovery", async () => {
    const sampleMesh: [number, number, number][] = Array.from({ length: 468 }, () => [0.5, 0.5, -0.02]);
    const storedRecord = analysis("mesh-rec", 10, "stored");
    storedRecord.landmarkSets.front = { view: "front", points: {}, customDefs: [], mesh3d: sampleMesh };
    await repositories.analyses.save(storedRecord);

    const storage = memoryStorage();
    const journal = journalOn(storage);
    const edited = analysis("mesh-rec", 20, "edited");
    edited.landmarkSets.front = { view: "front", points: {}, customDefs: [], mesh3d: sampleMesh };
    expect(journal.write(edited)).toBe(true);
    expect(journal.entry("mesh-rec")?.analysis.landmarkSets.front?.mesh3d).toBeUndefined();

    const replay = await replayUnsavedJournal(journal, repositories.analyses.recover);
    expect(replay.recovered).toEqual(["mesh-rec"]);
    const loaded = await repositories.analyses.load("mesh-rec");
    expect(loaded?.name).toBe("edited");
    expect(loaded?.landmarkSets.front?.mesh3d).toEqual(sampleMesh);
  });

  it("never overwrites a record that is as new or newer", async () => {
    await repositories.analyses.save(analysis("a", 30, "saved by another tab"));
    const journal = journalOn(memoryStorage());
    journal.write(analysis("a", 20, "older journal"));
    const replay = await replayUnsavedJournal(journal, repositories.analyses.recover);
    expect(replay.stale).toEqual(["a"]);
    expect((await repositories.analyses.load("a"))?.name).toBe("saved by another tab");
    expect(journal.entries()).toEqual([]);

    journal.write(analysis("a", 30, "same age"));
    expect((await replayUnsavedJournal(journal, repositories.analyses.recover)).stale).toEqual(["a"]);
    expect((await repositories.analyses.load("a"))?.name).toBe("saved by another tab");
  });

  it("never brings back an analysis that has been deleted", async () => {
    const journal = journalOn(memoryStorage());
    journal.write(analysis("gone", 20));
    const replay = await replayUnsavedJournal(journal, repositories.analyses.recover);
    expect(replay.missing).toEqual(["gone"]);
    expect(await repositories.analyses.load("gone")).toBeUndefined();
    expect(journal.entries()).toEqual([]);
  });

  it("keeps the entry for the next start when the store itself fails", async () => {
    const journal = journalOn(memoryStorage());
    journal.write(analysis("a", 20));
    const replay = await replayUnsavedJournal(journal, async () => {
      throw new Error("database unavailable");
    });
    expect(replay.failed).toEqual(["a"]);
    expect(journal.entries().map((entry) => entry.id)).toEqual(["a"]);
  });

  // ------------------------------------------------------- with a guard: by origin, not by clock

  const saved = (outcome: SaveOutcome) => {
    if (outcome.status !== "saved") throw new Error("expected the write to be stored");
    return outcome;
  };

  it("applies a journaled change while the stored record is the one it was made from — whatever the clocks say", async () => {
    const base = saved(
      await repositories.analyses.save({
        ...analysis("a", 50, "base"),
        snapshots: [snapshot("s1")],
        snapshot: snapshot("s1"),
      }),
    );
    // The edit carries an *earlier* time than the stored record: the clock was set back in between.
    const outcome = await repositories.analyses.recover(analysis("a", 40, "last edit"), {
      expect: [base.token],
      writeId: "tab.2",
    });
    expect(outcome).toBe("recovered");
    const stored = await repositories.analyses.load("a");
    expect(stored?.name).toBe("last edit");
    expect(stored?.writeId).toBe("tab.2"); // under the id its tab gave it, so that tab recognises it
    expect(stored?.revision).toBe(2);
    expect(stored?.snapshots.map((item) => item.id)).toEqual(["s1"]);
  });

  it("reports a conflict and writes nothing when somebody else stored the record since — even an older-looking one", async () => {
    const base = saved(await repositories.analyses.save(analysis("a", 10, "base")));
    await repositories.analyses.save(analysis("a", 15, "saved by another tab"), { expect: [base.token] });
    const journal = journalOn(memoryStorage());
    // Newer by the clock, which is exactly what used to make it overwrite the other tab's save.
    journal.write(analysis("a", 20, "edit of the closed tab"), { expect: [base.token], writeId: "tab.2" });

    const replay = await replayUnsavedJournal(journal, repositories.analyses.recover);
    expect(replay).toEqual({ recovered: [], stale: [], missing: [], conflict: ["a"], failed: [] });
    const stored = await repositories.analyses.load("a");
    expect(stored?.name).toBe("saved by another tab");
    expect(stored?.revision).toBe(2);
    // The entry is the only copy of that edit: it stays until a person decides.
    expect(journal.entry("a")?.analysis.name).toBe("edit of the closed tab");
    expect((await replayUnsavedJournal(journal, repositories.analyses.recover)).conflict).toEqual(["a"]);
  });

  it("is stale when the stored record is this very state: the write issued while the page closed did land", async () => {
    const base = saved(await repositories.analyses.save(analysis("a", 10, "base")));
    await repositories.analyses.save(analysis("a", 20, "last edit"), { expect: [base.token], writeId: "tab.2" });
    const journal = journalOn(memoryStorage());
    journal.write(analysis("a", 20, "last edit"), { expect: [base.token], writeId: "tab.2" });
    const replay = await replayUnsavedJournal(journal, repositories.analyses.recover);
    expect(replay.stale).toEqual(["a"]);
    expect((await repositories.analyses.load("a"))?.revision).toBe(2); // not written a second time
    expect(journal.entries()).toEqual([]);
  });

  it("is stale when the same tab stored a later state than the journaled one", async () => {
    const base = saved(await repositories.analyses.save(analysis("a", 10, "base")));
    await repositories.analyses.save(analysis("a", 30, "later state of the same tab"), {
      expect: [base.token],
      writeId: "tab.3",
    });
    const outcome = await repositories.analyses.recover(analysis("a", 20, "earlier state"), {
      expect: [base.token],
      writeId: "tab.2",
    });
    expect(outcome).toBe("stale");
    expect((await repositories.analyses.load("a"))?.name).toBe("later state of the same tab");
  });

  it("does not take a later write of another tab for its own", async () => {
    const base = saved(await repositories.analyses.save(analysis("a", 10, "base")));
    await repositories.analyses.save(analysis("a", 30, "another tab"), { expect: [base.token], writeId: "other.3" });
    expect(
      await repositories.analyses.recover(analysis("a", 20, "mine"), { expect: [base.token], writeId: "tab.2" }),
    ).toBe("conflict");
  });

  it("never brings a deleted analysis back, guard or not", async () => {
    expect(await repositories.analyses.recover(analysis("gone", 20), { expect: ["x@1"], writeId: "tab.2" })).toBe(
      "missing",
    );
    expect(await repositories.analyses.load("gone")).toBeUndefined();
  });

  it("stores the guard with the entry and ignores one that is damaged", () => {
    const storage = memoryStorage();
    const journal = journalOn(storage);
    journal.write(analysis("a", 20), { expect: ["tab.1@10"], writeId: "tab.2" });
    const entry = journal.entry("a")!;
    expect(guardOf(entry)).toEqual({ expect: ["tab.1@10"], writeId: "tab.2" });
    expect(journal.entry("other")).toBeNull();

    journal.write(analysis("b", 20)); // as entries were written before write ids
    expect(guardOf(journal.entry("b")!)).toBeUndefined();
    const damagedGuards = [
      { expect: "tab.1@10", writeId: "tab.2" },
      { expect: [1], writeId: "tab.2" },
      { expect: ["tab.1@10"], writeId: "" },
      { expect: ["tab.1@10"], writeId: undefined },
      { expect: undefined, writeId: "tab.2" },
    ];
    for (const damaged of damagedGuards) {
      expect(guardOf({ ...entry, ...damaged } as never), JSON.stringify(damaged)).toBeUndefined();
    }
  });
});

// ----------------------------------------------------------------------------- conditional write

describe("conditional write: what storage does when two tabs hold one analysis", () => {
  beforeEach(freshDatabase);

  const saved = (outcome: SaveOutcome) => {
    if (outcome.status !== "saved") throw new Error("expected the write to be stored");
    return outcome;
  };

  it("stamps every stored write with a revision that counts up and a write id of its own", async () => {
    const first = saved(await repositories.analyses.save(analysis("a", 10)));
    const second = saved(await repositories.analyses.save(analysis("a", 20)));
    expect([first.revision, second.revision]).toEqual([1, 2]);
    expect(second.writeId).not.toBe(first.writeId);
    const stored = (await repositories.analyses.load("a"))!;
    expect(stored.revision).toBe(2);
    expect(stored.writeId).toBe(second.writeId);
    expect(second.token).toBe(writeToken(stored));
    // What the caller holds in memory says nothing: the stored stamps are the adapter's.
    const third = saved(await repositories.analyses.save({ ...analysis("a", 30), revision: 99, writeId: "made-up" }));
    expect(third.revision).toBe(3);
    expect((await repositories.analyses.load("a"))?.writeId).toBe(third.writeId);
  });

  it("uses the write id it is given, so the caller knows the token before the write lands", async () => {
    const outcome = saved(await repositories.analyses.save(analysis("a", 10), { writeId: "tab.7" }));
    expect(outcome).toEqual({ status: "saved", revision: 1, writeId: "tab.7", token: "tab.7@10" });
  });

  it("writes only while the stored record is a state the caller knows, and says what is there instead", async () => {
    const base = saved(await repositories.analyses.save(analysis("a", 10, "base")));
    const mine = saved(await repositories.analyses.save(analysis("a", 20, "tab A"), { expect: [base.token] }));

    // Tab B still holds the base and is newer by the clock. Last-save-wins would store it.
    const refused = await repositories.analyses.save(analysis("a", 99, "tab B"), { expect: [base.token] });
    expect(refused.status).toBe("conflict");
    expect(refused.status === "conflict" && refused.stored?.name).toBe("tab A");
    const stored = (await repositories.analyses.load("a"))!;
    expect([stored.name, stored.revision, stored.writeId]).toEqual(["tab A", 2, mine.writeId]);

    // Once the caller knows the stored state, the same write goes through.
    expect(
      (await repositories.analyses.save(analysis("a", 99, "tab B"), { expect: [base.token, mine.token] })).status,
    ).toBe("saved");
  });

  it("stores exactly one of two writes issued at the same moment from the same base", async () => {
    const base = saved(await repositories.analyses.save(analysis("a", 10, "base")));
    // Neither is awaited before the other is issued: both transactions exist before either has run.
    const outcomes = await Promise.all([
      repositories.analyses.save(analysis("a", 20, "tab A"), { expect: [base.token] }),
      repositories.analyses.save(analysis("a", 20, "tab B"), { expect: [base.token] }),
    ]);
    expect(outcomes.map((outcome) => outcome.status)).toEqual(["saved", "conflict"]);
    expect(outcomes[1].status === "conflict" && outcomes[1].stored?.name).toBe("tab A");
    const stored = (await repositories.analyses.load("a"))!;
    expect([stored.name, stored.revision]).toEqual(["tab A", 2]);
  });

  it("refuses to write a deleted analysis back", async () => {
    const base = saved(await repositories.analyses.save(analysis("a", 10)));
    await repositories.analyses.remove("a");
    const outcome = await repositories.analyses.save(analysis("a", 20, "edited after the delete"), {
      expect: [base.token],
    });
    expect(outcome).toEqual({ status: "conflict", stored: null });
    expect(await repositories.analyses.load("a")).toBeUndefined();
  });

  it("treats a record from before write ids like any other state", async () => {
    const db = await getDatabase();
    const legacy = migrateAnalysis(analysis("a", 10, "stored by an earlier version"));
    await db.put("analyses", legacy);
    expect(legacy.writeId).toBeUndefined();
    expect(writeToken(legacy)).toBe("@10");

    expect((await repositories.analyses.save(analysis("a", 20, "stale tab"), { expect: ["@9"] })).status).toBe(
      "conflict",
    );
    const outcome = saved(
      await repositories.analyses.save(analysis("a", 20, "first stamped write"), { expect: ["@10"] }),
    );
    expect(outcome.revision).toBe(1);
    expect((await repositories.analyses.load("a"))?.writeId).toBe(outcome.writeId);
  });

  it("notices a write by a build without write ids: the id comes back unchanged, the edit time does not", async () => {
    const base = saved(await repositories.analyses.save(analysis("a", 10, "base")));
    const db = await getDatabase();
    // What such a build does: spread the record it read, change it, put it.
    await db.put("analyses", { ...(await db.get("analyses", "a"))!, name: "edited by the old build", updatedAt: 15 });
    expect((await db.get("analyses", "a"))?.writeId).toBe(base.writeId);

    const outcome = await repositories.analyses.save(analysis("a", 20, "new build"), { expect: [base.token] });
    expect(outcome.status).toBe("conflict");
    expect((await repositories.analyses.load("a"))?.name).toBe("edited by the old build");
  });

  it("writes unconditionally only when no expectation is given", async () => {
    saved(await repositories.analyses.save(analysis("a", 10, "base")));
    expect((await repositories.analyses.save(analysis("a", 5, "explicit overwrite"))).status).toBe("saved");
    expect((await repositories.analyses.load("a"))?.name).toBe("explicit overwrite");
    // An empty expectation is an expectation: nothing matches it.
    expect((await repositories.analyses.save(analysis("a", 20), { expect: [] })).status).toBe("conflict");
    expect((await repositories.analyses.save(analysis("new", 20), { expect: [] })).status).toBe("conflict");
    expect(await repositories.analyses.load("new")).toBeUndefined();
  });

  it("stamps what a backup import replaces, so a tab that holds the old record cannot write over the import", async () => {
    const base = saved(await repositories.analyses.save(analysis("a", 10, "in the backup")));
    const backup = await repositories.data.exportAll();
    const edited = saved(
      await repositories.analyses.save(analysis("a", 20, "edited after the backup"), { expect: [base.token] }),
    );

    await repositories.data.importAll(backup, { onConflict: "replace" });
    const restored = (await repositories.analyses.load("a"))!;
    expect(restored.name).toBe("in the backup");
    expect(restored.revision).toBe(3); // one more than what it replaced, not the number in the file
    expect([base.writeId, edited.writeId]).not.toContain(restored.writeId);

    const stale = await repositories.analyses.save(analysis("a", 30, "tab that slept through the import"), {
      expect: [edited.token],
    });
    expect(stale.status).toBe("conflict");
    // Not even the token of the very record that was in the backup: the import is a write of its own.
    expect((await repositories.analyses.save(analysis("a", 30, "x"), { expect: [base.token] })).status).toBe(
      "conflict",
    );
  });

  it("keeps valid stamps when a record is read and drops damaged ones", () => {
    const kept = migrateAnalysis({ ...analysis("a", 10), revision: 4, writeId: "tab.4" });
    expect([kept.revision, kept.writeId]).toEqual([4, "tab.4"]);
    const dropped = migrateAnalysis({ ...analysis("a", 10), revision: "4", writeId: 7 } as never);
    expect("revision" in dropped).toBe(false);
    expect("writeId" in dropped).toBe(false);
    expect(migrateAnalysis(analysis("a", 10)).revision).toBeUndefined(); // absent stays absent
  });
});

// -------------------------------------------------------------------------------------- store

/**
 * The store and the persistence layer are loaded afresh for every test (and again to stand in for
 * "the next session"), over one IndexedDB and one localStorage. `saves.hang` makes the adapter accept
 * a write and never confirm it, which is what a page that dies mid-write looks like from the inside.
 *
 * `vi.doMock` after `vi.resetModules()`, not a hoisted `vi.mock`: a hoisted factory runs once per
 * file, so every "session" would share one persistence module and one database connection.
 */
const saves = { hang: false, issued: [] as string[] };

const loadPage = async () => {
  vi.resetModules();
  vi.doMock("../src/lib/persistence", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../src/lib/persistence")>();
    return {
      ...actual,
      saveAnalysis: (record: Analysis, options?: Parameters<typeof actual.saveAnalysis>[1]) => {
        saves.issued.push(record.name);
        return saves.hang ? new Promise<never>(() => undefined) : actual.saveAnalysis(record, options);
      },
    };
  });
  return Promise.all([import("../src/store/analysis"), import("../src/lib/persistence")]);
};

describe("store: the last change survives", () => {
  let storage: ReturnType<typeof memoryStorage>;

  const session = async () => {
    const [{ useAnalysisStore, installAutosaveGuards }, persistence] = await loadPage();
    const document = Object.assign(new EventTarget(), { visibilityState: "visible" });
    const window = new EventTarget();
    installAutosaveGuards({ document, window });
    const store = () => useAnalysisStore.getState();
    await store().hydrate();
    return {
      store,
      load: (id: string) => persistence.repositories.analyses.load(id),
      list: () => persistence.repositories.analyses.list(),
      hide: () => {
        document.visibilityState = "hidden";
        document.dispatchEvent(new Event("visibilitychange"));
        window.dispatchEvent(new Event("pagehide"));
      },
    };
  };

  beforeEach(() => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    (globalThis as unknown as { IDBKeyRange: typeof IDBKeyRange }).IDBKeyRange = IDBKeyRange;
    storage = memoryStorage();
    // Automatic snapshots are a second write per save; these tests are about the first.
    storage.setItem("facelab.settings.v2", JSON.stringify({ analysis: { autoSnapshotOnSave: false } }));
    (globalThis as unknown as { localStorage: unknown }).localStorage = storage;
    saves.hang = false;
    saves.issued.length = 0;
  });

  afterEach(() => {
    vi.doUnmock("../src/lib/persistence");
    delete (globalThis as unknown as { localStorage?: unknown }).localStorage;
  });

  it("writes an edit when the page is hidden right after it, without waiting for the timer", async () => {
    const page = await session();
    const id = await page.store().createAnalysis({ name: "created" });
    page.store().rename("renamed");
    expect((await page.load(id))?.name).toBe("created"); // the 450 ms quiet period has not passed

    page.hide();
    await tick();
    await tick();
    expect((await page.load(id))?.name).toBe("renamed");
    expect(page.store().dirty).toBe(false);
    expect(journalSlots(storage, id)).toEqual([]); // confirmed, so the journal entry is gone
  });

  it("restores the edit at the next start when the page died before the write was confirmed", async () => {
    const first = await session();
    const id = await first.store().createAnalysis({ name: "created" });
    saves.hang = true; // from here on the store never confirms a write
    first.store().rename("typed just before closing the tab");
    first.hide();
    await tick();
    expect(journalSlots(storage, id)).toHaveLength(1);
    expect((await first.load(id))?.name).toBe("created");

    saves.hang = false;
    const next = await session();
    expect(next.store().recovered).toEqual([id]);
    expect(next.store().library.find((item) => item.id === id)?.name).toBe("typed just before closing the tab");
    expect((await next.load(id))?.name).toBe("typed just before closing the tab");
    expect(journalSlots(storage, id)).toEqual([]);

    const later = await session(); // nothing left to recover
    expect(later.store().recovered).toEqual([]);
  });

  it("keeps the edit of one analysis when another is opened straight away", async () => {
    const page = await session();
    const first = await page.store().createAnalysis({ name: "first" });
    const second = await page.store().createAnalysis({ name: "second" });
    await page.store().openAnalysis(first);
    page.store().rename("first, edited");
    await page.store().openAnalysis(second); // the timer used to save "second" and drop this change
    expect(page.store().active?.id).toBe(second);
    expect((await page.load(first))?.name).toBe("first, edited");
  });

  it("does not replace a newer state in memory with the stored one when the same analysis is opened again", async () => {
    const page = await session();
    const id = await page.store().createAnalysis({ name: "created" });
    page.store().rename("edited");
    await page.store().openAnalysis(id);
    expect(page.store().active?.name).toBe("edited");
  });

  it("does not bring a deleted analysis back", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const page = await session();
      const id = await page.store().createAnalysis({ name: "created" });
      page.store().rename("edited, then deleted");
      await page.store().removeAnalysis(id);
      vi.advanceTimersByTime(5000); // the pending save used to fire here and write the record back
      await tick();
      expect(await page.load(id)).toBeUndefined();
      expect(journalSlots(storage, id)).toEqual([]);
      page.hide();
      await tick();
      expect(await page.load(id)).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves nothing behind after local data is wiped", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const page = await session();
      await page.store().createAnalysis({ name: "created" });
      page.store().rename("edited, then everything deleted");
      await page.store().wipeLocalData();
      vi.advanceTimersByTime(5000);
      page.hide();
      await tick();
      expect(await page.list()).toEqual([]);
      expect(page.store().active).toBeNull();
      expect(page.store().library).toEqual([]);
      expect([...storage.data.keys()].filter((key) => key.startsWith(UNSAVED_JOURNAL_PREFIX))).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports unsaved until the newest state is stored, and save() resolves only then", async () => {
    const page = await session();
    const id = await page.store().createAnalysis({ name: "created" });
    page.store().rename("one");
    expect(page.store().dirty).toBe(true);
    const saving = page.store().save();
    page.store().rename("two"); // edited while the first write is on its way
    await saving;
    expect(page.store().dirty).toBe(false);
    expect((await page.load(id))?.name).toBe("two");
  });

  it("stores a snapshot through the same path as every other change", async () => {
    const page = await session();
    const id = await page.store().createAnalysis({ name: "created" });
    page.store().fetchSnapshot();
    expect(page.store().dirty).toBe(true);
    await page.store().save();
    const stored = await page.load(id);
    expect(stored?.snapshots).toHaveLength(1);
    expect(stored?.snapshot?.id).toBe(stored?.snapshots[0].id);
    expect(page.store().library[0].snapshots).toHaveLength(1);
  });

  it("releases the analysis held in memory after storage was changed behind the store", async () => {
    const page = await session();
    const id = await page.store().createAnalysis({ name: "mine" });
    page.store().rename("mine, edited");
    await page.store().beforeStorageChange();
    expect((await page.load(id))?.name).toBe("mine, edited"); // the import sees the pending edit

    // A restored backup replaces the record.
    const { repositories: repos } = await import("../src/lib/persistence");
    await repos.analyses.save({ ...(await page.load(id))!, name: "from the backup", updatedAt: Date.now() + 1000 });
    await page.store().afterStorageChange();
    expect(page.store().active).toBeNull();
    expect(page.store().library.find((item) => item.id === id)?.name).toBe("from the backup");
    await page.store().openAnalysis(id);
    page.store().rename("from the backup, edited");
    await page.store().save();
    expect((await page.load(id))?.name).toBe("from the backup, edited");
  });
});

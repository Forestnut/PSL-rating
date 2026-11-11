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
import { createSaveQueue, onPageHide, type SaveStatus } from "../src/lib/autosave";
import { emptyAnalysis, type Analysis, type AnalysisSnapshot } from "../src/domain/analysis/types";
import { BUILT_IN_PROFILES, cloneProfile } from "../src/domain/scoring/profiles";
import {
  UNSAVED_JOURNAL_PREFIX,
  createUnsavedJournal,
  replayUnsavedJournal,
  repositories,
  resetDatabaseConnection,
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

/** A writer whose writes finish only when the test says so. */
const manualWriter = <T extends { id: string }>() => {
  const calls: { record: T; resolve: () => void; reject: (error: Error) => void }[] = [];
  const write = (record: T) =>
    new Promise<void>((resolve, reject) => {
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
    expect(queue.status()).toEqual({ unsaved: false, saving: false, error: null });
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
    expect(queue.status()).toEqual({ unsaved: false, saving: false, error: null });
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
    expect(queue.status()).toEqual({ unsaved: true, saving: false, error: "QuotaExceededError" });

    queue.track({ id: "a", value: 2 });
    const retried = queue.flush();
    await settle();
    expect(writer.calls.at(-1)?.record.value).toBe(2);
    writer.calls.at(-1)?.resolve();
    await retried;
    expect(queue.status()).toEqual({ unsaved: false, saving: false, error: null });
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

describe("page lifecycle", () => {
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
  const snapshot = (id: string): AnalysisSnapshot => ({ id, createdAt: 1 } as AnalysisSnapshot);

  it("stores the analysis without its snapshot history", () => {
    const storage = memoryStorage();
    const journal = createUnsavedJournal(() => storage);
    const record = { ...analysis("a", 10), snapshots: [snapshot("s1")], snapshot: snapshot("s1") };
    expect(journal.write(record)).toBe(true);

    const [entry] = journal.entries();
    expect(entry.id).toBe("a");
    expect(entry.updatedAt).toBe(10);
    expect(entry.analysis.name).toBe("state@10");
    expect("snapshots" in entry.analysis).toBe(false);
    expect("snapshot" in entry.analysis).toBe(false);
    expect([...storage.data.keys()]).toEqual([`${UNSAVED_JOURNAL_PREFIX}a`]);
  });

  it("stays small enough for localStorage whatever the snapshot history holds", () => {
    const storage = memoryStorage();
    const journal = createUnsavedJournal(() => storage);
    const bulky = { ...snapshot("s"), results: { front: new Array(2000).fill({ metricId: "x", value: 1 }) } } as unknown as AnalysisSnapshot;
    journal.write({ ...analysis("a", 10), snapshots: new Array(40).fill(bulky), snapshot: bulky });
    expect([...storage.data.values()][0].length).toBeLessThan(40_000);
  });

  it("never throws when storage is blocked or full", () => {
    const blocked = createUnsavedJournal(() => null);
    expect(blocked.write(analysis("a", 1))).toBe(false);
    expect(blocked.entries()).toEqual([]);
    expect(() => blocked.clear("a")).not.toThrow();

    const tiny = memoryStorage(10);
    const full = createUnsavedJournal(() => tiny);
    expect(full.write(analysis("a", 1))).toBe(false);
    expect(tiny.data.size).toBe(0);
  });

  it("removes entries it cannot read and ignores foreign keys", () => {
    const storage = memoryStorage();
    storage.setItem(`${UNSAVED_JOURNAL_PREFIX}broken`, "{not json");
    storage.setItem(`${UNSAVED_JOURNAL_PREFIX}mismatch`, JSON.stringify({ version: 1, id: "other", updatedAt: 1, analysis: { id: "other" } }));
    storage.setItem("facelab.settings.v2", "{}");
    const journal = createUnsavedJournal(() => storage);
    journal.write(analysis("good", 5));
    expect(journal.entries().map((entry) => entry.id)).toEqual(["good"]);
    expect([...storage.data.keys()].sort()).toEqual(["facelab.settings.v2", `${UNSAVED_JOURNAL_PREFIX}good`]);
    journal.clearAll();
    expect([...storage.data.keys()]).toEqual(["facelab.settings.v2"]);
  });

  it("clears an entry only while it is the one the caller saw", () => {
    const storage = memoryStorage();
    const journal = createUnsavedJournal(() => storage);
    journal.write(analysis("a", 10));
    journal.write(analysis("a", 20)); // another tab journals a newer state meanwhile
    journal.clear("a", { ifUpdatedAt: 10 });
    expect(journal.entries().map((entry) => entry.updatedAt)).toEqual([20]);
    journal.clear("a", { ifUpdatedAt: 20 });
    expect(journal.entries()).toEqual([]);
  });
});

describe("recovery at start-up", () => {
  beforeEach(freshDatabase);

  const journalOn = (storage: ReturnType<typeof memoryStorage>) => createUnsavedJournal(() => storage);

  const snapshot = (id: string): AnalysisSnapshot => ({ id, createdAt: 1 } as AnalysisSnapshot);

  it("applies a journaled change that is newer than the stored record and keeps the stored snapshot history", async () => {
    await repositories.analyses.save({ ...analysis("a", 10, "stored"), snapshots: [snapshot("s1")], snapshot: snapshot("s1") });
    const journal = journalOn(memoryStorage());
    journal.write(analysis("a", 20, "last edit"));

    const replay = await replayUnsavedJournal(journal, repositories.analyses.recover);
    expect(replay).toEqual({ recovered: ["a"], stale: [], missing: [], failed: [] });
    const stored = await repositories.analyses.load("a");
    expect(stored?.name).toBe("last edit");
    expect(stored?.updatedAt).toBe(20);
    expect(stored?.snapshots.map((item) => item.id)).toEqual(["s1"]);
    expect(stored?.snapshot?.id).toBe("s1");
    expect(journal.entries()).toEqual([]);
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
});

// -------------------------------------------------------------------------------------- store

/**
 * The store is loaded afresh for every test (and again to stand in for "the next session"), with one
 * IndexedDB and one localStorage shared between the two. `saves.hang` makes the adapter accept a write
 * and never confirm it, which is what a page that dies mid-write looks like from the inside.
 */
const saves = vi.hoisted(() => ({ hang: false, issued: [] as string[] }));

vi.mock("../src/lib/persistence", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/persistence")>();
  return {
    ...actual,
    saveAnalysis: (record: Analysis) => {
      saves.issued.push(record.name);
      return saves.hang ? new Promise<void>(() => undefined) : actual.saveAnalysis(record);
    },
  };
});

describe("store: the last change survives", () => {
  let storage: ReturnType<typeof memoryStorage>;

  const session = async () => {
    vi.resetModules();
    const [{ useAnalysisStore, installAutosaveGuards }, persistence] = await Promise.all([
      import("../src/store/analysis"),
      import("../src/lib/persistence"),
    ]);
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
    expect(storage.data.has(`${UNSAVED_JOURNAL_PREFIX}${id}`)).toBe(false); // confirmed, so the journal entry is gone
  });

  it("restores the edit at the next start when the page died before the write was confirmed", async () => {
    const first = await session();
    const id = await first.store().createAnalysis({ name: "created" });
    saves.hang = true; // from here on the store never confirms a write
    first.store().rename("typed just before closing the tab");
    first.hide();
    await tick();
    expect(storage.data.has(`${UNSAVED_JOURNAL_PREFIX}${id}`)).toBe(true);
    expect((await first.load(id))?.name).toBe("created");

    saves.hang = false;
    const next = await session();
    expect(next.store().recovered).toEqual([id]);
    expect(next.store().library.find((item) => item.id === id)?.name).toBe("typed just before closing the tab");
    expect((await next.load(id))?.name).toBe("typed just before closing the tab");
    expect(storage.data.has(`${UNSAVED_JOURNAL_PREFIX}${id}`)).toBe(false);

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
      expect(storage.data.has(`${UNSAVED_JOURNAL_PREFIX}${id}`)).toBe(false);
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

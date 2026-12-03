/**
 * The same analysis open in two tabs.
 *
 * Before: each tab wrote what it held, the tab that saved last won, and what the other had changed
 * was gone without a word — also when the "save" was the journal of a closed tab being applied at
 * the next start.
 *
 * Now a write goes through only while the stored record is a state the writing tab's copy was made
 * from. Otherwise nothing is written, the change stays in its tab, the tab says so, and a person
 * chooses. Storage decides (inside the write transaction); notices between tabs only make a tab
 * find out sooner.
 *
 * How two tabs are stood up here: the store is loaded twice (`vi.resetModules()`), each copy with its
 * own save queue, its own knowledge of what is stored and its own database connection, over one
 * IndexedDB, one `localStorage` and one `BroadcastChannel` — which is what two tabs of one browser
 * profile share. Notices are delivered only when a test says so, so each test picks the order of
 * "the other tab's notice" and "this tab's edit". Browser-level checks are in `e2e/synthetic/two-tabs.e2e.ts`.
 */
import "fake-indexeddb/auto";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Analysis } from "@facelab/domain/analysis/types";
import type { SaveOptions, SaveOutcome } from "../src/lib/persistence";

// ------------------------------------------------------------------------------------ harness

interface WriteControl {
  /** Names of the states this tab handed to storage, in order. */
  issued: string[];
  /** Storage accepts the write and never answers: a page that is frozen or dies mid-write. */
  hang: boolean;
  /** Storage rejects the write. */
  fail: string | null;
  /** Runs after the tab has issued a write and before storage sees it: room for the other tab to act. */
  before: (() => Promise<void>) | null;
}

/**
 * Loads the store and the persistence layer afresh — a new page — with the tab's write control
 * between the two. `vi.doMock` after `vi.resetModules()` makes the factory run for this load, and
 * `importOriginal` then yields a persistence module of the tab's own: its own database connection.
 * (A hoisted `vi.mock` factory runs once per file; every "tab" would share one connection.)
 */
const loadPage = async (control: WriteControl) => {
  vi.resetModules();
  vi.doMock("../src/lib/persistence", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../src/lib/persistence")>();
    return {
      ...actual,
      saveAnalysis: async (record: Analysis, options?: SaveOptions): Promise<SaveOutcome> => {
        control.issued.push(record.name);
        if (control.hang) return new Promise<never>(() => undefined);
        if (control.fail) throw new Error(control.fail);
        const hook = control.before;
        if (hook) {
          control.before = null;
          await hook();
        }
        return actual.saveAnalysis(record, options);
      },
      // Storage that rejects writes rejects the write of a recovered change as well.
      recoverAnalysis: async (...args: Parameters<typeof actual.recoverAnalysis>) => {
        if (control.fail) throw new Error(control.fail);
        return actual.recoverAnalysis(...args);
      },
    };
  });
  const [store, persistence] = await Promise.all([import("../src/store/analysis"), import("../src/lib/persistence")]);
  return { ...store, persistence };
};

/** `BroadcastChannel` whose messages wait until the test delivers them. */
class TestChannel {
  static open = new Set<TestChannel>();
  static waiting: (() => void)[] = [];
  static posted: unknown[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  private closed = false;
  constructor(readonly name: string) {
    TestChannel.open.add(this);
  }
  postMessage(message: unknown) {
    if (this.closed) throw new DOMException("closed", "InvalidStateError");
    const copy = structuredClone(message);
    TestChannel.posted.push(copy);
    for (const other of TestChannel.open) {
      if (other === this || other.name !== this.name) continue; // a channel does not hear itself
      TestChannel.waiting.push(() => {
        if (!other.closed) other.onmessage?.({ data: structuredClone(copy) });
      });
    }
  }
  close() {
    this.closed = true;
    TestChannel.open.delete(this);
  }
  static reset() {
    TestChannel.open.clear();
    TestChannel.waiting.length = 0;
    TestChannel.posted.length = 0;
  }
}

/**
 * The browser's lock manager, as far as the store uses it: a lock is granted a turn after it was
 * asked for, held until its callback's promise settles, and gone when its page is (`drop`).
 * One instance for every "tab" of a test — locks are per origin.
 */
const fakeLocks = () => {
  const held = new Set<string>();
  const pending = new Set<string>();
  return {
    held,
    pending,
    request: (name: string, callback: (lock: unknown) => unknown) =>
      new Promise((resolve, reject) => {
        pending.add(name);
        queueMicrotask(() => {
          if (!pending.delete(name)) return; // the page went away before the lock was granted
          held.add(name);
          Promise.resolve(callback({ name })).then(
            (value) => {
              held.delete(name);
              resolve(value);
            },
            (error) => {
              held.delete(name);
              reject(error);
            },
          );
        });
      }),
    query: async () => ({ held: [...held].map((name) => ({ name })), pending: [...pending].map((name) => ({ name })) }),
    /** The page that held (or was asking for) this lock is gone: the browser lets it go. */
    drop: (name: string) => {
      held.delete(name);
      pending.delete(name);
    },
  };
};

const memoryStorage = () => {
  const data = new Map<string, string>();
  return {
    data,
    get length() {
      return data.size;
    },
    key: (index: number) => [...data.keys()][index] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
  };
};

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
/** Returns once the clock shows a later millisecond, so two edits cannot carry the same time. */
const nextMillisecond = () => {
  const start = Date.now();
  while (Date.now() <= start) {
    // spin: at most one millisecond
  }
};
/** Lets storage and everything waiting on it finish. Timers are faked, so nothing fires on its own. */
const settle = async () => {
  for (let turn = 0; turn < 30; turn += 1) await tick();
};

/** Hands the waiting notices to their tabs; returns before the tabs have reacted. */
const handOver = () => {
  const due = TestChannel.waiting.splice(0);
  for (const send of due) send();
  return due.length;
};
/** Delivers every notice and lets the tabs react — including to notices sent in reaction. */
const deliver = async () => {
  do {
    await settle();
  } while (handOver() > 0);
  await settle();
};

/** Slots of this build: one per analysis and page session. */
const JOURNAL = "facelab.unsaved.v2:";
/** The one slot per analysis that builds before 2026-11-22 wrote. */
const LEGACY_JOURNAL = "facelab.unsaved.v1:";

describe("two tabs on one analysis", () => {
  let storage: ReturnType<typeof memoryStorage>;

  /**
   * The journal entries of one analysis that are in storage, whichever tab wrote them. "No entry"
   * has to mean no entry under any key one can be under.
   */
  const journalSlots = (id: string) =>
    [...storage.data.entries()]
      .filter(([key]) => key === `${LEGACY_JOURNAL}${id}` || key.startsWith(`${JOURNAL}${id}~`))
      .map(([key, raw]) => ({
        key,
        raw,
        entry: JSON.parse(raw) as { updatedAt: number; session?: string; analysis: { name: string } },
      }));
  const journaledNames = (id: string) =>
    journalSlots(id)
      .map((slot) => slot.entry.analysis.name)
      .sort();
  const openTabs: { close: () => void }[] = [];
  /** Set by `withLocks()`: the tests before it run in a browser that has no Web Locks. */
  let locks: ReturnType<typeof fakeLocks> | null = null;
  const withLocks = () => {
    locks = fakeLocks();
    vi.stubGlobal("navigator", { locks });
    return locks;
  };

  /**
   * `fail` opens the tab while storage rejects writes — its start-up included. `during` runs once,
   * inside the first wait of the tab's start-up: room for another tab to act while this one is
   * finding out whose the journal entries are.
   */
  const openTab = async ({
    fail = null,
    during = null,
    later = 0,
  }: {
    fail?: string | null;
    during?: (() => Promise<void>) | null;
    /** The tab starts this many ms after "now". */ later?: number;
  } = {}) => {
    const control: WriteControl = { issued: [], hang: false, fail, before: null };
    const { useAnalysisStore, installAutosaveGuards, persistence, startupClock, pageSession } = await loadPage(control);
    // Start-up waits before it decides whose a journal entry is. Timers are faked and would never
    // end the wait, so time passes here exactly when the page asks for it.
    let waited = 0;
    let hook = during;
    startupClock.now = () => Date.now() + later + waited;
    startupClock.wait = async (ms: number) => {
      waited += ms;
      const run = hook;
      hook = null;
      if (run) await run();
    };
    const document = Object.assign(new EventTarget(), { visibilityState: "visible" });
    const window = new EventTarget();
    const uninstall = installAutosaveGuards({ document, window });
    const store = () => useAnalysisStore.getState();
    await store().hydrate();
    const lockName = persistence.sessionLockName(pageSession);
    const tab = {
      store,
      control,
      persistence,
      session: pageSession,
      /** How long this tab's start-up waited before it read the store. */
      startupWait: () => waited,
      /** Whether the browser shows this tab as alive: it holds, or is asking for, its session lock. */
      holdsLock: () => !!locks && (locks.held.has(lockName) || locks.pending.has(lockName)),
      stored: (id: string) => persistence.repositories.analyses.load(id),
      hide: () => {
        document.visibilityState = "hidden";
        document.dispatchEvent(new Event("visibilitychange"));
        window.dispatchEvent(new Event("pagehide"));
      },
      show: () => {
        document.visibilityState = "visible";
        document.dispatchEvent(new Event("visibilitychange"));
      },
      leave: () => window.dispatchEvent(new Event("beforeunload")),
      close: () => uninstall(),
      /**
       * The page is gone without having been told: no `visibilitychange`, no `pagehide`, no
       * `beforeunload` — a killed process, a crashed renderer, a discarded tab. Nothing it had
       * scheduled runs any more; a write it had issued but not completed never reaches storage.
       */
      die: () => {
        control.hang = true;
        uninstall();
        locks?.drop(lockName);
      },
      /** The conflict this tab reports for `id`, without the time it was noticed. */
      conflict: (id: string) => {
        const found = store().conflicts.find((conflict) => conflict.id === id);
        return found ? { name: found.name, stored: found.stored?.name ?? null, source: found.source } : undefined;
      },
    };
    openTabs.push(tab);
    return tab;
  };
  type TabUnderTest = Awaited<ReturnType<typeof openTab>>;

  /** Tab A creates an analysis and has it open; tab B opens the same one. Both hold the same stored state. */
  const bothOpen = async (name = "base") => {
    const a = await openTab();
    const id = await a.store().createAnalysis({ name });
    const b = await openTab();
    await b.store().openAnalysis(id);
    await deliver();
    expect(b.store().active?.name).toBe(name);
    a.control.issued.length = 0;
    return { a, b, id };
  };

  const edit = (tab: TabUnderTest, name: string) => tab.store().rename(name);
  const editAndSave = async (tab: TabUnderTest, name: string) => {
    edit(tab, name);
    await tab.store().save();
  };

  beforeEach(() => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    (globalThis as unknown as { IDBKeyRange: typeof IDBKeyRange }).IDBKeyRange = IDBKeyRange;
    storage = memoryStorage();
    // Automatic snapshots are a second write per save; these tests are about the first.
    storage.setItem("facelab.settings.v2", JSON.stringify({ analysis: { autoSnapshotOnSave: false } }));
    vi.stubGlobal("localStorage", storage);
    TestChannel.reset();
    vi.stubGlobal("BroadcastChannel", TestChannel);
    // The quiet-period timer never fires by itself: every write in these tests is asked for.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  afterEach(() => {
    for (const tab of openTabs.splice(0)) tab.close();
    locks = null;
    vi.doUnmock("../src/lib/persistence");
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  // ------------------------------------------------------------------------------- the defect

  describe("the tab that saves second", () => {
    it("is refused: the other tab's version stays stored, its own stays in the tab, and it says so", async () => {
      const { a, b, id } = await bothOpen();
      await editAndSave(a, "edited in tab A");
      await editAndSave(b, "edited in tab B"); // no notice has been delivered: storage alone decides

      expect((await b.stored(id))?.name).toBe("edited in tab A"); // last-save-wins stored "edited in tab B" here
      expect(b.store().active?.name).toBe("edited in tab B"); // and nothing was taken away from tab B either
      expect(b.conflict(id)).toEqual({ name: "edited in tab B", stored: "edited in tab A", source: "write" });
      expect(b.store().dirty).toBe(true);
      expect(b.store().saveError).toBeNull(); // not a failure of storage
      expect(a.store().conflicts).toEqual([]);
    });

    it("does not try again on its own, whatever happens next — until a person chooses", async () => {
      const { a, b, id } = await bothOpen();
      await editAndSave(a, "edited in tab A");
      await editAndSave(b, "edited in tab B");
      expect(b.control.issued).toEqual(["edited in tab B"]);

      await b.store().save();
      await deliver();
      await b.store().syncWithStorage();
      b.hide();
      await settle();
      b.show();
      await settle();
      await b.store().openAnalysis(id);
      edit(b, "edited in tab B, again");
      await b.store().save();
      vi.advanceTimersByTime(60_000);
      await settle();

      expect(b.control.issued).toEqual(["edited in tab B"]); // one refused write, and no other
      expect((await b.stored(id))?.name).toBe("edited in tab A");
      expect(b.store().active?.name).toBe("edited in tab B, again"); // editing went on, and is kept
      expect(b.conflict(id)).toEqual({ name: "edited in tab B, again", stored: "edited in tab A", source: "write" });
    });

    it("still shows its own version when the analysis is opened again", async () => {
      const { a, b, id } = await bothOpen();
      const other = await b.store().createAnalysis({ name: "something else" });
      await b.store().openAnalysis(id);
      await editAndSave(a, "edited in tab A");
      edit(b, "edited in tab B");
      await b.store().openAnalysis(other); // writes what is pending first — and is refused
      expect(b.store().active?.id).toBe(other);
      expect(b.conflict(id)).toEqual({ name: "edited in tab B", stored: "edited in tab A", source: "write" });

      await b.store().openAnalysis(id);
      expect(b.store().active?.name).toBe("edited in tab B"); // not the stored one: that would hide the unsaved change
      expect((await b.stored(id))?.name).toBe("edited in tab A");
    });

    it("refuses a backup import while the conflict is open, instead of dropping the change with it", async () => {
      const { a, b, id } = await bothOpen();
      await editAndSave(a, "edited in tab A");
      await editAndSave(b, "edited in tab B");
      await expect(b.store().beforeStorageChange()).rejects.toThrow(/edited in tab B.*conflicts with another tab/);
      expect(b.store().active?.name).toBe("edited in tab B");
      expect(b.conflict(id)?.stored).toBe("edited in tab A");
    });
  });

  // ------------------------------------------------------------------------------------ races

  describe("races", () => {
    it.each([
      ["tab A first", 0],
      ["tab B first", 1],
    ])(
      "1. both tabs save at the same moment: exactly one version is stored, the other is kept in its tab (%s)",
      async (_name, first) => {
        const { a, b, id } = await bothOpen();
        const tabs = first === 0 ? [a, b] : [b, a];
        edit(tabs[0], "won the race");
        edit(tabs[1], "lost the race");
        // Neither save is awaited before the other starts: both write transactions exist before either has run.
        await Promise.all([tabs[0].store().save(), tabs[1].store().save()]);

        const stored = (await a.stored(id))!;
        expect(stored.name).toBe("won the race");
        expect(stored.revision).toBe(2); // the base and one write — not two
        expect(tabs[0].store().conflicts).toEqual([]);
        expect(tabs[1].conflict(id)).toEqual({ name: "lost the race", stored: "won the race", source: "write" });
        expect(tabs[1].store().active?.name).toBe("lost the race");
      },
    );

    it("2a. an edit is waiting when the other tab's notice arrives: a conflict, and the edit is not even sent to storage", async () => {
      const { a, b, id } = await bothOpen();
      await editAndSave(a, "edited in tab A");
      edit(b, "edited in tab B"); // unsaved; tab A's notice is still on its way
      await deliver();

      expect(b.conflict(id)).toEqual({ name: "edited in tab B", stored: "edited in tab A", source: "storage" });
      await b.store().save();
      expect(b.control.issued).toEqual([]);
      expect(b.store().active?.name).toBe("edited in tab B");
      expect((await b.stored(id))?.name).toBe("edited in tab A");
    });

    it("2b. an edit is made while the tab is reading the other tab's version: the edit wins the screen, not storage", async () => {
      const { a, b, id } = await bothOpen();
      await editAndSave(a, "edited in tab A");
      await settle();
      expect(handOver()).toBeGreaterThan(0); // tab B starts reading the stored record…
      edit(b, "typed while tab B was reading"); // …and the user types before the read has answered
      await deliver();

      // Following the stored version now would silently drop what was just typed.
      expect(b.store().active?.name).toBe("typed while tab B was reading");
      expect(b.conflict(id)).toEqual({
        name: "typed while tab B was reading",
        stored: "edited in tab A",
        source: "storage",
      });
      await b.store().save();
      expect((await b.stored(id))?.name).toBe("edited in tab A");
    });

    it("2c. the notice arrives while this tab's own write is in flight: one conflict, raised once", async () => {
      const { a, b, id } = await bothOpen();
      await editAndSave(a, "edited in tab A");
      edit(b, "edited in tab B");
      const saving = b.store().save(); // issued, not answered
      handOver();
      await saving;
      await deliver();

      expect(b.store().conflicts).toHaveLength(1);
      expect(b.conflict(id)).toEqual({ name: "edited in tab B", stored: "edited in tab A", source: "write" });
      expect((await b.stored(id))?.name).toBe("edited in tab A");
    });

    it("2d. a notice about a write this tab has already built on changes nothing", async () => {
      const { a, b, id } = await bothOpen();
      await editAndSave(a, "edited in tab A");
      await b.store().openAnalysis(id); // tab B reads the new record itself, before the notice is delivered
      await editAndSave(b, "edited in tab B, on top of A");
      await deliver(); // now the old notice arrives, and tab A hears about tab B's write

      expect(b.store().conflicts).toEqual([]);
      expect(b.store().active?.name).toBe("edited in tab B, on top of A");
      expect(a.store().conflicts).toEqual([]);
      expect(a.store().active?.name).toBe("edited in tab B, on top of A"); // tab A had nothing unsaved and followed
      expect((await a.stored(id))?.name).toBe("edited in tab B, on top of A");
    });

    it("3. the page is hidden while the other tab's save has landed in between: refused, journaled, and offered at the next start", async () => {
      const { a, b, id } = await bothOpen();
      edit(b, "edited in tab B"); // waiting for the quiet period
      await editAndSave(a, "edited in tab A"); // lands first
      b.hide(); // journals the edit and issues its write in the same task
      await settle();

      expect((await b.stored(id))?.name).toBe("edited in tab A");
      expect(b.conflict(id)?.source).toBe("write");
      expect(journaledNames(id)).toEqual(["edited in tab B"]); // the copy that outlives the page; tab A's is gone with its save
      b.close();

      // Next start. Applying the journal by age — the edit is newer — is what overwrote tab A before.
      const next = await openTab();
      expect(next.store().recovered).toEqual([]);
      expect((await next.stored(id))?.name).toBe("edited in tab A");
      expect(next.conflict(id)).toEqual({ name: "edited in tab B", stored: "edited in tab A", source: "recovery" });
      expect(next.store().dirty).toBe(true);
      expect(journaledNames(id)).toEqual(["edited in tab B"]); // still the only copy of that edit

      // Opening the analysis shows the edit that is waiting for a decision, not the stored version.
      await next.store().openAnalysis(id);
      expect(next.store().active?.name).toBe("edited in tab B");
      expect(next.store().library.find((entry) => entry.id === id)?.name).toBe("edited in tab A");
    });

    it("3b. …and the offer survives being ignored: the entry is there again at the start after that", async () => {
      const { a, b, id } = await bothOpen();
      edit(b, "edited in tab B");
      await editAndSave(a, "edited in tab A");
      b.hide();
      await settle();
      b.close();

      const ignored = await openTab();
      expect(ignored.conflict(id)?.source).toBe("recovery");
      ignored.hide(); // closed without deciding
      await settle();
      ignored.close();

      const later = await openTab();
      expect(later.conflict(id)).toEqual({ name: "edited in tab B", stored: "edited in tab A", source: "recovery" });
      await later.store().resolveConflict(id, "keep-mine");
      expect((await later.stored(id))?.name).toBe("edited in tab B");
      expect(journalSlots(id)).toEqual([]);

      const afterwards = await openTab();
      expect(afterwards.store().conflicts).toEqual([]);
      expect(afterwards.store().recovered).toEqual([]);
      expect((await afterwards.stored(id))?.name).toBe("edited in tab B");
    });

    it("3c. …also when the hidden page died before its write was answered: the journal alone does not overwrite either", async () => {
      const { a, b, id } = await bothOpen();
      edit(b, "edited in tab B");
      b.control.hang = true; // the write is issued and never answered: the page is gone
      b.hide();
      await settle();
      await editAndSave(a, "edited in tab A"); // tab B's write never landed, so tab A's does
      b.close();

      const next = await openTab();
      expect((await next.stored(id))?.name).toBe("edited in tab A");
      expect(next.store().recovered).toEqual([]);
      expect(next.conflict(id)).toEqual({ name: "edited in tab B", stored: "edited in tab A", source: "recovery" });

      await next.store().resolveConflict(id, "take-theirs");
      expect(journalSlots(id)).toEqual([]);
      expect(next.store().dirty).toBe(false);
      expect((await next.stored(id))?.name).toBe("edited in tab A");
    });

    it("4. start-up recovery meets a tab that is still alive: its journaled edit is stored once, and its own retry is not a conflict", async () => {
      const a = await openTab();
      const id = await a.store().createAnalysis({ name: "base" });
      edit(a, "edited in tab A");
      a.control.fail = "storage is busy"; // the write fails while the tab goes to the background
      a.hide();
      await settle();
      expect(a.store().saveError).toBe("storage is busy");
      expect(journalSlots(id)).toHaveLength(1);

      // A second tab starts and finds the journal entry of a tab that is not dead.
      const b = await openTab();
      expect(b.store().recovered).toEqual([id]);
      const recovered = (await b.stored(id))!;
      expect(recovered.name).toBe("edited in tab A");
      expect(recovered.revision).toBe(2);

      // Tab A comes back and writes the same state again. The stored record is not the one it read —
      // but it is its own state, stored under the write id tab A gave it.
      a.control.fail = null;
      a.show();
      await a.store().save();
      await deliver();
      expect(a.store().conflicts).toEqual([]);
      expect(a.store().saveError).toBeNull();
      expect(a.store().dirty).toBe(false);
      expect(a.store().active?.name).toBe("edited in tab A");

      await editAndSave(a, "edited in tab A, later");
      await deliver();
      expect(a.store().conflicts).toEqual([]);
      expect(b.store().conflicts).toEqual([]);
      expect((await b.stored(id))?.name).toBe("edited in tab A, later");
      expect(b.store().library.find((entry) => entry.id === id)?.name).toBe("edited in tab A, later");
    });

    it("4a. …also when recovery reaches storage before the living tab's first write of that state does", async () => {
      const a = await openTab();
      const id = await a.store().createAnalysis({ name: "base" });
      edit(a, "edited in tab A");
      // Between tab A handing its write to storage and storage seeing it, a new tab starts and
      // applies the journal entry tab A wrote in the same task.
      const started = new Promise<TabUnderTest>((resolve) => {
        a.control.before = async () => resolve(await openTab());
      });
      a.hide();
      const b = await started; // loading a page takes real time; everything after it is storage only
      await settle();

      expect(b.store().recovered).toEqual([id]);
      const stored = (await a.stored(id))!;
      expect(stored.name).toBe("edited in tab A");
      expect(stored.revision).toBe(3); // stored by recovery, then once more — the same state — by tab A
      expect(a.store().conflicts).toEqual([]); // tab A met its own state, not somebody else's
      expect(a.store().dirty).toBe(false);
      expect(journalSlots(id)).toEqual([]);
      await deliver();
      expect(b.store().conflicts).toEqual([]);
    });

    it("4c. a third tab that holds the analysis follows the recovered change", async () => {
      const { a, b: idle, id } = await bothOpen();
      edit(a, "edited in tab A");
      a.control.hang = true; // tab A dies with its write unanswered
      a.hide();
      await settle();
      a.close();

      const next = await openTab();
      expect(next.store().recovered).toEqual([id]);
      await deliver();
      expect(idle.store().active?.name).toBe("edited in tab A");
      await editAndSave(idle, "edited in the idle tab, on top");
      expect(idle.store().conflicts).toEqual([]);
      expect((await idle.stored(id))?.revision).toBe(3);
    });

    it("4b. a journal entry whose write did land is not applied again", async () => {
      const a = await openTab();
      const id = await a.store().createAnalysis({ name: "base" });
      edit(a, "edited in tab A");
      a.hide(); // journal + write; the write lands…
      const [slot] = journalSlots(id);
      expect(slot.entry.analysis.name).toBe("edited in tab A");
      await settle();
      expect((await a.stored(id))?.revision).toBe(2);
      expect(journalSlots(id)).toEqual([]);
      storage.setItem(slot.key, slot.raw); // …but the page died before it could remove the entry

      const next = await openTab();
      expect(next.store().recovered).toEqual([]);
      expect(next.store().conflicts).toEqual([]);
      expect((await next.stored(id))?.revision).toBe(2);
      expect(journalSlots(id)).toEqual([]);
    });
  });

  // -------------------------------------------------------------- one tab, against real storage

  describe("one tab never conflicts with itself", () => {
    it("an edit made during a save is written afterwards, on top of the tab's own first write", async () => {
      const a = await openTab();
      const id = await a.store().createAnalysis({ name: "base" });
      edit(a, "first edit");
      const first = a.store().save(); // in flight
      edit(a, "second edit");
      await Promise.all([first, a.store().save()]);
      await settle();

      const stored = (await a.stored(id))!;
      expect([stored.name, stored.revision]).toEqual(["second edit", 3]);
      expect(a.store().conflicts).toEqual([]);
      expect(a.store().dirty).toBe(false);
    });

    it("hiding the page during a save issues a second, overlapping write that accepts the first", async () => {
      const a = await openTab();
      const id = await a.store().createAnalysis({ name: "base" });
      edit(a, "first edit");
      void a.store().save(); // in flight
      edit(a, "second edit");
      a.hide(); // does not wait for the first write
      expect(a.control.issued.slice(-2)).toEqual(["first edit", "second edit"]);
      await settle();

      const stored = (await a.stored(id))!;
      expect([stored.name, stored.revision]).toEqual(["second edit", 3]);
      expect(a.store().conflicts).toEqual([]);
      expect(journalSlots(id)).toEqual([]);
    });

    it("being asked to unload issues the write already, while something is unsaved", async () => {
      const a = await openTab();
      const id = await a.store().createAnalysis({ name: "base" });
      a.leave(); // nothing unsaved: no listener, nothing happens
      expect(a.control.issued).toEqual(["base"]);

      edit(a, "typed just before reloading");
      a.leave();
      expect(a.control.issued).toEqual(["base", "typed just before reloading"]); // in the same task
      expect(journalSlots(id)).toHaveLength(1);
      await settle();
      expect((await a.stored(id))?.name).toBe("typed just before reloading");
      expect(journalSlots(id)).toEqual([]);
    });

    it("a failed write is tried again and accepted", async () => {
      const a = await openTab();
      const id = await a.store().createAnalysis({ name: "base" });
      a.control.fail = "QuotaExceededError";
      await editAndSave(a, "first attempt");
      expect(a.store().saveError).toBe("QuotaExceededError");
      a.control.fail = null;
      await a.store().save();
      expect(a.store().saveError).toBeNull();
      expect(a.store().conflicts).toEqual([]);
      expect((await a.stored(id))?.name).toBe("first attempt");
    });

    it("a change whose write failed is not dropped by a backup import either: the import is refused", async () => {
      const a = await openTab();
      const id = await a.store().createAnalysis({ name: "base" });
      a.control.fail = "QuotaExceededError";
      edit(a, "could not be stored");
      await expect(a.store().beforeStorageChange()).rejects.toThrow(/could not be saved \(QuotaExceededError\)/);
      expect(a.store().active?.name).toBe("could not be stored");
      expect(a.store().dirty).toBe(true);
      expect(a.store().conflicts).toEqual([]); // a failure of storage, not another tab

      a.control.fail = null;
      await a.store().beforeStorageChange(); // saving works again: the change is stored, the import may go on
      expect((await a.stored(id))?.name).toBe("could not be stored");
    });

    it("many saves in a row, a reopen and a snapshot in between: never a conflict, and the revision counts every write", async () => {
      const a = await openTab();
      const id = await a.store().createAnalysis({ name: "base" });
      for (let round = 1; round <= 12; round += 1) await editAndSave(a, `edit ${round}`);
      await a.store().openAnalysis(id);
      await editAndSave(a, "after reopening");
      a.store().fetchSnapshot();
      await a.store().save();
      await settle();

      const stored = (await a.stored(id))!;
      expect(a.store().conflicts).toEqual([]);
      expect(stored.name).toBe("after reopening");
      expect(stored.snapshots).toHaveLength(1);
      expect(stored.revision).toBe(15); // created, 12 edits, 1 edit, 1 snapshot
    });
  });

  // ---------------------------------------------------------------------------------- choices

  describe("the choice", () => {
    const inConflict = async () => {
      const tabs = await bothOpen();
      await editAndSave(tabs.a, "edited in tab A");
      await editAndSave(tabs.b, "edited in tab B");
      expect(tabs.b.conflict(tabs.id)).toBeDefined();
      return tabs;
    };

    it("keep mine: this tab's version replaces the stored one, and the other tab follows", async () => {
      const { a, b, id } = await inConflict();
      edit(b, "edited in tab B, twice"); // editing went on while the notice was open
      await b.store().resolveConflict(id, "keep-mine");

      const stored = (await b.stored(id))!;
      expect([stored.name, stored.revision]).toEqual(["edited in tab B, twice", 3]);
      expect(b.store().conflicts).toEqual([]);
      expect(b.store().dirty).toBe(false);
      expect(b.store().library.find((entry) => entry.id === id)?.name).toBe("edited in tab B, twice");

      await deliver();
      expect(a.store().active?.name).toBe("edited in tab B, twice"); // tab A had nothing unsaved
      expect(a.store().conflicts).toEqual([]);
      await editAndSave(b, "and tab B goes on");
      expect(b.store().conflicts).toEqual([]);
    });

    it("keep mine, but the other tab stores once more before the write lands: refused again, the question comes back", async () => {
      const { a, b, id } = await inConflict();
      b.control.before = () => editAndSave(a, "tab A, once more");
      await b.store().resolveConflict(id, "keep-mine");

      expect((await b.stored(id))?.name).toBe("tab A, once more"); // the choice was made about another version
      expect(b.conflict(id)).toEqual({ name: "edited in tab B", stored: "tab A, once more", source: "write" });
      expect(b.store().active?.name).toBe("edited in tab B");

      await b.store().resolveConflict(id, "keep-mine"); // asked again, answered again
      expect((await b.stored(id))?.name).toBe("edited in tab B");
      expect(b.store().conflicts).toEqual([]);
    });

    it("use the other version: this tab's change is dropped, nothing is written, and the tab goes on from what is stored", async () => {
      const { b, id } = await inConflict();
      b.hide(); // so there is a journal entry to forget as well
      await settle();
      expect(journalSlots(id)).toHaveLength(1);
      const issuedBefore = [...b.control.issued];

      await b.store().resolveConflict(id, "take-theirs");
      expect(b.control.issued).toEqual(issuedBefore);
      expect(b.store().active?.name).toBe("edited in tab A");
      expect(b.store().library.find((entry) => entry.id === id)?.name).toBe("edited in tab A");
      expect(b.store().conflicts).toEqual([]);
      expect(b.store().dirty).toBe(false);
      expect(journalSlots(id)).toEqual([]);

      await editAndSave(b, "tab B, from the stored version");
      expect(b.store().conflicts).toEqual([]);
      expect((await b.stored(id))?.name).toBe("tab B, from the stored version");
      expect((await openTab()).store().conflicts).toEqual([]); // and nothing comes back at the next start
    });

    it("keep both: this tab's version becomes a new analysis with its own photographs; the original shows the other version", async () => {
      const { a, b, id } = await bothOpen();
      const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/png" });
      await a.persistence.putImage({
        id: "blob-original",
        blob,
        mimeType: "image/png",
        width: 2,
        height: 2,
        createdAt: 1,
      });
      a.store().patch((draft) => {
        draft.images.push({
          id: "image-1",
          blobId: "blob-original",
          role: "front",
          width: 2,
          height: 2,
          mimeType: "image/png",
          sizeBytes: 4,
          addedAt: 1,
          transform: { rotation: 0 },
        } as Analysis["images"][number]);
      });
      await a.store().save();
      await deliver(); // tab B follows: both hold the analysis with its photograph
      await editAndSave(a, "edited in tab A");
      await editAndSave(b, "edited in tab B");

      await b.store().resolveConflict(id, "keep-both");
      expect(b.store().conflicts).toEqual([]);
      expect(b.store().active?.id).toBe(id);
      expect(b.store().active?.name).toBe("edited in tab A");
      expect((await b.stored(id))?.name).toBe("edited in tab A");

      const copy = b.store().library.find((entry) => entry.name === "edited in tab B (my version)")!;
      expect(copy.id).not.toBe(id);
      const storedCopy = (await b.stored(copy.id))!;
      expect(storedCopy.name).toBe("edited in tab B (my version)");
      expect(storedCopy.revision).toBe(1);
      // Its own blob: deleting either analysis must not take the other's photograph with it.
      expect(storedCopy.images[0].blobId).not.toBe("blob-original");
      expect(await b.persistence.getImage(storedCopy.images[0].blobId)).toBeDefined();
      expect(await b.persistence.getImage("blob-original")).toBeDefined();

      await deliver();
      expect(
        a
          .store()
          .library.map((entry) => entry.name)
          .sort(),
      ).toEqual(["edited in tab A", "edited in tab B (my version)"]);
      expect(a.store().conflicts).toEqual([]);
    });

    it("settles a conflict about an analysis that is not the open one, and leaves the open one alone", async () => {
      const { a, b, id } = await bothOpen();
      const other = await b.store().createAnalysis({ name: "something else" });
      await b.store().openAnalysis(id);
      await editAndSave(a, "edited in tab A");
      edit(b, "edited in tab B");
      await b.store().openAnalysis(other);
      expect(b.conflict(id)).toBeDefined();

      await b.store().resolveConflict(id, "take-theirs");
      expect(b.store().active?.id).toBe(other);
      expect(b.store().conflicts).toEqual([]);
      expect(b.store().library.find((entry) => entry.id === id)?.name).toBe("edited in tab A");
      await b.store().openAnalysis(id);
      expect(b.store().active?.name).toBe("edited in tab A");
    });

    it("does nothing for an analysis that is not in conflict", async () => {
      const { b, id } = await bothOpen();
      await editAndSave(b, "edited in tab B");
      await b.store().resolveConflict(id, "take-theirs");
      await b.store().resolveConflict("no-such-analysis", "keep-mine");
      expect(b.store().active?.name).toBe("edited in tab B");
      expect((await b.stored(id))?.name).toBe("edited in tab B");
    });
  });

  // --------------------------------------------------------------------------------- deletion

  describe("deleted in the other tab", () => {
    it("is not written back by an unsaved change; the tab says what happened", async () => {
      const { a, b, id } = await bothOpen();
      await a.store().removeAnalysis(id);
      await editAndSave(b, "edited after the delete"); // no notice yet

      expect(await b.stored(id)).toBeUndefined(); // the pending save used to bring it back, without photographs
      expect(b.conflict(id)).toEqual({ name: "edited after the delete", stored: null, source: "write" });
      expect(b.store().active?.name).toBe("edited after the delete");
    });

    it("discard: stays deleted, and the tab lets go of it", async () => {
      const { a, b, id } = await bothOpen();
      await a.store().removeAnalysis(id);
      edit(b, "edited after the delete");
      await deliver(); // found through the notice this time
      expect(b.conflict(id)).toEqual({ name: "edited after the delete", stored: null, source: "storage" });

      await b.store().resolveConflict(id, "take-theirs");
      expect(await b.stored(id)).toBeUndefined();
      expect(b.store().active).toBeNull();
      expect(b.store().error).toBe("This analysis was deleted in another tab.");
      expect(b.store().library).toEqual([]);
      expect(b.store().conflicts).toEqual([]);
      expect(b.store().dirty).toBe(false);
    });

    it("restore: stored again as this tab has it — because a person asked", async () => {
      const { a, b, id } = await bothOpen();
      await a.store().removeAnalysis(id);
      await editAndSave(b, "edited after the delete");

      await b.store().resolveConflict(id, "keep-mine");
      const stored = (await b.stored(id))!;
      expect(stored.name).toBe("edited after the delete");
      expect(b.store().conflicts).toEqual([]);
      expect(b.store().dirty).toBe(false);
      await editAndSave(b, "and edited again");
      expect(b.store().conflicts).toEqual([]);
      expect((await b.stored(id))?.name).toBe("and edited again");

      await deliver();
      expect(a.store().library.map((entry) => entry.name)).toEqual(["and edited again"]); // tab A sees it return
    });

    it("with nothing unsaved, the tab drops the analysis and says why", async () => {
      const { a, b, id } = await bothOpen();
      await a.store().removeAnalysis(id);
      await deliver();
      expect(b.store().active).toBeNull();
      expect(b.store().error).toBe("This analysis was deleted in another tab.");
      expect(b.store().library).toEqual([]);
      expect(b.store().conflicts).toEqual([]);

      await b.store().openAnalysis(id); // what the route guard does next
      expect(b.store().active).toBeNull();
      expect(b.store().error).toBe("This analysis was deleted in another tab.");
    });

    it("everything deleted in the other tab: nothing is written back either", async () => {
      const { a, b, id } = await bothOpen();
      edit(b, "edited in tab B");
      await a.store().wipeLocalData();
      await deliver();
      expect(b.conflict(id)).toEqual({ name: "edited in tab B", stored: null, source: "storage" });
      await b.store().save();
      expect(await b.stored(id)).toBeUndefined();
      expect(await b.persistence.listAnalyses()).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------------- following

  describe("a tab with nothing unsaved", () => {
    it("follows what the other tab stored, and edits on from there without a conflict", async () => {
      const { a, b, id } = await bothOpen();
      await editAndSave(a, "edited in tab A");
      await deliver();
      expect(b.store().active?.name).toBe("edited in tab A");
      expect(b.store().library.find((entry) => entry.id === id)?.name).toBe("edited in tab A");
      expect(b.store().dirty).toBe(false);

      await editAndSave(b, "edited in tab B, on top");
      await deliver();
      expect(b.store().conflicts).toEqual([]);
      expect(a.store().active?.name).toBe("edited in tab B, on top");
      expect((await a.stored(id))?.revision).toBe(3);
    });

    it("says when the open analysis was replaced, so that undo steps of the earlier version are not applied to it", async () => {
      const { a, b, id } = await bothOpen();
      const replaced = (tab: TabUnderTest) => tab.store().replacedFromStorage;
      expect([replaced(a), replaced(b)]).toEqual([0, 0]);

      // Own edits and saves: the version on screen is this tab's own line.
      await editAndSave(b, "edited in tab B");
      await editAndSave(b, "edited in tab B, again");
      expect(replaced(b)).toBe(0);
      await deliver(); // tab A had nothing unsaved and follows
      expect(replaced(a)).toBe(1);
      expect(replaced(b)).toBe(0); // tab A's notices? none — it wrote nothing

      // Another analysis changing in the other tab is not the open one being replaced.
      const other = await a.store().createAnalysis({ name: "something else" });
      await editAndSave(a, "something else, edited");
      await deliver();
      expect(b.store().active?.id).toBe(id);
      expect(replaced(b)).toBe(0);
      await a.store().openAnalysis(id);
      expect(other).not.toBe(id);

      // A conflict settled for this tab's version keeps it on screen; settled for the stored one replaces it.
      await editAndSave(a, "edited in tab A");
      await editAndSave(b, "edited in tab B, in conflict");
      await b.store().resolveConflict(id, "keep-mine");
      expect(replaced(b)).toBe(0);
      await deliver();
      expect(replaced(a)).toBe(2);

      await editAndSave(a, "edited in tab A, once more");
      await editAndSave(b, "edited in tab B, in conflict again");
      await b.store().resolveConflict(id, "take-theirs");
      expect(replaced(b)).toBe(1);

      await editAndSave(a, "edited in tab A, a third time");
      await editAndSave(b, "edited in tab B, in conflict a third time");
      await b.store().resolveConflict(id, "keep-both");
      expect(replaced(b)).toBe(2);
      expect(b.store().active?.name).toBe("edited in tab A, a third time");
    });

    it("learns of analyses the other tab creates, copies and deletes", async () => {
      const { a, b, id } = await bothOpen();
      const created = await a.store().createAnalysis({ name: "created in tab A" });
      const copied = (await a.store().duplicateAnalysis(id))!;
      await deliver();
      expect(
        b
          .store()
          .library.map((entry) => entry.name)
          .sort(),
      ).toEqual(["base", "base (copy)", "created in tab A"]);
      expect(b.store().active?.id).toBe(id); // what is open stays open

      await a.store().removeAnalysis(created);
      await a.store().removeAnalysis(copied);
      await deliver();
      expect(b.store().library.map((entry) => entry.name)).toEqual(["base"]);
      expect(b.store().error).toBeNull();
    });

    it("catches up when it comes back into view, also without any notice", async () => {
      vi.stubGlobal("BroadcastChannel", undefined); // an engine without the channel
      const { a, b, id } = await bothOpen();
      await editAndSave(a, "edited in tab A");
      await settle();
      expect(b.store().active?.name).toBe("base"); // nobody told it

      b.hide();
      b.show();
      await settle();
      expect(b.store().active?.name).toBe("edited in tab A");
      await editAndSave(b, "edited in tab B, on top");
      expect(b.store().conflicts).toEqual([]);
      expect((await b.stored(id))?.name).toBe("edited in tab B, on top");
    });

    it("follows a backup import in the other tab; with an unsaved change it is a conflict instead", async () => {
      const { a, b, id } = await bothOpen("in the backup");
      const backup = await a.persistence.exportAllData();
      await editAndSave(a, "edited after the backup");
      await deliver();
      expect(b.store().active?.name).toBe("edited after the backup");

      const restore = async () => {
        await a.store().beforeStorageChange();
        await a.persistence.importAllData(backup, { includeImages: true, onConflict: "replace" });
        await a.store().afterStorageChange();
      };
      await restore();
      await deliver();
      expect(b.store().active?.name).toBe("in the backup");
      expect(b.store().conflicts).toEqual([]);

      edit(b, "edited in tab B");
      await restore();
      await deliver();
      expect(b.conflict(id)).toEqual({ name: "edited in tab B", stored: "in the backup", source: "storage" });
      await b.store().save();
      expect((await b.stored(id))?.name).toBe("in the backup");
    });
  });

  // --------------------------------------------------------------- a page that dies without warning

  describe("a page that dies without warning", () => {
    // Every test here ends a page with `die()`: none of the events a page gets when it is closed
    // properly. Before 2026-11-22 the journal was written when the page was hidden, so each of these
    // lost the change; the comments say what was lost.

    it("inside the quiet period, before any write was issued: the change is restored at the next start", async () => {
      const a = await openTab();
      const id = await a.store().createAnalysis({ name: "base" });
      a.control.issued.length = 0;
      edit(a, "typed, and then the page was killed");

      // The state of the world one line after the edit — nothing was awaited, no timer has run.
      expect(a.control.issued).toEqual([]); // the store has not even been asked
      expect(journaledNames(id)).toEqual(["typed, and then the page was killed"]);
      a.die();
      await settle();
      expect((await a.stored(id))?.name).toBe("base");

      const next = await openTab();
      expect(next.store().recovered).toEqual([id]);
      expect(next.store().conflicts).toEqual([]);
      const stored = (await next.stored(id))!;
      expect([stored.name, stored.revision]).toEqual(["typed, and then the page was killed", 2]);
      expect(next.store().library.find((entry) => entry.id === id)?.name).toBe("typed, and then the page was killed");
      expect(journalSlots(id)).toEqual([]);

      // The restored change is an ordinary stored state: it can be edited on top of, and it is not restored twice.
      await next.store().openAnalysis(id);
      await editAndSave(next, "edited after the restore");
      expect(next.store().conflicts).toEqual([]);
      const later = await openTab();
      expect(later.store().recovered).toEqual([]);
      expect((await later.stored(id))?.name).toBe("edited after the restore");
    });

    it("today: a tab that stays open does not store what a dead tab left — the next page that starts does", async () => {
      // docs/saving-limits.md, L16. Recovery belongs to start-up (`hydrate`); nothing an open tab
      // does later reads another session's journal entry.
      withLocks();
      const { a, b, id } = await bothOpen();
      edit(a, "typed in tab A, which then died");
      a.die();
      await deliver();

      // Tab B is open the whole time. Coming back into view makes it compare itself with the store —
      // and the store has not got the change.
      b.hide();
      b.show();
      await deliver();
      expect((await b.stored(id))?.name).toBe("base");
      expect(b.store().active?.name).toBe("base");
      expect(b.store().recovered).toEqual([]);
      expect(journaledNames(id)).toEqual(["typed in tab A, which then died"]); // the only copy

      // A page that starts finds the entry, sees that its tab is gone, and stores it; tab B follows.
      const next = await openTab();
      expect(next.store().recovered).toEqual([id]);
      await deliver();
      expect((await b.stored(id))?.name).toBe("typed in tab A, which then died");
      expect(b.store().active?.name).toBe("typed in tab A, which then died");
      expect(b.store().conflicts).toEqual([]);
      expect(journalSlots(id)).toEqual([]);
    });

    it("after a burst of edits: what is restored is the last one, not the first", async () => {
      const a = await openTab();
      const id = await a.store().createAnalysis({ name: "base" });
      for (let step = 1; step <= 25; step += 1) edit(a, `state ${step}`);
      expect(journalSlots(id)).toHaveLength(1); // one slot, replaced 25 times
      a.die();

      const next = await openTab();
      expect(next.store().recovered).toEqual([id]);
      expect((await next.stored(id))?.name).toBe("state 25");
    });

    it("while its write is on the way and never completes: restored from the journal, written once", async () => {
      const a = await openTab();
      const id = await a.store().createAnalysis({ name: "base" });
      edit(a, "edited");
      a.control.hang = true;
      vi.advanceTimersByTime(450); // the quiet period ends and the write is issued …
      await settle();
      expect(a.control.issued).toContain("edited");
      expect(a.store().dirty).toBe(true); // … and is not confirmed
      a.die();

      const next = await openTab();
      expect(next.store().recovered).toEqual([id]);
      expect([(await next.stored(id))?.name, (await next.stored(id))?.revision]).toEqual(["edited", 2]);
      expect(journalSlots(id)).toEqual([]);
    });

    it("between its first write landing and the next one being issued: the second edit is restored, not reported as a conflict", async () => {
      const a = await openTab();
      const id = await a.store().createAnalysis({ name: "base" });
      edit(a, "first edit");
      a.control.before = async () => {
        // The first write has been issued and storage has not seen it yet. The edit made now is
        // journaled as "made from the base or from the first edit" — it has to say both, because
        // the page cannot know whether the write on its way will land.
        edit(a, "second edit");
        // From here on the page is as good as dead: the write on its way lands, nothing after it does.
        a.control.hang = true;
      };
      void a.store().save();
      await settle();
      a.die();
      expect([(await a.stored(id))?.name, (await a.stored(id))?.revision]).toEqual(["first edit", 2]);
      expect(journaledNames(id)).toEqual(["second edit"]);

      const next = await openTab();
      expect(next.store().conflicts).toEqual([]);
      expect(next.store().recovered).toEqual([id]);
      expect([(await next.stored(id))?.name, (await next.stored(id))?.revision]).toEqual(["second edit", 3]);
      expect(journalSlots(id)).toEqual([]);
    });

    it("…whereas a page that lived through the same edits leaves nothing behind to restore", async () => {
      const a = await openTab();
      const id = await a.store().createAnalysis({ name: "base" });
      edit(a, "first edit");
      a.control.before = async () => {
        edit(a, "second edit, made while the first was being written");
      };
      await a.store().save(); // resolves when the newest state is stored
      expect((await a.stored(id))?.name).toBe("second edit, made while the first was being written");
      expect(journalSlots(id)).toEqual([]);
      a.close();

      const next = await openTab();
      expect(next.store().recovered).toEqual([]);
      expect(next.store().conflicts).toEqual([]);
    });

    it("after switching quickly between two analyses while storage rejects writes: both changes are restored", async () => {
      const a = await openTab();
      const first = await a.store().createAnalysis({ name: "first" });
      const second = await a.store().createAnalysis({ name: "second" });
      a.control.fail = "storage is busy";
      await a.store().openAnalysis(first);
      edit(a, "first, edited");
      await a.store().openAnalysis(second); // tries to write what is pending, fails, keeps it
      edit(a, "second, edited");
      await a.store().openAnalysis(first);
      expect(a.store().active?.name).toBe("first, edited"); // the unsaved state, not the stored one
      edit(a, "first, edited twice");
      expect(a.store().saveError).toBe("storage is busy");
      expect(journaledNames(first)).toEqual(["first, edited twice"]);
      expect(journaledNames(second)).toEqual(["second, edited"]);
      a.die();
      expect([(await a.stored(first))?.name, (await a.stored(second))?.name]).toEqual(["first", "second"]);

      const next = await openTab();
      expect([...next.store().recovered].sort()).toEqual([first, second].sort());
      expect((await next.stored(first))?.name).toBe("first, edited twice");
      expect((await next.stored(second))?.name).toBe("second, edited");
      expect([...journalSlots(first), ...journalSlots(second)]).toEqual([]);
    });

    it("while storage is still down at the next start: the journal keeps the change until a start that can store it", async () => {
      const a = await openTab();
      const id = await a.store().createAnalysis({ name: "base" });
      a.control.fail = "database unavailable";
      edit(a, "edited while storage was down");
      await a.store().save();
      expect(a.store().saveError).toBe("database unavailable");
      a.die();

      const stillDown = await openTab({ fail: "database unavailable" });
      expect(stillDown.store().recovered).toEqual([]);
      expect(stillDown.store().hydrated).toBe(true); // start-up went on; the app is usable
      expect((await stillDown.stored(id))?.name).toBe("base");
      expect(journaledNames(id)).toEqual(["edited while storage was down"]); // kept, not dropped as unusable
      stillDown.die();

      const working = await openTab();
      expect(working.store().recovered).toEqual([id]);
      expect((await working.stored(id))?.name).toBe("edited while storage was down");
      expect(journalSlots(id)).toEqual([]);
    });

    it("right after deleting the analysis it had just edited: nothing comes back", async () => {
      const a = await openTab();
      const id = await a.store().createAnalysis({ name: "base" });
      edit(a, "edited, then deleted");
      expect(journalSlots(id)).toHaveLength(1);
      await a.store().removeAnalysis(id);
      expect(journalSlots(id)).toEqual([]);
      a.die();

      const next = await openTab();
      expect(next.store().recovered).toEqual([]);
      expect(await next.stored(id)).toBeUndefined();
      expect(next.store().library).toEqual([]);
    });

    it("with a change of an analysis that another tab deletes meanwhile: the journal does not bring it back", async () => {
      const { a, b, id } = await bothOpen();
      edit(b, "edited in tab B");
      b.die();
      await a.store().removeAnalysis(id);
      expect(journaledNames(id)).toEqual(["edited in tab B"]); // tab A removes its own slot, not another tab's

      const next = await openTab();
      expect(next.store().recovered).toEqual([]);
      expect(next.store().conflicts).toEqual([]);
      expect(await next.stored(id)).toBeUndefined();
      expect(journalSlots(id)).toEqual([]); // applied to nothing, and dropped
    });

    it("with a change, before another tab deletes all local data: nothing is restored into the emptied store", async () => {
      const { a, b, id } = await bothOpen();
      edit(b, "edited in tab B");
      b.die();
      await a.store().wipeLocalData();
      expect(journalSlots(id)).toEqual([]); // every tab's slot: "all local data" means all of it

      const next = await openTab();
      expect(next.store().recovered).toEqual([]);
      expect(next.store().library).toEqual([]);
      expect(await next.stored(id)).toBeUndefined();
    });

    it("with a change of an analysis that a backup import replaces meanwhile: the import stays stored, and the change is offered instead of applied", async () => {
      const { a, b, id } = await bothOpen();
      // The file is JSON: what a person would have saved earlier and now restores.
      const backup = JSON.parse(JSON.stringify(await a.persistence.repositories.data.exportAll())) as unknown;
      edit(b, "edited in tab B");
      b.die();

      // Tab A restores the backup over what is stored, the way Settings does it.
      await a.store().beforeStorageChange();
      const summary = await a.persistence.repositories.data.importAll(backup, { onConflict: "replace" });
      expect(summary.analyses).toBe(1);
      await a.store().afterStorageChange();
      // The import knows nothing of the other tab's unsaved change, and does not throw it away either.
      expect(journaledNames(id)).toEqual(["edited in tab B"]);

      const next = await openTab();
      expect(next.store().recovered).toEqual([]);
      expect((await next.stored(id))?.name).toBe("base"); // the imported record, not overwritten by the journal
      expect(next.conflict(id)).toEqual({ name: "edited in tab B", stored: "base", source: "recovery" });
      expect(journaledNames(id)).toEqual(["edited in tab B"]);
    });

    it("both tabs, each with a change of the same analysis: the newer is restored and the older is offered — one slot per analysis lost one of them", async () => {
      const { a, b, id } = await bothOpen();
      edit(a, "edited in tab A");
      nextMillisecond(); // edit times are what "newer" means here, and the clock is real in these tests
      edit(b, "edited in tab B, a moment later");
      expect(journaledNames(id)).toEqual(["edited in tab A", "edited in tab B, a moment later"]);
      a.die();
      b.die();

      const next = await openTab();
      expect(next.store().recovered).toEqual([id]);
      expect((await next.stored(id))?.name).toBe("edited in tab B, a moment later");
      expect(next.conflict(id)).toEqual({
        name: "edited in tab A",
        stored: "edited in tab B, a moment later",
        source: "recovery",
      });
      expect(journaledNames(id)).toEqual(["edited in tab A"]); // the only copy of that change, kept until somebody decides

      await next.store().resolveConflict(id, "keep-both");
      expect(next.store().conflicts).toEqual([]);
      expect(
        next
          .store()
          .library.map((entry) => entry.name)
          .sort(),
      ).toEqual(["edited in tab A (my version)", "edited in tab B, a moment later"]);
      expect(journalSlots(id)).toEqual([]);

      const later = await openTab();
      expect(later.store().recovered).toEqual([]);
      expect(later.store().conflicts).toEqual([]);
    });

    it("leaving a conflict that the next start takes over and edits further: one copy at a time, and the newest is what is offered after that", async () => {
      const { a, b, id } = await bothOpen();
      edit(b, "edited in tab B");
      await editAndSave(a, "edited in tab A");
      b.die(); // its change can no longer be applied: tab A stored another state

      const next = await openTab();
      expect(next.conflict(id)).toEqual({ name: "edited in tab B", stored: "edited in tab A", source: "recovery" });
      const [takenOver] = journalSlots(id);
      await next.store().openAnalysis(id);
      edit(next, "edited in tab B, and further in the next tab");
      // The change now lives in this tab's own slot; the slot it was read from is not kept beside it.
      const slots = journalSlots(id);
      expect(slots.map((slot) => slot.entry.analysis.name)).toEqual(["edited in tab B, and further in the next tab"]);
      expect(slots[0].key).not.toBe(takenOver.key);
      expect((await next.stored(id))?.name).toBe("edited in tab A"); // still nothing written
      next.die();

      const later = await openTab();
      expect(later.store().recovered).toEqual([]);
      expect(later.conflict(id)).toEqual({
        name: "edited in tab B, and further in the next tab",
        stored: "edited in tab A",
        source: "recovery",
      });
      await later.store().resolveConflict(id, "keep-mine");
      expect((await later.stored(id))?.name).toBe("edited in tab B, and further in the next tab");
      expect(journalSlots(id)).toEqual([]);
    });
  });

  // --------------------------------------------------- the journal is shared: tabs that are alive

  describe("a tab that starts while another has a change on its way to storage", () => {
    it("stores that change itself, and the other tab's own write is not a conflict — nor is its next edit", async () => {
      const a = await openTab();
      const id = await a.store().createAnalysis({ name: "base" });
      edit(a, "edited in tab A"); // journaled; the quiet period has not ended

      const b = await openTab(); // finds the slot of a tab that is very much alive
      expect(b.store().recovered).toEqual([id]);
      expect([(await b.stored(id))?.name, (await b.stored(id))?.revision]).toEqual(["edited in tab A", 2]);
      await deliver();
      expect(a.store().conflicts).toEqual([]);
      expect(a.store().active?.name).toBe("edited in tab A");

      vi.advanceTimersByTime(450); // tab A's own write of the same state
      await deliver();
      expect(a.store().conflicts).toEqual([]);
      expect(a.store().dirty).toBe(false);
      expect((await a.stored(id))?.name).toBe("edited in tab A");

      await editAndSave(a, "edited in tab A, again");
      await deliver();
      expect(a.store().conflicts).toEqual([]);
      expect(b.store().conflicts).toEqual([]);
      expect((await b.stored(id))?.name).toBe("edited in tab A, again");
      expect(journalSlots(id)).toEqual([]);
    });

    it("and that tab then edits and dies: its later change is restored on top of what the other tab stored for it", async () => {
      const a = await openTab();
      const id = await a.store().createAnalysis({ name: "base" });
      edit(a, "first edit");
      const b = await openTab(); // stores "first edit" under tab A's write id and removes tab A's slot
      expect((await b.stored(id))?.name).toBe("first edit");
      expect(journalSlots(id)).toEqual([]);

      edit(a, "second edit"); // made from "first edit", which tab A never wrote itself
      expect(journaledNames(id)).toEqual(["second edit"]);
      a.die();

      const next = await openTab();
      expect(next.store().conflicts).toEqual([]);
      expect(next.store().recovered).toEqual([id]);
      expect((await next.stored(id))?.name).toBe("second edit");
    });

    it("does not take a newer state the other tab journals meanwhile for the one it read", async () => {
      const a = await openTab();
      const id = await a.store().createAnalysis({ name: "base" });
      edit(a, "first edit");
      // Tab B's start-up has read the journal; before its write reaches storage, tab A edits again.
      const b = await openTab();
      edit(a, "second edit");
      await deliver();
      expect((await b.stored(id))?.name).toBe("first edit");
      expect(journaledNames(id)).toEqual(["second edit"]); // tab A's newer copy was not removed with the older one
      vi.advanceTimersByTime(2000);
      await deliver();
      expect(a.store().conflicts).toEqual([]);
      expect((await a.stored(id))?.name).toBe("second edit");
      expect(journalSlots(id)).toEqual([]);
    });

    it("keeps recognising its own states after far more unconfirmed edits than it remembers", async () => {
      const a = await openTab();
      const id = await a.store().createAnalysis({ name: "base" });
      a.control.fail = "storage is busy";
      for (let step = 1; step <= 700; step += 1) edit(a, `state ${step}`);
      await a.store().save();
      expect(a.store().saveError).toBe("storage is busy");

      // Another tab starts and stores state 700 from the journal …
      const b = await openTab();
      expect(b.store().recovered).toEqual([id]);
      expect((await b.stored(id))?.name).toBe("state 700");
      // … and tab A, when storage works again, finds a record it knows.
      a.control.fail = null;
      await editAndSave(a, "state 701");
      await deliver();
      expect(a.store().conflicts).toEqual([]);
      expect((await a.stored(id))?.name).toBe("state 701");
    });
  });

  // ------------------------------------------------------------------- records and tabs of before

  describe("records and builds from before write ids", () => {
    it("protects a record that was stored without stamps", async () => {
      const seed = await openTab();
      const id = await seed.store().createAnalysis({ name: "base" });
      const db = await seed.persistence.getDatabase();
      const { revision: _revision, writeId: _writeId, ...legacy } = (await db.get("analyses", id))!;
      await db.put("analyses", legacy as Analysis);
      seed.close();

      const a = await openTab();
      const b = await openTab();
      await a.store().openAnalysis(id);
      await b.store().openAnalysis(id);
      await editAndSave(a, "edited in tab A");
      await editAndSave(b, "edited in tab B");
      const stored = (await b.stored(id))!;
      expect([stored.name, stored.revision]).toEqual(["edited in tab A", 1]);
      expect(b.conflict(id)).toEqual({ name: "edited in tab B", stored: "edited in tab A", source: "write" });
    });

    it("notices what a tab running such a build stored: no notice, no new write id, only a later edit time", async () => {
      const { a, b, id } = await bothOpen();
      const db = await a.persistence.getDatabase();
      const oldBuildSaves = async (name: string) => {
        const read = (await db.get("analyses", id))!;
        await db.put("analyses", { ...read, name, updatedAt: read.updatedAt + 1000 });
      };

      await oldBuildSaves("edited by the old build");
      await editAndSave(b, "edited in tab B");
      expect((await b.stored(id))?.name).toBe("edited by the old build");
      expect(b.conflict(id)).toEqual({ name: "edited in tab B", stored: "edited by the old build", source: "write" });

      // A tab with nothing unsaved hears nothing from such a build; it catches up when it is looked at again.
      a.hide();
      a.show();
      await settle();
      expect(a.store().active?.name).toBe("edited by the old build");
      expect(a.store().conflicts).toEqual([]);
    });
  });

  // ---------------------------------------------------------------------------------- notices

  describe("notices", () => {
    it("carry ids and tokens only — never the analysis itself", async () => {
      const { a, id } = await bothOpen("a name that must not travel");
      await editAndSave(a, "another name that must not travel");
      await a.store().removeAnalysis(id);
      await a.store().wipeLocalData();
      expect(TestChannel.posted.length).toBeGreaterThanOrEqual(4);
      for (const notice of TestChannel.posted) {
        expect(
          Object.keys(notice as object)
            .sort()
            .join(),
        ).toMatch(/^(id,kind,token|id,kind|kind)$/);
        expect(JSON.stringify(notice)).not.toContain("must not travel");
      }
    });

    it("that are malformed or arrive before start-up has finished are ignored", async () => {
      const { a, b, id } = await bothOpen();
      const stray = new TestChannel("facelab.analyses.v1");
      for (const junk of [
        null,
        42,
        "written",
        {},
        { kind: "written" },
        { kind: "written", id: 7 },
        { kind: "unknown", id },
      ])
        stray.postMessage(junk);
      await deliver();
      expect(b.store().active?.name).toBe("base");
      expect(b.store().conflicts).toEqual([]);
      expect(a.store().conflicts).toEqual([]);
      stray.close();
    });

    it("stop when the page lets go of the store", async () => {
      const { a, b } = await bothOpen();
      b.close();
      await editAndSave(a, "edited in tab A");
      await deliver();
      expect(b.store().active?.name).toBe("base"); // not listening any more
    });
  });

  // ------------------------------------------------------------ whose a journal entry is

  /**
   * A tab that starts up reads every journal entry of the origin. One of them can belong to a tab
   * that is open and about to store that change itself. Until 2026-11-22 the starting tab stored it
   * and announced "Unsaved change restored" — the data was right, the announcement was not: nothing
   * had been lost and nothing was restored.
   *
   * `recovered` is what the announcement is made from; `recovery` says what start-up found, by kind.
   */
  describe("a tab that starts beside one that is open (the browser has Web Locks)", () => {
    const GRACE = 300; // LOCK_GRACE_MS
    const NOTHING = { restored: [], alreadyStored: [], openElsewhere: [], conflicts: [], failed: [] };

    it("leaves a change that is on its way to storage to the tab that made it: stores nothing, announces nothing", async () => {
      withLocks();
      const { a, b, id } = await bothOpen();
      b.close();
      edit(a, "edited in tab A"); // waiting for the quiet period
      await settle();
      expect(a.holdsLock()).toBe(true);

      const next = await openTab();
      expect(next.store().recovered).toEqual([]); // no "Unsaved change restored"
      expect(next.store().recovery).toEqual({ ...NOTHING, openElsewhere: [id] });
      expect(next.store().conflicts).toEqual([]);
      expect((await next.stored(id))?.name).toBe("base"); // not stored on tab A's behalf
      expect(journaledNames(id)).toEqual(["edited in tab A"]); // and tab A's copy is where it was
      expect(next.startupWait()).toBe(0); // nothing to wait for: the lock says whose it is

      // Tab A stores its own change in its own time, and the new tab follows it.
      await a.store().save();
      await deliver();
      expect((await a.stored(id))?.name).toBe("edited in tab A");
      expect(a.store().conflicts).toEqual([]);
      expect(a.control.issued).toEqual(["edited in tab A"]);
      expect(next.store().library.find((entry) => entry.id === id)?.name).toBe("edited in tab A");
      expect(journalSlots(id)).toEqual([]);
      expect(a.holdsLock()).toBe(false); // held only while something is unsaved
    });

    it("looks a second time when the entry is younger than its lock: the lock is asked for after the entry is written", async () => {
      const locks = withLocks();
      const { a, b, id } = await bothOpen();
      b.close();
      // The entry is in storage; the request for the lock has not reached the browser yet.
      const request = locks.request;
      const late: (() => void)[] = [];
      locks.request = (name, callback) =>
        new Promise((resolve, reject) => void late.push(() => void request(name, callback).then(resolve, reject)));
      edit(a, "edited in tab A");
      await settle();
      expect(a.holdsLock()).toBe(false);
      expect(journaledNames(id)).toEqual(["edited in tab A"]);

      const next = await openTab({
        during: async () => {
          for (const arrive of late.splice(0)) arrive();
          await settle();
        },
      });
      expect(next.startupWait()).toBeGreaterThan(0);
      expect(next.startupWait()).toBeLessThanOrEqual(GRACE);
      expect(next.store().recovered).toEqual([]);
      expect(next.store().recovery).toEqual({ ...NOTHING, openElsewhere: [id] });
      expect((await next.stored(id))?.name).toBe("base");
      expect(journaledNames(id)).toEqual(["edited in tab A"]);
    });

    it("restores and announces the change of a tab that died: its lock went with it", async () => {
      withLocks();
      const { a, b, id } = await bothOpen();
      b.close();
      edit(a, "edited in tab A");
      await settle();
      a.die();

      const next = await openTab();
      expect(next.store().recovered).toEqual([id]);
      expect(next.store().recovery).toEqual({ ...NOTHING, restored: [id] });
      expect((await next.stored(id))?.name).toBe("edited in tab A");
      expect(journalSlots(id)).toEqual([]);
      // The entry was a few milliseconds old: start-up made sure no lock was on its way.
      expect(next.startupWait()).toBeGreaterThan(0);
      expect(next.startupWait()).toBeLessThanOrEqual(GRACE);
    });

    it("…and does not wait at all for an entry that is older than a lock can be late", async () => {
      withLocks();
      const { a, b, id } = await bothOpen();
      b.close();
      edit(a, "edited in tab A");
      await settle();
      a.die();

      const next = await openTab({ later: 5_000 });
      expect(next.startupWait()).toBe(0);
      expect(next.store().recovered).toEqual([id]);
      expect((await next.stored(id))?.name).toBe("edited in tab A");
    });

    it("says nothing about a change the store already has: the page died after its write landed", async () => {
      withLocks();
      const a = await openTab();
      const id = await a.store().createAnalysis({ name: "base" });
      edit(a, "edited in tab A");
      const [slot] = journalSlots(id);
      await a.store().save();
      expect((await a.stored(id))?.name).toBe("edited in tab A");
      expect(journalSlots(id)).toEqual([]);
      a.die();
      storage.setItem(slot.key, slot.raw); // the entry it did not get to remove

      const next = await openTab({ later: 5_000 });
      expect(next.store().recovered).toEqual([]);
      expect(next.store().recovery).toEqual({ ...NOTHING, alreadyStored: [id] });
      expect(next.store().conflicts).toEqual([]);
      expect((await next.stored(id))?.revision).toBe(2); // not written a second time
      expect(journalSlots(id)).toEqual([]);
    });

    it("asks instead of announcing when the change of a dead tab no longer fits what is stored", async () => {
      withLocks();
      const { a, b, id } = await bothOpen();
      edit(b, "edited in tab B");
      await settle();
      await editAndSave(a, "edited in tab A");
      b.die();

      const next = await openTab({ later: 5_000 });
      expect(next.store().recovered).toEqual([]);
      expect(next.store().recovery).toEqual({ ...NOTHING, conflicts: [id] });
      expect(next.conflict(id)).toEqual({ name: "edited in tab B", stored: "edited in tab A", source: "recovery" });
      expect((await next.stored(id))?.name).toBe("edited in tab A");
      expect(journaledNames(id)).toEqual(["edited in tab B"]);
    });

    it("does not take over the conflict of a tab that is open: that tab is asking about it already", async () => {
      withLocks();
      const { a, b, id } = await bothOpen();
      edit(b, "edited in tab B");
      await editAndSave(a, "edited in tab A");
      await b.store().save(); // refused: tab A's version is stored
      await settle();
      expect(b.conflict(id)?.source).toBe("write");
      expect(b.holdsLock()).toBe(true);
      expect(journaledNames(id)).toEqual(["edited in tab B"]);

      const next = await openTab({ later: 60_000 }); // however old the entry is
      expect(next.conflict(id)).toBeUndefined();
      expect(next.store().dirty).toBe(false);
      expect(next.store().recovered).toEqual([]);
      expect(next.store().recovery).toEqual({ ...NOTHING, openElsewhere: [id] });
      expect(journaledNames(id)).toEqual(["edited in tab B"]);

      // Once that tab is gone the change is nobody's, and the next start offers it.
      b.die();
      const after = await openTab({ later: 60_000 });
      expect(after.conflict(id)).toEqual({ name: "edited in tab B", stored: "edited in tab A", source: "recovery" });
    });

    it("takes over the conflicting change of the dead tab, not the newer change of a tab that is open", async () => {
      withLocks();
      const { a, b, id } = await bothOpen();
      const d = await openTab();
      await d.store().openAnalysis(id);
      await deliver();
      edit(d, "edited in tab D");
      await settle();
      await editAndSave(a, "edited in tab A"); // tab D's change no longer fits what is stored
      await deliver();
      d.die();
      nextMillisecond();
      edit(b, "edited in tab B"); // newer than tab D's, and tab B is alive
      await settle();
      expect(journaledNames(id)).toEqual(["edited in tab B", "edited in tab D"]);

      const next = await openTab({ later: 60_000 });
      expect(next.store().recovery).toEqual({ ...NOTHING, openElsewhere: [id], conflicts: [id] });
      expect(next.conflict(id)).toEqual({ name: "edited in tab D", stored: "edited in tab A", source: "recovery" });
      expect(journaledNames(id)).toEqual(["edited in tab B", "edited in tab D"]);
      expect((await next.stored(id))?.name).toBe("edited in tab A");
    });

    it("leaves the change of an open tab whose storage is failing, and restores it once that tab is gone", async () => {
      withLocks();
      const { a, b, id } = await bothOpen();
      b.close();
      a.control.fail = "storage is down";
      edit(a, "edited in tab A");
      await a
        .store()
        .save()
        .catch(() => undefined);
      await settle();
      expect(a.store().saveError).toBeTruthy();
      expect(a.holdsLock()).toBe(true);

      const beside = await openTab({ later: 60_000 });
      expect(beside.store().recovery).toEqual({ ...NOTHING, openElsewhere: [id] });
      expect((await beside.stored(id))?.name).toBe("base");
      beside.close();

      a.die();
      const next = await openTab({ later: 60_000 });
      expect(next.store().recovered).toEqual([id]);
      expect((await next.stored(id))?.name).toBe("edited in tab A");
      expect(journalSlots(id)).toEqual([]);
    });

    it("holds its lock exactly while it has an entry in the journal", async () => {
      withLocks();
      const a = await openTab();
      const first = await a.store().createAnalysis({ name: "first" });
      await settle();
      expect(a.holdsLock()).toBe(false);

      edit(a, "first, edited");
      await settle();
      expect(a.holdsLock()).toBe(true);
      const second = await a.store().createAnalysis({ name: "second" }); // the first is still unsaved
      await settle();
      edit(a, "second, edited");
      await settle();
      expect(journaledNames(first)).toEqual(["first, edited"]);
      expect(a.holdsLock()).toBe(true);

      await a.store().save(); // everything pending
      await settle();
      expect(journalSlots(first).concat(journalSlots(second))).toEqual([]);
      expect(a.holdsLock()).toBe(false);

      edit(a, "second, edited again");
      await settle();
      expect(a.holdsLock()).toBe(true);
      await a.store().wipeLocalData();
      await settle();
      expect(a.holdsLock()).toBe(false);
    });
  });

  describe("a tab that starts beside one that is open (no Web Locks: plain HTTP from another machine, an old browser)", () => {
    const SETTLE = 2500; // OWNER_SETTLE_MS
    const NOTHING = { restored: [], alreadyStored: [], openElsewhere: [], conflicts: [], failed: [] };

    it("waits for the open tab to store its change, and then has nothing to restore or announce", async () => {
      const { a, b, id } = await bothOpen();
      b.close();
      edit(a, "edited in tab A"); // inside its quiet period

      const next = await openTab({
        during: async () => {
          await a.store().save();
        },
      });
      expect(next.store().recovered).toEqual([]);
      expect(next.store().recovery).toEqual(NOTHING);
      expect((await next.stored(id))?.name).toBe("edited in tab A"); // stored by tab A…
      expect(a.control.issued).toEqual(["edited in tab A"]);
      expect(next.control.issued).toEqual([]); // …and by nobody else
      expect(a.store().conflicts).toEqual([]);
      expect(journalSlots(id)).toEqual([]);
      expect(next.startupWait()).toBe(100); // one look was enough
      expect(next.store().library.find((entry) => entry.id === id)?.name).toBe("edited in tab A");
    });

    it("leaves a tab alone that journals a newer state while it is being watched", async () => {
      const { a, b, id } = await bothOpen();
      b.close();
      edit(a, "edited in tab A");

      const next = await openTab({
        during: async () => {
          nextMillisecond();
          edit(a, "edited again in tab A");
        },
      });
      expect(next.store().recovered).toEqual([]);
      expect(next.store().recovery).toEqual({ ...NOTHING, openElsewhere: [id] });
      expect((await next.stored(id))?.name).toBe("base");
      expect(journaledNames(id)).toEqual(["edited again in tab A"]);
      expect(next.startupWait()).toBe(100);
    });

    it("restores an entry nobody came for — after the longest time a living tab takes to save, not before", async () => {
      const { a, b, id } = await bothOpen();
      b.close();
      edit(a, "edited in tab A");
      a.die();

      const next = await openTab();
      expect(next.startupWait()).toBe(SETTLE);
      expect(next.store().recovered).toEqual([id]);
      expect(next.store().recovery).toEqual({ ...NOTHING, restored: [id] });
      expect((await next.stored(id))?.name).toBe("edited in tab A");
    });

    it("restores at once an entry that is older than that", async () => {
      const { a, b, id } = await bothOpen();
      b.close();
      edit(a, "edited in tab A");
      a.die();

      const next = await openTab({ later: SETTLE });
      expect(next.startupWait()).toBe(0);
      expect(next.store().recovered).toEqual([id]);
    });

    it("does not wait for ever when the clock of the entry is ahead of this tab's", async () => {
      const { a, b, id } = await bothOpen();
      b.close();
      edit(a, "edited in tab A");
      a.die();

      const next = await openTab({ later: -3_600_000 }); // the entry looks an hour ahead
      expect(next.startupWait()).toBe(SETTLE);
      expect(next.store().recovered).toEqual([id]);
    });
  });

  describe("what the journal leaves behind", () => {
    const allSlots = () =>
      [...storage.data.keys()].filter((key) => key.startsWith(JOURNAL) || key.startsWith(LEGACY_JOURNAL));

    it("is empty after the next start, however many pages died one after another", async () => {
      const first = await openTab();
      const id = await first.store().createAnalysis({ name: "edit 0" });
      first.close();
      let most = 0;
      for (let round = 1; round <= 30; round += 1) {
        const tab = await openTab({ later: 5_000 });
        await tab.store().openAnalysis(id);
        expect(tab.store().active?.name).toBe(`edit ${round - 1}`); // the previous page's last change
        nextMillisecond();
        edit(tab, `edit ${round}`);
        most = Math.max(most, allSlots().length);
        tab.die();
      }
      expect(most).toBe(1); // one slot of one dead page at a time: each start clears the one before
      const last = await openTab({ later: 5_000 });
      expect(allSlots()).toEqual([]);
      expect((await last.stored(id))?.name).toBe("edit 30");
    });

    it("is emptied by one start when many pages died with a change each", async () => {
      const setup = await openTab();
      const ids: string[] = [];
      for (let index = 0; index < 8; index += 1)
        ids.push(await setup.store().createAnalysis({ name: `analysis ${index}` }));
      await setup.store().save();
      setup.close();
      for (const id of ids) {
        const tab = await openTab({ later: 5_000 });
        await tab.store().openAnalysis(id);
        nextMillisecond();
        edit(tab, `changed ${id}`);
        tab.die();
      }
      // Every start in the loop restored the changes of the pages before it; the last page's is left.
      expect(allSlots()).toHaveLength(1);

      const next = await openTab({ later: 5_000 });
      expect(allSlots()).toEqual([]);
      for (const id of ids) expect((await next.stored(id))?.name).toBe(`changed ${id}`);
    });

    it("keeps one entry per dead page for a change that conflicts, and lets go of it when somebody decides", async () => {
      const { a, b, id } = await bothOpen();
      edit(b, "edited in tab B");
      await editAndSave(a, "edited in tab A");
      b.die();
      a.close();

      // Ignored at three starts: it is offered each time and never multiplies.
      for (let start = 0; start < 3; start += 1) {
        const tab = await openTab({ later: 5_000 });
        expect(tab.conflict(id)?.name).toBe("edited in tab B");
        expect(allSlots()).toHaveLength(1);
        tab.hide(); // a page that is hidden journals what it holds: it must not add a second copy
        await settle();
        expect(allSlots()).toHaveLength(1);
        tab.die();
      }
      const decider = await openTab({ later: 5_000 });
      await decider.store().resolveConflict(id, "take-theirs");
      await settle();
      expect(allSlots()).toEqual([]);
    });

    it("removes an entry nobody can read, and keeps a readable one that cannot be offered", async () => {
      const a = await openTab();
      const id = await a.store().createAnalysis({ name: "base" });
      a.close();
      storage.setItem(`${JOURNAL}${id}~dead1`, "{ not json");
      storage.setItem(
        `${JOURNAL}${id}~dead2`,
        JSON.stringify({ version: 2, id, session: "someone-else", updatedAt: 1, analysis: { id } }),
      ); // filed under the wrong key
      // Readable as an entry, not as an analysis: it conflicts with what is stored and cannot be shown.
      storage.setItem(
        `${JOURNAL}${id}~dead3`,
        JSON.stringify({
          version: 2,
          id,
          session: "dead3",
          updatedAt: Date.now() + 1,
          writtenAt: 1,
          analysis: { id, schemaVersion: 9_999 },
          expect: ["not-what-is-stored"],
          writeId: "dead3.1",
        }),
      );

      const next = await openTab({ later: 5_000 });
      expect(allSlots()).toEqual([`${JOURNAL}${id}~dead3`]);
      expect(next.store().conflicts).toEqual([]); // nothing a person could be asked about
      expect(next.store().recovered).toEqual([]);
      expect((await next.stored(id))?.name).toBe("base");
    });
  });
});

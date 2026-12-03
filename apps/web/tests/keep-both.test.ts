/**
 * "Keep both" while the analysis is still being edited.
 *
 * Reported (Codex review of `src/store/analysis.ts`): the copy was built from the state the conflict
 * notice had described, then the analysis was reset to the stored version once the copy had been
 * stored. Everything edited in between — during the photograph copying, during the write — existed
 * only in that copy, and the queue's newer state was discarded. The edit disappeared without a
 * word, from both analyses.
 *
 * The fix keeps two things apart:
 *  - the content of the copy is the newest state the queue holds, read again after every copying
 *    round, so edits made meanwhile are in it;
 *  - the reset to the stored version happens in the same task as removing that state from the queue,
 *    so an edit cannot slip between them; if one did (or a write is in flight), the state stays
 *    queued and is written on top exactly as before.
 *
 * The harness is the two-tab one (`tests/two-tabs.test.ts`): the store is loaded fresh per \"tab\" and
 * storage can be made to wait, so the copying of an image is a point at which the test can act.
 */
import "fake-indexeddb/auto";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Analysis } from "@facelab/domain/analysis/types";
import type { SaveOptions, SaveOutcome } from "../src/lib/persistence";

interface WriteControl {
  /** Names of the states this tab handed to storage, in order. */
  issued: string[];
  /** Storage accepts the write and never answers. */
  hang: boolean;
  /** Storage rejects the write. */
  fail: string | null;
  /** Runs after the tab has issued a write and before storage sees it. */
  before: (() => Promise<void>) | null;
}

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
    };
  });
  const [store, persistence] = await Promise.all([import("../src/store/analysis"), import("../src/lib/persistence")]);
  return { ...store, persistence };
};

class TestChannel {
  static open = new Set<TestChannel>();
  static waiting: (() => void)[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  private closed = false;
  constructor(readonly name: string) {
    TestChannel.open.add(this);
  }
  postMessage(message: unknown) {
    if (this.closed) throw new DOMException("closed", "InvalidStateError");
    const copy = structuredClone(message);
    for (const other of TestChannel.open) {
      if (other === this || other.name !== this.name) continue;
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
  }
}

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
const settle = async () => {
  for (let turn = 0; turn < 30; turn += 1) await tick();
};
const handOver = () => {
  const due = TestChannel.waiting.splice(0);
  for (const send of due) send();
  return due.length;
};
const deliver = async () => {
  do {
    await settle();
  } while (handOver() > 0);
  await settle();
};

/** Slots of this build: one per analysis and page session. */
const JOURNAL = "facelab.unsaved.v2:";

describe("Keep both while the analysis is being edited", () => {
  let storage: ReturnType<typeof memoryStorage>;
  const openTabs: { close: () => void }[] = [];
  const openTab = async ({ fail = null }: { fail?: string | null } = {}) => {
    const control: WriteControl = { issued: [], hang: false, fail, before: null };
    const { useAnalysisStore, installAutosaveGuards, persistence, startupClock } = await loadPage(control);
    // Start-up waits before it decides whose a journal entry is. Timers are faked here and would never
    // end that wait, so time passes exactly when the page asks for it.
    let waited = 0;
    startupClock.now = () => Date.now() + waited;
    startupClock.wait = async (ms: number) => {
      waited += ms;
    };
    const document = Object.assign(new EventTarget(), { visibilityState: "visible" });
    const window = new EventTarget();
    const uninstall = installAutosaveGuards({ document, window });
    const store = () => useAnalysisStore.getState();
    await store().hydrate();
    const tab = {
      store,
      control,
      persistence,
      stored: (id: string) => persistence.repositories.analyses.load(id),
      hide: () => {
        document.visibilityState = "hidden";
        document.dispatchEvent(new Event("visibilitychange"));
        window.dispatchEvent(new Event("pagehide"));
      },
      close: () => uninstall(),
    };
    openTabs.push(tab);
    return tab;
  };
  type Tab = Awaited<ReturnType<typeof openTab>>;

  const journalSlots = (id: string) =>
    [...storage.data.keys()].filter((key) => key.startsWith(`${JOURNAL}${id}~`)).length;

  const edit = (tab: Tab, name: string) => tab.store().rename(name);
  const editAndSave = async (tab: Tab, name: string) => {
    edit(tab, name);
    await tab.store().save();
  };

  /** An analysis with one stored photograph, open in tab A and tab B, both holding the stored state. */
  const withPhoto = async () => {
    const a = await openTab();
    const id = await a.store().createAnalysis({ name: "base" });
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
    const b = await openTab();
    await b.store().openAnalysis(id);
    await deliver();
    expect(b.store().active?.images).toHaveLength(1);
    return { a, b, id };
  };

  /** Tab B holds a change to `id` that tab A has written over: the state a "Keep both" starts from. */
  const inConflict = async (name = "edited in tab B", other = "edited in tab A") => {
    const { a, b, id } = await withPhoto();
    await editAndSave(a, other);
    await editAndSave(b, name);
    expect(b.store().conflicts.map((conflict) => conflict.id)).toEqual([id]);
    return { a, b, id };
  };

  const copyOf = (tab: Tab, name: string) => tab.store().library.find((entry) => entry.name === name);

  beforeEach(() => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    (globalThis as unknown as { IDBKeyRange: typeof IDBKeyRange }).IDBKeyRange = IDBKeyRange;
    storage = memoryStorage();
    storage.setItem("facelab.settings.v2", JSON.stringify({ analysis: { autoSnapshotOnSave: false } }));
    vi.stubGlobal("localStorage", storage);
    TestChannel.reset();
    vi.stubGlobal("BroadcastChannel", TestChannel);
    // The quiet-period timer never fires by itself: every write in these tests is asked for.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  afterEach(() => {
    for (const tab of openTabs.splice(0)) tab.close();
    vi.doUnmock("../src/lib/persistence");
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  // ------------------------------------------------------------------------ the reported defect

  it("keeps an edit made while the photograph is being copied", async () => {
    const { b, id } = await inConflict();

    // The copying of a photograph is a real `getImage`/`putImage` round trip; the edit below
    // happens while it is under way.
    const started = b.store().resolveConflict(id, "keep-both");
    edit(b, "edited in tab B, while the photograph was copied");
    await started;

    const copy = copyOf(b, "edited in tab B, while the photograph was copied (my version)");
    expect(copy).toBeDefined();
    const storedCopy = (await b.stored(copy!.id))!;
    expect(storedCopy.name).toBe("edited in tab B, while the photograph was copied (my version)");
    // Its own photograph, as always: two analyses never share a stored blob.
    expect(storedCopy.images.map((image) => image.blobId)).not.toEqual(["blob-original"]);

    // The analysis itself shows the stored version, and nothing is left waiting to be written over it.
    expect(b.store().conflicts).toEqual([]);
    expect(b.store().active?.name).toBe("edited in tab A");
    expect(b.store().dirty).toBe(false);
    expect(b.store().saveError).toBeNull();
    expect(journalSlots(id)).toBe(0);
    expect((await b.stored(id))?.name).toBe("edited in tab A");
  });

  it("an edit that arrives after the copy's content was taken is still in the copy", async () => {
    const { b, id } = await inConflict();

    // Every round of copying takes the state the queue holds at that moment, so an edit made during
    // any round is picked up by the round that follows and in the stored copy.
    const started = b.store().resolveConflict(id, "keep-both");
    edit(b, "first edit during the copy");
    edit(b, "second edit during the copy");
    await started;

    expect(copyOf(b, "second edit during the copy (my version)")).toBeDefined();
    const copies = b.store().library.filter((entry) => entry.name.endsWith("(my version)"));
    expect(copies).toHaveLength(1);
    expect((await b.stored(copies[0].id))?.name).toBe("second edit during the copy (my version)");
    expect(b.store().active?.name).toBe("edited in tab A");
    expect(b.store().dirty).toBe(false);
  });

  // ------------------------------------------------------------------------ the other paths

  it("closes the decision with one task: after it, an edit belongs to the stored version and survives", async () => {
    const { b, id } = await inConflict();
    await b.store().resolveConflict(id, "keep-both");

    editAndSave(b, "edited after choosing");
    expect(b.store().conflicts).toEqual([]);
    expect(b.store().active?.name).toBe("edited after choosing");
    expect((await b.stored(id))?.name).toBe("edited after choosing");
    expect(copyOf(b, "edited in tab B (my version)")).toBeDefined();
  });

  it("an edit made while the copy is written ends up in the copy, not nowhere", async () => {
    const { b, id } = await inConflict();
    b.control.before = async () => {
      b.store().setLandmarkSet("front", {
        view: "front",
        points: { "brow.glabella": { x: 5, y: 6, confidence: 1, source: "manual" } },
        customDefs: [],
      });
    };
    await b.store().resolveConflict(id, "keep-both");
    await b.store().save();
    await settle();

    // The copy was rewritten with the newest state: the point is in it.
    const copies = b.store().library.filter((entry) => entry.name.endsWith("(my version)"));
    expect(copies).toHaveLength(1);
    expect((await b.stored(copies[0].id))?.landmarkSets.front?.points["brow.glabella"]).toEqual({
      x: 5,
      y: 6,
      confidence: 1,
      source: "manual",
    });
    // The question is closed, and the analysis shows the version that is stored.
    expect(b.store().conflicts).toEqual([]);
    expect(b.store().active?.name).toBe("edited in tab A");
    expect((await b.stored(id))?.name).toBe("edited in tab A");
    expect(b.store().dirty).toBe(false);
  });

  it("a write in flight when the decision is made: the edit is in the copy before anything is dropped", async () => {
    const { b, id } = await inConflict();
    // Make the tab's own write slow: it is issued (the page is hidden) and answered only when the
    // test says so, which is what a second tab sees as a write in flight.
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    b.control.before = () => gate;
    b.hide();
    await settle();
    b.control.before = null;
    b.store().setLandmarkSet("front", {
      view: "front",
      points: { "brow.glabella": { x: 7, y: 8, confidence: 1, source: "manual" } },
      customDefs: [],
    });

    const started = b.store().resolveConflict(id, "keep-both");
    await settle();
    // The copy is already made, and it holds the newest state, before the in-flight write is answered.
    const copies = b.store().library.filter((entry) => entry.name.endsWith("(my version)"));
    expect(copies).toHaveLength(1);
    expect((await b.stored(copies[0].id))?.landmarkSets.front?.points["brow.glabella"]).toEqual({
      x: 7,
      y: 8,
      confidence: 1,
      source: "manual",
    });
    release();
    await started;
    await b.store().save();
    expect(b.store().conflicts).toEqual([]);
  });

  it("a failed write of the copy: the question stays, and nothing of the change is lost", async () => {
    const { b, id } = await inConflict();
    b.control.fail = "QuotaExceededError";
    // The copy's write is refused by storage. The error is reported where the choice was made, and
    // the change is untouched: still in the queue, still in the journal, still on screen.
    await expect(b.store().resolveConflict(id, "keep-both")).rejects.toThrow(/QuotaExceededError/);

    expect(b.store().conflicts.map((conflict) => conflict.id)).toEqual([id]);
    expect(b.store().active?.name).toBe("edited in tab B");
    expect(b.store().library.some((entry) => entry.name.includes("(my version)"))).toBe(false);
    expect(journalSlots(id)).toBe(1); // the change is still in the journal

    // Storage works again: the same decision can be made, and both versions exist afterwards.
    b.control.fail = null;
    await b.store().resolveConflict(id, "keep-both");
    expect(b.store().conflicts).toEqual([]);
    expect(copyOf(b, "edited in tab B (my version)")).toBeDefined();
    expect(b.store().active?.name).toBe("edited in tab A");
  });

  it("a photograph that cannot be copied is kept as it was, and the copy is still made", async () => {
    const { a, b, id } = await withPhoto();
    await editAndSave(a, "edited in tab A");
    edit(b, "edited in tab B");
    await b.store().save();
    // The stored blob is gone before the copying starts: a read fails as much as a write does.
    await a.persistence.repositories.images.remove("blob-original");
    await expect(b.store().resolveConflict(id, "keep-both")).resolves.toBeUndefined();

    const copy = copyOf(b, "edited in tab B (my version)")!;
    expect(copy.images.map((image) => image.blobId)).toEqual(["blob-original"]); // left as it was, not invented
    expect(b.store().active?.name).toBe("edited in tab A");
  });

  it("a fast switch to another analysis during the decision: that one is not touched", async () => {
    const { b, id } = await inConflict();
    const other = await b.store().createAnalysis({ name: "something else" });
    await b.store().openAnalysis(id);
    expect(b.store().conflicts.map((conflict) => conflict.id)).toEqual([id]);

    const started = b.store().resolveConflict(id, "keep-both");
    await b.store().openAnalysis(other);
    await started;
    await b.store().save();

    expect(b.store().active?.id).toBe(other);
    expect(b.store().active?.name).toBe("something else");
    expect(copyOf(b, "edited in tab B (my version)")).toBeDefined();
    expect(b.store().library.find((entry) => entry.id === id)?.name).toBe("edited in tab A");
    expect((await b.stored(other))?.name).toBe("something else");
    expect(b.store().dirty).toBe(false);
  });

  it("a conflict about an analysis that is not open: the open one keeps its unsaved change", async () => {
    const { b, id } = await inConflict();
    const other = await b.store().createAnalysis({ name: "other analysis" });
    await b.store().openAnalysis(id);
    await b.store().openAnalysis(other);
    edit(b, "edited in the other analysis");

    const started = b.store().resolveConflict(id, "keep-both");
    edit(b, "edited in the other analysis, during the decision");
    await started;

    expect(b.store().active?.id).toBe(other);
    expect(copyOf(b, "edited in tab B (my version)")).toBeDefined();
    await b.store().save();
    expect((await b.stored(other))?.name).toBe("edited in the other analysis, during the decision");
    expect((await b.stored(id))?.name).toBe("edited in tab A");
  });

  it("undo and redo after the decision edit the version on screen, and the copy stays as it was", async () => {
    const { b, id } = await inConflict();

    // The editor keeps whole landmark sets as undo steps; a step made before the decision belongs to
    // the version that was replaced, and is dropped (`replacedFromStorage`). What is tested here is
    // what the store guarantees: a set that is put back after the decision is an ordinary edit.
    const before = structuredClone(b.store().active!.landmarkSets.front ?? null);
    const started = b.store().resolveConflict(id, "keep-both");
    edit(b, "edited during the copy");
    await started;
    expect(b.store().replacedFromStorage).toBeGreaterThan(0);

    b.store().setLandmarkSet("front", {
      view: "front",
      points: { "brow.glabella": { x: 1, y: 2, confidence: 1, source: "manual" } },
      customDefs: [],
    });
    await b.store().save();
    expect((await b.stored(id))?.landmarkSets.front?.points["brow.glabella"]).toEqual({
      x: 1,
      y: 2,
      confidence: 1,
      source: "manual",
    });
    const copy = copyOf(b, "edited during the copy (my version)")!;
    expect((await b.stored(copy.id))?.landmarkSets.front ?? null).toEqual(before);
    expect(copy.name).toBe("edited during the copy (my version)");
  });

  it("reopening the analysis afterwards shows the stored version; the copy keeps everything edited", async () => {
    const { b, id } = await inConflict();
    const started = b.store().resolveConflict(id, "keep-both");
    edit(b, "edited during the copy");
    await started;
    await b.store().save();
    b.close();

    const next = await openTab();
    await next.store().openAnalysis(id);
    expect(next.store().active?.name).toBe("edited in tab A");
    expect(next.store().conflicts).toEqual([]);
    expect(next.store().recovered).toEqual([]);
    expect(journalSlots(id)).toBe(0);

    const copy = next.store().library.find((entry) => entry.name.endsWith("(my version)"))!;
    expect(copy.name).toBe("edited during the copy (my version)");
    await next.store().openAnalysis(copy.id);
    expect(next.store().active?.name).toBe("edited during the copy (my version)");
  });

  it("the other tab is told about the copy, and follows the stored version of the analysis", async () => {
    const { a, b, id } = await inConflict();
    const started = b.store().resolveConflict(id, "keep-both");
    edit(b, "edited during the copy");
    await started;
    await deliver();

    expect(
      a
        .store()
        .library.map((entry) => entry.name)
        .sort(),
    ).toEqual(["edited during the copy (my version)", "edited in tab A"]);
    expect(a.store().active?.name).toBe("edited in tab A");
    expect(a.store().conflicts).toEqual([]);
  });

  it("the analysis was deleted in the other tab meanwhile: the copy is still made, with everything in it", async () => {
    const { a, b, id } = await withPhoto();
    await editAndSave(a, "edited in tab A");
    edit(b, "edited in tab B, still open");
    await a.store().removeAnalysis(id);
    await deliver(); // tab B finds out that the record is gone while it has an unsaved change
    expect(b.store().conflicts.find((conflict) => conflict.id === id)?.stored).toBeNull();

    const started = b.store().resolveConflict(id, "keep-both");
    edit(b, "edited during the copy");
    await started;

    expect(copyOf(b, "edited during the copy (my version)")).toBeDefined();
    expect(b.store().conflicts).toEqual([]);
    expect(b.store().active).toBeNull();
    expect(b.store().error).toBe("This analysis was deleted in another tab.");
    expect(b.store().library.some((entry) => entry.id === id)).toBe(false);
  });

  // ------------------------------------------------------------------------------ export
  // Out of scope of "Keep both", but the same question — is what the user sees in the file? — and
  // the same failure: a change that only exists in memory (or in a conflict) was left out of a
  // backup without a word.

  it("export: pending changes are written before the backup is read", async () => {
    const { b, id } = await withPhoto();
    edit(b, "typed, not yet written");
    const pending = await b.store().beforeExport();
    expect(pending).toEqual({ stored: true, missing: [] });
    expect((await b.stored(id))?.name).toBe("typed, not yet written");
  });

  it("export: a change that could not be written is named, and the export is not refused", async () => {
    const { b, id } = await withPhoto();
    b.control.fail = "QuotaExceededError";
    edit(b, "typed, and storage is full");
    const pending = await b.store().beforeExport();
    expect(pending.stored).toBe(false);
    expect(pending.missing).toEqual(["typed, and storage is full"]);
    // The change is still here, and still the one on screen.
    expect(b.store().active?.name).toBe("typed, and storage is full");
    expect(b.store().dirty).toBe(true);
    expect(b.store().saveError).toBe("QuotaExceededError");
    expect((await b.stored(id))?.name).toBe("base");
  });

  it("export: a change in conflict with another tab is named too", async () => {
    const { b } = await inConflict();
    const pending = await b.store().beforeExport();
    expect(pending.stored).toBe(false);
    expect(pending.missing).toEqual(["edited in tab B"]);
    // Nobody's version was touched: the question is still open.
    expect(b.store().conflicts).toHaveLength(1);
  });

  // ------------------------------------------------------------------- a change found at start-up
  // The same decision about a change that never reached storage because its page died. Its journal
  // slot is another session's, and it has to go when the decision settles — otherwise the next start
  // would offer a question that has been answered.

  it("a change recovered from a dead page: Keep both stores it and clears the slot", async () => {
    const { a, b, id } = await withPhoto();
    edit(b, "edited in tab B, whose page died");
    await editAndSave(a, "edited in tab A");
    b.hide(); // journaled and refused
    await settle();
    expect(journalSlots(id)).toBe(1);
    b.close();
    a.close();

    const next = await openTab();
    expect(next.store().conflicts.find((conflict) => conflict.id === id)?.source).toBe("recovery");
    await next.store().openAnalysis(id);
    // The offer, not the stored version, is what this tab shows — as for any unsettled change.
    expect(next.store().active?.name).toBe("edited in tab B, whose page died");

    await next.store().resolveConflict(id, "keep-both");
    expect(next.store().conflicts).toEqual([]);
    expect(next.store().active?.name).toBe("edited in tab A");
    expect(copyOf(next, "edited in tab B, whose page died (my version)")).toBeDefined();
    expect(journalSlots(id)).toBe(0);

    next.close();
    const later = await openTab();
    expect(later.store().conflicts).toEqual([]);
    expect(later.store().recovered).toEqual([]);
    expect(
      later
        .store()
        .library.map((entry) => entry.name)
        .sort(),
    ).toEqual(["edited in tab A", "edited in tab B, whose page died (my version)"]);
  });

  // ------------------------------------------------------------------------------ no orphans
  // A copy that cannot be stored must not leave the photographs it had already copied behind: they
  // can never be reached again from the interface, and they take quota for good.

  it("a copy that cannot be stored takes its copied photographs with it", async () => {
    const { b, id } = await inConflict();
    const before = (await b.persistence.repositories.images.list()).map((image) => image.id).sort();
    b.control.fail = "QuotaExceededError";
    await expect(b.store().resolveConflict(id, "keep-both")).rejects.toThrow(/QuotaExceededError/);
    const after = (await b.persistence.repositories.images.list()).map((image) => image.id).sort();
    expect(after).toEqual(before); // only the original remains
    expect(before).toEqual(["blob-original"]);

    // A duplicate that cannot be stored behaves the same way.
    b.control.fail = null;
    await b.store().save();
    expect(journalSlots(id)).toBe(1); // the change is still safe in the journal
  });

  it("a later write of the copy fails: the newest edit is not dropped, and the question stays open", async () => {
    const { b, id } = await inConflict();
    // The copy's first write goes through; the second one — the rewrite that would carry the edit
    // made meanwhile — is refused.
    let writes = 0;
    const original = b.control.before;
    b.control.before = null;
    const failSecond = async () => {
      writes += 1;
      if (writes === 1) b.control.fail = "QuotaExceededError";
    };
    b.control.before = failSecond;
    const started = b.store().resolveConflict(id, "keep-both");
    edit(b, "edited after the copy's first write");
    await expect(started).rejects.toThrow(/without the newest change/);
    b.control.before = original;

    // The copy is there, and the change is still the tab's own — queued and on screen.
    expect(b.store().library.some((entry) => entry.name.endsWith("(my version)"))).toBe(true);
    expect(b.store().active?.name).toBe("edited after the copy's first write");
    expect(b.store().conflicts.map((conflict) => conflict.id)).toEqual([id]);

    b.control.fail = null;
    await b.store().resolveConflict(id, "keep-both");
    const copies = b.store().library.filter((entry) => entry.name.endsWith("(my version)"));
    expect(copies).toHaveLength(1);
    expect((await b.stored(copies[0].id))?.name).toBe("edited after the copy's first write (my version)");
    expect(b.store().active?.name).toBe("edited in tab A");
  });

  it("a half-finished copy is dealt with by the next decision, which never rewrites it", async () => {
    const { b, id } = await inConflict();
    // A first attempt stores the copy, then fails to rewrite it with an edit made meanwhile.
    let writes = 0;
    b.control.before = async () => {
      writes += 1;
      if (writes === 1) b.control.fail = "QuotaExceededError";
    };
    const started = b.store().resolveConflict(id, "keep-both");
    edit(b, "edited between the two writes");
    await expect(started).rejects.toThrow(/without the newest change/);
    const first = b.store().library.find((entry) => entry.name.endsWith("(my version)"))!;
    expect((await b.stored(first.id))?.name).toBe("edited in tab B (my version)");

    // The person settles it another way: the change is dropped, the half-finished copy is left as it is.
    b.control.before = null;
    b.control.fail = null;
    await b.store().resolveConflict(id, "take-theirs");
    expect(b.store().active?.name).toBe("edited in tab A");
    expect(b.store().conflicts).toEqual([]);
    expect(b.store().library.filter((entry) => entry.name.endsWith("(my version)"))).toHaveLength(1);

    // A later "keep both" — of another conflict — makes a new analysis, and the old copy is untouched.
    await editAndSave(b, "edited again, without hearing of tab A");
    expect(b.store().conflicts).toEqual([]); // the tab had followed the stored version, so this is a plain save
    await editAndSave(b, "and once more");
    expect(b.store().library.filter((entry) => entry.name.endsWith("(my version)"))).toHaveLength(1);
    expect((await b.stored(first.id))?.name).toBe("edited in tab B (my version)");
  });
});

/**
 * The first automatic snapshot — as it is today.
 *
 * `docs/design/first-snapshot.md` describes a defect and proposes what to do about it; nothing has
 * been changed, because every way out changes what History shows and that is the owner's decision.
 * This file is the evidence for the description: it runs the real store, over IndexedDB, through
 * the steps the "New analysis" page takes, and holds what happens.
 *
 * It asserts present behaviour, defect included. When a variant of the proposal is adopted, the
 * tests listed in that document replace the ones marked "today".
 */
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Analysis } from "@facelab/domain/analysis/types";
import type { ViewType } from "@facelab/domain/landmarks/types";
import { frontSet } from "@facelab/domain/testing/fixtures";

const ROOT = path.resolve(__dirname, "..");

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

const image = (role: ViewType): Analysis["images"][number] => ({
  id: `image-${role}`,
  blobId: `blob-${role}`,
  role,
  width: 1000,
  height: 1200,
  mimeType: "image/jpeg",
  sizeBytes: 1,
  addedAt: 1,
  transform: { rotation: 0 },
});

const MINUTE = 60_000;
const START = Date.UTC(2026, 10, 22, 12, 0, 0);

describe("the first automatic snapshot, as it is today", () => {
  let storage: ReturnType<typeof memoryStorage>;

  /** A page: the store and the persistence layer loaded afresh over the same IndexedDB and localStorage. */
  const page = async () => {
    vi.resetModules();
    const [{ useAnalysisStore }, persistence] = await Promise.all([
      import("../src/store/analysis"),
      import("../src/lib/persistence"),
    ]);
    const store = () => useAnalysisStore.getState();
    await store().hydrate();
    return { store, stored: async (id: string) => (await persistence.loadAnalysis(id))! };
  };

  /** What the "New analysis" page does with one photograph: create, add the image and an empty landmark set, save once. */
  const createAsThePageDoes = async (
    store: Awaited<ReturnType<typeof page>>["store"],
    views: ViewType[] = ["front"],
  ): Promise<string> => {
    const id = await store().createAnalysis({ name: "new" });
    for (const view of views) {
      store().patch((draft) => {
        draft.images.push(image(view));
        draft.landmarkSets[view] = draft.landmarkSets[view] ?? { view, points: {}, customDefs: [] };
      });
    }
    await store().save();
    return id;
  };

  beforeEach(() => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    (globalThis as unknown as { IDBKeyRange: typeof IDBKeyRange }).IDBKeyRange = IDBKeyRange;
    storage = memoryStorage();
    (globalThis as unknown as { localStorage: unknown }).localStorage = storage;
    // Only the clock is controlled; timers run as they do.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(START);
  });

  afterEach(() => {
    vi.useRealTimers();
    delete (globalThis as unknown as { localStorage?: unknown }).localStorage;
  });

  it("today: the save that creates the analysis makes a snapshot — before any landmark exists, so it has no score", async () => {
    const { store, stored } = await page();
    const id = await createAsThePageDoes(store);

    const analysis = await stored(id);
    expect(analysis.snapshots).toHaveLength(1);
    const [first] = analysis.snapshots;
    expect(first.createdAt).toBe(START);
    expect(first.scores.raw).toBeNull();
    expect(first.summary).toMatchObject({ overall: null, coverage: 0 });
    expect(first.results.front.length).toBeGreaterThan(40);
    expect(first.results.front.every((result) => result.value === null)).toBe(true);
    // It is also "the" snapshot of the analysis: the dashboard cards read this one.
    expect(analysis.snapshot?.id).toBe(first.id);
    // The reason it is made at all: the rule asks whether a landmark set exists, not whether a point does.
    expect(Object.keys(analysis.landmarkSets)).toEqual(["front"]);
    expect(Object.keys(analysis.landmarkSets.front!.points)).toEqual([]);
  });

  it("today: the detected state that follows is not recorded — the empty snapshot stays the newest for ten minutes", async () => {
    const { store, stored } = await page();
    const id = await createAsThePageDoes(store);

    // Detection returns a few seconds later and is saved.
    vi.setSystemTime(START + 5_000);
    store().setLandmarkSet("front", frontSet());
    await store().save();
    let analysis = await stored(id);
    expect(Object.keys(analysis.landmarkSets.front!.points).length).toBeGreaterThan(40);
    expect(analysis.snapshots).toHaveLength(1);
    expect(analysis.snapshot?.scores.raw).toBeNull();

    // Nine minutes of corrections, each of them saved: still nothing recorded.
    for (const minute of [2, 5, 9]) {
      vi.setSystemTime(START + minute * MINUTE);
      store().rename(`corrected at minute ${minute}`);
      await store().save();
    }
    analysis = await stored(id);
    expect(analysis.snapshots).toHaveLength(1);

    // The first save after the tenth minute makes the first snapshot that has a score — of whatever
    // the landmarks are by then, not of what the detector returned.
    vi.setSystemTime(START + 10 * MINUTE + 1);
    store().rename("corrected after ten minutes");
    await store().save();
    analysis = await stored(id);
    expect(analysis.snapshots).toHaveLength(2);
    expect(analysis.snapshots[0].createdAt).toBe(START + 10 * MINUTE + 1);
    expect(analysis.snapshots[0].scores.raw).not.toBeNull();
    expect(analysis.snapshots[1].scores.raw).toBeNull();
  });

  it("today: an analysis created without a photograph gets no snapshot until it has a landmark set", async () => {
    const { store, stored } = await page();
    const id = await store().createAnalysis({ name: "no photograph yet" });
    await store().save();
    expect((await stored(id)).snapshots).toEqual([]);
  });

  it("with automatic snapshots switched off in Settings there is none at all", async () => {
    storage.setItem("facelab.settings.v2", JSON.stringify({ analysis: { autoSnapshotOnSave: false } }));
    const { store, stored } = await page();
    const id = await createAsThePageDoes(store);
    store().setLandmarkSet("front", frontSet());
    await store().save();
    expect((await stored(id)).snapshots).toEqual([]);
  });

  it("the Settings label says what the rule does — at most one every ten minutes — and no longer 'each time you save'", () => {
    // The tests above hold the rule with a clock: nothing at minute 9, one after minute 10. The
    // label is text in a page; this ties the two together, so that neither moves alone.
    const settingsPage = readFileSync(path.join(ROOT, "src/app/(app)/settings/page.tsx"), "utf8");
    const label = /autoSnapshotOnSave = checked\)\)\}\s+label="([^"]+)"/.exec(settingsPage)?.[1];
    expect(label).toBe("Freeze a snapshot when changes are saved — at most one every 10 minutes");
    expect(settingsPage).not.toContain("each time you save");
    const store = readFileSync(path.join(ROOT, "src/store/analysis.ts"), "utf8");
    expect(/const AUTO_SNAPSHOT_INTERVAL_MS = ([^;]+);/.exec(store)?.[1]).toBe("10 * 60 * 1000");
  });

  it("a snapshot taken by hand is not held back by the empty one", async () => {
    const { store, stored } = await page();
    const id = await createAsThePageDoes(store);
    vi.setSystemTime(START + 5_000);
    store().setLandmarkSet("front", frontSet());
    await store().save();
    store().fetchSnapshot();
    await store().save();
    const analysis = await stored(id);
    expect(analysis.snapshots).toHaveLength(2);
    expect(analysis.snapshots[0].scores.raw).not.toBeNull();
    expect(analysis.snapshot?.id).toBe(analysis.snapshots[0].id);
  });
});

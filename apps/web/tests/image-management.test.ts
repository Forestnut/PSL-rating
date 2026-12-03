/**
 * Photographs of an analysis that already exists.
 *
 * Before: a view could only be chosen while an analysis was being created, so a missing profile meant
 * creating a second analysis; replacing a photograph meant starting over, or leaving landmarks placed
 * on one face measuring another.
 *
 * These tests run the real store over a fake IndexedDB, so the assertions are about what is stored and
 * what a later start reads back — not about a mock's opinion. The rules they pin down:
 *  - a photograph that arrives clears everything measured on the one it replaces, because a landmark
 *    on a different face silently moves every metric that uses it;
 *  - the undo restores the earlier photograph *and* what was measured on it, from storage;
 *  - a replaced blob is not deleted while the undo can still reach it, and is deleted once it cannot.
 */
import "fake-indexeddb/auto";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnalysisImage } from "@facelab/domain/analysis/types";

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

const png = () => new Blob([new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4])], { type: "image/png" });

const image = (blobId: string, role: AnalysisImage["role"], extra: Partial<AnalysisImage> = {}): AnalysisImage => ({
  id: `im-${blobId}`,
  blobId,
  role,
  width: 20,
  height: 20,
  mimeType: "image/png",
  sizeBytes: 8,
  addedAt: 1,
  transform: { rotation: 0 },
  ...extra,
});

describe("photographs of an existing analysis", () => {
  let storage: ReturnType<typeof memoryStorage>;
  let session: ReturnType<typeof memoryStorage>;

  const page = async () => {
    vi.resetModules();
    const [{ useAnalysisStore }, persistence] = await Promise.all([
      import("../src/store/analysis"),
      import("../src/lib/persistence"),
    ]);
    const store = () => useAnalysisStore.getState();
    await store().hydrate();
    return { store, persistence };
  };

  /** An open analysis with a front view, two landmarks, one line between them and one interpretation. */
  const withFrontView = async () => {
    const { store, persistence } = await page();
    const id = await store().createAnalysis({ name: "With a front view" });
    await persistence.putImage({
      id: "blob-front",
      blob: png(),
      mimeType: "image/png",
      width: 20,
      height: 20,
      createdAt: 1,
    });
    store().patch((draft) => {
      draft.images.push(image("blob-front", "front"));
      draft.landmarkSets.front = {
        view: "front",
        points: {
          nasion: { x: 8, y: 4, confidence: 1, source: "manual" },
          menton: { x: 9, y: 16, confidence: 1, source: "manual" },
          pronasale: { x: 10, y: 9, confidence: 1, source: "manual" },
        },
        customDefs: [],
      };
      draft.measurements.push(
        {
          id: "measure-on-front",
          name: "Facial height",
          kind: "distance",
          landmarkIds: ["nasion", "menton"],
          view: "front",
          visible: true,
          createdAt: 1,
          updatedAt: 1,
        },
        {
          // A line on another view (three-quarter): replacing the front view or adding a side view
          // must leave it untouched.
          id: "measure-unrelated",
          name: "Gonial",
          kind: "angle",
          landmarkIds: ["gonion", "tragion", "gonion"],
          view: "threeQuarter",
          visible: true,
          createdAt: 1,
          updatedAt: 1,
        },
      );
      draft.interpretations = {
        overall: { targetId: "overall", text: "Overall", model: "m", provider: "p", at: 1, durationMs: 1 },
        nasion: { targetId: "nasion", text: "Nose bridge", model: "m", provider: "p", at: 1, durationMs: 1 },
      };
    });
    await store().save();
    return { store, persistence, id };
  };

  beforeEach(() => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    (globalThis as unknown as { IDBKeyRange: typeof IDBKeyRange }).IDBKeyRange = IDBKeyRange;
    storage = memoryStorage();
    session = memoryStorage();
    (globalThis as unknown as { localStorage: unknown }).localStorage = storage;
    (globalThis as unknown as { sessionStorage: unknown }).sessionStorage = session;
  });

  afterEach(() => {
    delete (globalThis as unknown as { localStorage?: unknown }).localStorage;
    delete (globalThis as unknown as { sessionStorage?: unknown }).sessionStorage;
  });

  it("adds a missing view without touching what the other views measured", async () => {
    const { store, persistence } = await withFrontView();
    await persistence.putImage({
      id: "blob-side",
      blob: png(),
      mimeType: "image/png",
      width: 20,
      height: 20,
      createdAt: 1,
    });

    const result = await store().setImage({ view: "side", image: image("blob-side", "side") });

    expect(result.ok).toBe(true);
    expect(result.report).toMatchObject({
      view: "side",
      replacedImage: false,
      empty: false,
      removedLandmarkPoints: 0,
      removedMeasurements: 0,
    });
    const active = store().active!;
    expect(active.images.map((entry) => entry.role).sort()).toEqual(["front", "side"]);
    // The front view is untouched.
    expect(Object.keys(active.landmarkSets.front!.points)).toHaveLength(3);
    expect(active.measurements.map((measurement) => measurement.id)).toContain("measure-on-front");
    // The new view starts empty and unmeasured.
    expect(active.landmarkSets.side).toEqual({ view: "side", points: {}, customDefs: [] });
  });

  it("replaces the photograph and clears what was measured on the old one", async () => {
    const { store, persistence, id } = await withFrontView();
    await persistence.putImage({
      id: "blob-front-2",
      blob: png(),
      mimeType: "image/png",
      width: 20,
      height: 20,
      createdAt: 1,
    });

    const result = await store().setImage({ view: "front", image: image("blob-front-2", "front") });

    expect(result.ok).toBe(true);
    // The counts are what the dialog showed before the person agreed.
    expect(result.report).toMatchObject({
      replacedImage: true,
      removedLandmarkPoints: 3,
      removedMeasurements: 1,
      droppedInterpretations: 1,
      undoable: true,
    });
    const active = store().active!;
    expect(active.images.filter((entry) => entry.role === "front").map((entry) => entry.blobId)).toEqual([
      "blob-front-2",
    ]);
    // No landmark survives: the same id would sit on a different face without anybody noticing.
    expect(active.landmarkSets.front).toEqual({ view: "front", points: {}, customDefs: [] });
    expect(active.landmarkSets.front!.detection).toBeUndefined();
    // The line that was drawn between the old landmarks is gone; the unrelated one is not.
    expect(active.measurements.map((measurement) => measurement.id)).toEqual(["measure-unrelated"]);
    // The interpretation of a landmark that no longer exists is gone; the overall one is not.
    expect(Object.keys(active.interpretations)).toEqual(["overall"]);

    // And the change is in storage, not only in this tab.
    const stored = await persistence.loadAnalysis(id);
    expect(stored!.images.map((entry) => entry.blobId)).toEqual(["blob-front-2"]);
    expect(stored!.landmarkSets.front!.points).toEqual({});
    // The old photograph is kept: the undo is still on offer.
    expect(await persistence.getImage("blob-front")).toBeTruthy();
  });

  it("undoes a replacement completely — photograph, landmarks and the measurement", async () => {
    const { store, persistence, id } = await withFrontView();
    await persistence.putImage({
      id: "blob-front-2",
      blob: png(),
      mimeType: "image/png",
      width: 20,
      height: 20,
      createdAt: 1,
    });
    await store().setImage({ view: "front", image: image("blob-front-2", "front") });
    expect(store().lastImageChange).not.toBeNull();

    const undo = await store().undoImageChange();

    expect(undo.ok).toBe(true);
    const active = store().active!;
    expect(active.images.map((entry) => entry.blobId)).toEqual(["blob-front"]);
    expect(Object.keys(active.landmarkSets.front!.points).sort()).toEqual(["menton", "nasion", "pronasale"]);
    expect(active.measurements.map((measurement) => measurement.id).sort()).toEqual([
      "measure-on-front",
      "measure-unrelated",
    ]);
    expect(store().lastImageChange).toBeNull();

    const stored = await persistence.loadAnalysis(id);
    expect(stored!.images.map((entry) => entry.blobId)).toEqual(["blob-front"]);
    // The photograph the replacement put in has no reason to exist any more; the one it displaced does.
    expect(await persistence.getImage("blob-front-2")).toBeFalsy();
    expect(await persistence.getImage("blob-front")).toBeTruthy();
  });

  it("deletes the replaced photograph once a later change closes the undo", async () => {
    const { store, persistence } = await withFrontView();
    for (const id of ["blob-front-2", "blob-side"]) {
      await persistence.putImage({ id, blob: png(), mimeType: "image/png", width: 20, height: 20, createdAt: 1 });
    }
    await store().setImage({ view: "front", image: image("blob-front-2", "front") });
    expect(await persistence.getImage("blob-front")).toBeTruthy();

    // A second change: the undo of the first is no longer reachable, so its photograph goes.
    await store().setImage({ view: "side", image: image("blob-side", "side") });
    expect(store().lastImageChange?.view).toBe("side");
    expect(await persistence.getImage("blob-front")).toBeFalsy();
    // The undo still on offer is the second change's, and it is not deleted.
    expect(await persistence.getImage("blob-side")).toBeTruthy();
  });

  it("removes a photograph, its landmarks and the measurements on them", async () => {
    const { store, persistence, id } = await withFrontView();

    const result = await store().removeImage("front");

    expect(result.ok).toBe(true);
    expect(result.report).toMatchObject({ empty: true, removedLandmarkPoints: 3, removedMeasurements: 1 });
    const active = store().active!;
    expect(active.images).toEqual([]);
    expect(active.landmarkSets.front).toBeUndefined();
    expect(active.measurements.map((measurement) => measurement.id)).toEqual(["measure-unrelated"]);
    expect((await persistence.loadAnalysis(id))!.images).toEqual([]);

    // The undo brings it back, because the blob is still there.
    expect(await store().undoImageChange()).toMatchObject({ ok: true });
    expect(store().active!.images.map((entry) => entry.blobId)).toEqual(["blob-front"]);
    expect(store().active!.landmarkSets.front!.points).toBeTruthy();
  });

  it("refuses a photograph whose blob is not in storage", async () => {
    const { store } = await withFrontView();
    const result = await store().setImage({ view: "side", image: image("blob-nowhere", "side") });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/no longer in local storage/i);
    // Nothing changed, in memory or otherwise.
    expect(store().active!.images.map((entry) => entry.blobId)).toEqual(["blob-front"]);
  });

  it("refuses the same photograph twice instead of storing one blob under two views", async () => {
    const { store, persistence } = await withFrontView();
    const result = await store().setImage({ view: "side", image: image("blob-front", "side") });
    expect(result.ok).toBe(false);
    expect(store().active!.images).toHaveLength(1);
    expect(await persistence.loadAnalysis(store().active!.id)).toBeTruthy();
  });

  it("normalises the stored image role to the target view and refuses stale analysis edits", async () => {
    const { store, persistence, id: firstId } = await withFrontView();
    await persistence.putImage({
      id: "blob-side",
      blob: png(),
      mimeType: "image/png",
      width: 20,
      height: 20,
      createdAt: 1,
    });
    // Even if a caller passes a record whose role defaults to "front", storing under "side" records role "side".
    const sideResult = await store().setImage({
      view: "side",
      image: image("blob-side", "front"),
      analysisId: firstId,
    });
    expect(sideResult.ok).toBe(true);
    expect(store().active!.images.find((entry) => entry.blobId === "blob-side")?.role).toBe("side");

    // Switching to another analysis invalidates actions started for the first analysis.
    const secondId = await store().createAnalysis({ name: "Second" });
    await persistence.putImage({
      id: "blob-second",
      blob: png(),
      mimeType: "image/png",
      width: 20,
      height: 20,
      createdAt: 1,
    });
    await store().setImage({ view: "front", image: image("blob-second", "front"), analysisId: secondId });

    await persistence.putImage({
      id: "blob-stale",
      blob: png(),
      mimeType: "image/png",
      width: 20,
      height: 20,
      createdAt: 1,
    });
    const staleSet = await store().setImage({
      view: "front",
      image: image("blob-stale", "front"),
      analysisId: firstId,
    });
    expect(staleSet.ok).toBe(false);
    expect(staleSet.report).toBeNull();

    const staleRemove = await store().removeImage("front", { analysisId: firstId });
    expect(staleRemove.ok).toBe(false);
    expect(staleRemove.report).toBeNull();

    const staleUndo = await store().undoImageChange(firstId);
    expect(staleUndo.ok).toBe(false);
    expect(staleUndo.report).toBeNull();

    // The newly opened analysis stays completely untouched.
    expect(store().active!.id).toBe(secondId);
    expect(store().active!.images.map((entry) => entry.blobId)).toEqual(["blob-second"]);
  });

  it("reports a failed write without pretending the photograph is stored", async () => {
    const { store, persistence } = await withFrontView();
    await persistence.putImage({
      id: "blob-front-2",
      blob: png(),
      mimeType: "image/png",
      width: 20,
      height: 20,
      createdAt: 1,
    });
    const spy = vi.spyOn(persistence, "saveAnalysis").mockRejectedValue(new Error("QuotaExceededError"));
    try {
      const result = await store().setImage({ view: "front", image: image("blob-front-2", "front") });
      expect(result.ok).toBe(false);
      expect(result.reason).toBe("error");
      expect(result.message).toMatch(/QuotaExceeded/);
      // The change is in this tab and queued; the earlier photograph is not deleted under it.
      expect(store().active!.images.map((entry) => entry.blobId)).toEqual(["blob-front-2"]);
      expect(await persistence.getImage("blob-front")).toBeTruthy();
    } finally {
      spy.mockRestore();
    }
  });

  it("closes the undo when the analysis is closed, and deletes the photograph it was holding", async () => {
    const { store, persistence } = await withFrontView();
    await persistence.putImage({
      id: "blob-front-2",
      blob: png(),
      mimeType: "image/png",
      width: 20,
      height: 20,
      createdAt: 1,
    });
    await store().setImage({ view: "front", image: image("blob-front-2", "front") });

    store().closeAnalysis();
    await vi.waitFor(async () => expect(await persistence.getImage("blob-front")).toBeFalsy());
    expect(store().lastImageChange).toBeNull();
  });

  /**
   * An undo is a change like any other, so it can fail like any other: the quota is full, or another
   * tab holds the record. What must never happen is the stored record pointing at a deleted blob —
   * that is the analysis opening without a photograph, with the one the person asked for left behind
   * as an unreachable orphan.
   */
  describe("an undo that cannot be stored", () => {
    const replaced = async () => {
      const setup = await withFrontView();
      await setup.persistence.putImage({
        id: "blob-front-2",
        blob: png(),
        mimeType: "image/png",
        width: 20,
        height: 20,
        createdAt: 1,
      });
      await setup.store().setImage({ view: "front", image: image("blob-front-2", "front") });
      return setup;
    };

    it("keeps the displaced photograph, the undo record and the orphan list when the write fails", async () => {
      const { store, persistence, id } = await replaced();
      const spy = vi.spyOn(persistence, "saveAnalysis").mockRejectedValue(new Error("QuotaExceededError"));
      try {
        const undo = await store().undoImageChange();
        expect(undo.ok).toBe(false);
        expect(undo.reason).toBe("error");
        expect(undo.message).toMatch(/QuotaExceeded/);
        expect(undo.report).toMatchObject({ undoable: true });
      } finally {
        spy.mockRestore();
      }

      // In storage nothing moved: the record still describes the replaced photograph…
      const stored = (await persistence.loadAnalysis(id))!;
      expect(stored.images.map((entry) => entry.blobId)).toEqual(["blob-front-2"]);
      // …and that photograph is still there, because it is the one the record points at.
      expect(await persistence.getImage("blob-front-2")).toBeTruthy();
      // The earlier photograph is untouched too: it is what the retry will restore.
      expect(await persistence.getImage("blob-front")).toBeTruthy();
      // The restore is queued in this tab, and the undo stays on offer with its recovery list.
      expect(store().active!.images.map((entry) => entry.blobId)).toEqual(["blob-front"]);
      expect(store().lastImageChange).not.toBeNull();
      expect(store().lastImageChange!.view).toBe("front");
      expect(session.getItem("facelab.image-orphans")).toContain("blob-front");
    });

    it("can be tried again after the failure, and then deletes the displaced photograph", async () => {
      const { store, persistence, id } = await replaced();
      const spy = vi.spyOn(persistence, "saveAnalysis").mockRejectedValueOnce(new Error("QuotaExceededError"));
      try {
        expect((await store().undoImageChange()).ok).toBe(false);
      } finally {
        spy.mockRestore();
      }

      // The person presses Undo again; this time storage accepts.
      const retry = await store().undoImageChange();
      expect(retry.ok).toBe(true);
      const active = store().active!;
      expect(active.images.map((entry) => entry.blobId)).toEqual(["blob-front"]);
      expect(Object.keys(active.landmarkSets.front!.points).sort()).toEqual(["menton", "nasion", "pronasale"]);
      expect(active.measurements.map((measurement) => measurement.id).sort()).toEqual([
        "measure-on-front",
        "measure-unrelated",
      ]);
      expect(store().lastImageChange).toBeNull();

      const stored = (await persistence.loadAnalysis(id))!;
      expect(stored.images.map((entry) => entry.blobId)).toEqual(["blob-front"]);
      expect(await persistence.getImage("blob-front")).toBeTruthy();
      await vi.waitFor(async () => expect(await persistence.getImage("blob-front-2")).toBeFalsy());
      expect(session.getItem("facelab.image-orphans")).toBeNull();
    });

    it("does not settle or delete anything while another tab holds the record", async () => {
      const { store, persistence, id } = await replaced();
      // Another tab's write: the undo below is refused, which is what `save` reports as `conflict`.
      await persistence.saveAnalysis({ ...(await persistence.loadAnalysis(id))!, name: "written by another tab" });
      const conflict = await store().undoImageChange();
      expect(conflict.ok).toBe(false);
      expect(conflict.reason).toBe("conflict");
      expect(conflict.report).toMatchObject({ undoable: true });

      // The other tab's record survives, and so do both photographs and the undo metadata.
      const stored = (await persistence.loadAnalysis(id))!;
      expect(stored.name).toBe("written by another tab");
      expect(stored.images.map((entry) => entry.blobId)).toEqual(["blob-front-2"]);
      expect(await persistence.getImage("blob-front-2")).toBeTruthy();
      expect(await persistence.getImage("blob-front")).toBeTruthy();
      expect(store().lastImageChange).not.toBeNull();
      expect(session.getItem("facelab.image-orphans")).toContain("blob-front");
    });

    it("keeps the restored photograph on reload when journal recovery replays a failed undo", async () => {
      const { store, persistence, id } = await replaced();
      const spy = vi.spyOn(persistence, "saveAnalysis").mockRejectedValue(new Error("QuotaExceededError"));
      try {
        expect((await store().undoImageChange()).ok).toBe(false);
      } finally {
        spy.mockRestore();
      }

      // Reload in a fresh tab while `facelab.image-orphans` still lists `blob-front`: start-up
      // replays the journaled undo first, so `discardUntakenUndoBlobs` sees `blob-front` is now
      // referenced by the stored analysis and does not delete it.
      const next = await page();
      const stored = (await next.persistence.loadAnalysis(id))!;
      expect(stored.images.map((entry) => entry.blobId)).toEqual(["blob-front"]);
      expect(await next.persistence.getImage("blob-front")).toBeTruthy();
      expect(session.getItem("facelab.image-orphans")).toBeNull();
    });

    it("does not delete the restored photograph if the analysis is closed after a failed undo", async () => {
      const { store, persistence } = await replaced();
      const spy = vi.spyOn(persistence, "saveAnalysis").mockRejectedValueOnce(new Error("QuotaExceededError"));
      try {
        expect((await store().undoImageChange()).ok).toBe(false);
      } finally {
        spy.mockRestore();
      }

      store().closeAnalysis();
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(await persistence.getImage("blob-front")).toBeTruthy();
    });
  });

  it("takes back a photograph a reload left set aside for an undo nobody can reach", async () => {
    const { store, persistence, id } = await withFrontView();
    await persistence.putImage({
      id: "blob-set-aside",
      blob: png(),
      mimeType: "image/png",
      width: 20,
      height: 20,
      createdAt: 1,
    });
    // What a tab that was reloaded mid-change leaves behind: the photograph is no longer in the record.
    session.setItem(
      "facelab.image-orphans",
      JSON.stringify([
        { analysisId: id, blobId: "blob-set-aside" },
        { analysisId: id, blobId: "blob-front" },
      ]),
    );

    const next = await page();
    await vi.waitFor(async () => expect(await next.persistence.getImage("blob-set-aside")).toBeFalsy());
    // The blob an analysis still points at is not touched, whatever the list says.
    expect(await next.persistence.getImage("blob-front")).toBeTruthy();
    expect(session.getItem("facelab.image-orphans")).toBeNull();
    expect(next.store().library.some((analysis) => analysis.id === id)).toBe(true);
    void store;
  });
});

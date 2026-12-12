/**
 * Re-running detection must not destroy a person's work.
 *
 * The defect: `toLandmarkSet` rebuilt the set from the detector's output and kept nothing but the
 * points of custom landmark definitions. A landmark corrected by hand (`adjusted`) or placed by hand
 * (`manual`) was overwritten the next time Detect ran — silently, and with `source: "detected"`, so
 * nothing on screen said that a correction had been lost.
 *
 * The rule now (`mergeDetection`): a run replaces only what the detector owned. These tests go through
 * every point source, through the stored form of an analysis (a reload), and through the undo step.
 */
import "fake-indexeddb/auto";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vitest";
import { emptyAnalysis, type Analysis } from "@facelab/domain/analysis/types";
import type { LandmarkPoint, LandmarkSet, LandmarkSource } from "@facelab/domain/landmarks/types";
import { BUILT_IN_PROFILES, cloneProfile } from "@facelab/domain/scoring/profiles";
import {
  detectionStillApplies,
  isDetectorOwned,
  mergeDetection,
  toLandmarkSet,
  type DetectionResult,
} from "../src/lib/detection";
import { migrateAnalysis, repositories, resetDatabaseConnection } from "../src/lib/persistence";

const ALL_SOURCES: LandmarkSource[] = ["detected", "manual", "adjusted", "custom", "template"];

const point = (x: number, y: number, source: LandmarkSource, confidence = 1): LandmarkPoint => ({
  x,
  y,
  confidence,
  source,
});

/** A detector run that places `ids` at a recognisable position (x = 500 + index, y = 600 + index). */
const detectionOf = (ids: string[], overrides: Partial<DetectionResult> = {}): DetectionResult => ({
  points: Object.fromEntries(
    ids.map((id, index) => [
      id,
      { x: 500 + index, y: 600 + index, z: -0.01, confidence: 0.9, source: "detected" as const },
    ]),
  ),
  pose: { yaw: 3, pitch: -2, roll: 1 },
  runtimeMs: 42,
  modelUrl: "/models/face_landmarker.task",
  delegate: "CPU",
  requestedDelegate: "CPU",
  warnings: [],
  diagnostics: {
    stage: "infer",
    modelUrl: "/models/face_landmarker.task",
    delegate: "CPU",
    wasmBase: "/mediapipe/wasm",
    input: { width: 1000, height: 1000 },
    environment: {
      userAgent: "test",
      secureContext: true,
      crossOriginIsolated: false,
      webAssembly: true,
      simd: true,
      webgl2: false,
      hardwareConcurrency: 2,
      deviceMemory: null,
    },
  },
  ...overrides,
});

/** What the detector knows how to place in this test. */
const DETECTOR_IDS = ["nasion", "pronasale", "subnasale", "menton", "pupil.l", "pupil.r", "stomion"];

/**
 * A set with one point of every source, as the editor produces them:
 *  - `nasion`     detected, untouched;
 *  - `pronasale`  detected, then dragged            → adjusted, keeps the detector's confidence;
 *  - `subnasale`  placed by hand                    → manual, confidence 1;
 *  - `menton`     from a template                   → template;
 *  - `my.point`   a landmark the user defined       → custom, with its definition;
 *  - `tragion.l`  placed by hand, the detector has no such point in this run;
 *  - `gonion.l`   detected earlier, the detector no longer produces it.
 */
const editedSet = (): LandmarkSet => ({
  view: "front",
  points: {
    nasion: point(100, 110, "detected", 0.8),
    pronasale: point(201.5, 212.25, "adjusted", 0.85),
    subnasale: point(301, 312, "manual", 1),
    menton: point(401, 412, "template", 0.5),
    "my.point": point(71, 72, "custom", 1),
    "tragion.l": point(11, 12, "manual", 1),
    "gonion.l": point(21, 22, "detected", 0.7),
  },
  customDefs: [{ id: "my.point", name: "My point", group: "custom", createdAt: 5 }],
  detection: {
    provider: "mediapipe",
    model: "old.task",
    at: 1,
    runtimeMs: 900,
    delegate: "GPU",
    requestedDelegate: "GPU",
  },
  pose: { yaw: 20, pitch: 0, roll: 0 },
});

const freshDatabase = () => {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  (globalThis as unknown as { IDBKeyRange: typeof IDBKeyRange }).IDBKeyRange = IDBKeyRange;
  resetDatabaseConnection();
};

beforeEach(freshDatabase);

describe("which points a detection run may replace", () => {
  it("only the detector's own", () => {
    expect(ALL_SOURCES.filter((source) => isDetectorOwned({ source }))).toEqual(["detected"]);
  });

  it("covers every source the type knows", () => {
    // If a source is added to LandmarkSource, this list and the rule have to be revisited.
    const exhaustive: Record<LandmarkSource, true> = {
      detected: true,
      manual: true,
      adjusted: true,
      custom: true,
      template: true,
    };
    expect(Object.keys(exhaustive).sort()).toEqual([...ALL_SOURCES].sort());
  });
});

describe("mergeDetection", () => {
  it("takes every detector point when there is nothing to keep", () => {
    for (const existing of [undefined, null, { view: "front", points: {}, customDefs: [] } as LandmarkSet]) {
      const merge = mergeDetection("front", detectionOf(DETECTOR_IDS), existing);
      expect(Object.keys(merge.set.points).sort()).toEqual([...DETECTOR_IDS].sort());
      expect(Object.values(merge.set.points).every((p) => p.source === "detected")).toBe(true);
      expect(merge.kept).toEqual({ manual: 0, adjusted: 0, custom: 0, other: 0, total: 0 });
      expect(merge.superseded).toEqual([]);
      expect(merge.dropped).toEqual([]);
      expect(merge.set.customDefs).toEqual([]);
    }
  });

  it("replaces a detected point with the new result", () => {
    const { set } = mergeDetection("front", detectionOf(DETECTOR_IDS), editedSet());
    expect(set.points.nasion).toEqual({ x: 500, y: 600, z: -0.01, confidence: 0.9, source: "detected" });
  });

  it("keeps an adjusted point exactly — position, confidence and source — although the detector placed that landmark again", () => {
    const before = editedSet();
    const merge = mergeDetection("front", detectionOf(DETECTOR_IDS), before);
    expect(merge.set.points.pronasale).toEqual(before.points.pronasale);
    expect(merge.set.points.pronasale.source).toBe("adjusted");
    expect(merge.superseded).toContain("pronasale");
  });

  it("keeps a manual point, whether or not the detector has a position for it", () => {
    const before = editedSet();
    const merge = mergeDetection("front", detectionOf(DETECTOR_IDS), before);
    expect(merge.set.points.subnasale).toEqual(before.points.subnasale);
    expect(merge.set.points["tragion.l"]).toEqual(before.points["tragion.l"]);
    expect(merge.superseded).toContain("subnasale");
    expect(merge.superseded).not.toContain("tragion.l");
  });

  it("keeps a custom landmark and its definition", () => {
    const before = editedSet();
    const { set } = mergeDetection("front", detectionOf(DETECTOR_IDS), before);
    expect(set.points["my.point"]).toEqual(before.points["my.point"]);
    expect(set.customDefs).toEqual(before.customDefs);
  });

  it("keeps a template point", () => {
    const before = editedSet();
    const { set } = mergeDetection("front", detectionOf(DETECTOR_IDS), before);
    expect(set.points.menton).toEqual(before.points.menton);
  });

  it("removes a detector point the new run no longer produces, and says so", () => {
    const merge = mergeDetection("front", detectionOf(DETECTOR_IDS), editedSet());
    // Leaving the old position behind would mix two runs — and two delegates — in one set.
    expect(merge.set.points["gonion.l"]).toBeUndefined();
    expect(merge.dropped).toEqual(["gonion.l"]);
  });

  it("adds detector points that did not exist before", () => {
    const { set } = mergeDetection("front", detectionOf(DETECTOR_IDS), editedSet());
    for (const id of ["pupil.l", "pupil.r", "stomion"]) expect(set.points[id].source).toBe("detected");
  });

  it("reports what it kept, by kind", () => {
    const merge = mergeDetection("front", detectionOf(DETECTOR_IDS), editedSet());
    expect(merge.kept).toEqual({ manual: 2, adjusted: 1, custom: 1, other: 1, total: 5 });
    expect(merge.superseded.sort()).toEqual(["menton", "pronasale", "subnasale"]);
  });

  it("results in exactly: kept points as they were, everything else from the detector", () => {
    const before = editedSet();
    const detection = detectionOf(DETECTOR_IDS);
    const { set } = mergeDetection("front", detection, before);
    const keptIds = ["pronasale", "subnasale", "menton", "my.point", "tragion.l"];
    const expected: Record<string, LandmarkPoint> = { ...detection.points };
    for (const id of keptIds) expected[id] = before.points[id];
    expect(set.points).toEqual(expected);
  });

  it("keeps a point filed under a custom definition even if it is labelled detected", () => {
    const before = editedSet();
    before.points["my.point"] = point(71, 72, "detected", 0.4);
    const merge = mergeDetection("front", detectionOf([...DETECTOR_IDS, "my.point"]), before);
    expect(merge.set.points["my.point"]).toEqual(before.points["my.point"]);
    expect(merge.kept.custom).toBe(1);
  });

  it("keeps a point whose origin is not recorded rather than assume the detector owns it", () => {
    const before = editedSet();
    // A record from an import or an older build can lack the field.
    before.points.nasion = { x: 100, y: 110, confidence: 1 } as LandmarkPoint;
    const merge = mergeDetection("front", detectionOf(DETECTOR_IDS), before);
    expect(merge.set.points.nasion).toEqual({ x: 100, y: 110, confidence: 1 });
    expect(merge.kept.other).toBe(2);
  });

  it("describes the new run: model, delegate, duration, pose", () => {
    const { set } = mergeDetection(
      "front",
      detectionOf(DETECTOR_IDS, { delegate: "CPU", requestedDelegate: "GPU", runtimeMs: 77 }),
      editedSet(),
    );
    expect(set.detection).toMatchObject({
      provider: "mediapipe",
      model: "face_landmarker.task",
      runtimeMs: 77,
      delegate: "CPU",
      requestedDelegate: "GPU",
    });
    expect(set.detection!.at).toBeGreaterThan(1);
    expect(set.pose).toEqual({ yaw: 3, pitch: -2, roll: 1 });
    expect(set.view).toBe("front");
  });

  it("drops a pose the new run does not report instead of keeping the old one", () => {
    const { set } = mergeDetection("front", detectionOf(DETECTOR_IDS, { pose: null }), editedSet());
    expect(set.pose).toBeUndefined();
  });

  it("does not modify the previous set or the detection result", () => {
    const before = editedSet();
    const beforeCopy = structuredClone(before);
    const detection = detectionOf(DETECTOR_IDS);
    const detectionCopy = structuredClone(detection);
    const { set } = mergeDetection("front", detection, before);
    expect(before).toEqual(beforeCopy);
    expect(detection).toEqual(detectionCopy);
    expect(set.points).not.toBe(before.points);
    expect(set.points).not.toBe(detection.points);
  });

  it("is stable: a second run with the same result changes no point", () => {
    const detection = detectionOf(DETECTOR_IDS);
    const first = mergeDetection("front", detection, editedSet());
    const second = mergeDetection("front", detection, first.set);
    expect(second.set.points).toEqual(first.set.points);
    expect(second.kept).toEqual(first.kept);
    expect(second.dropped).toEqual([]);
  });

  it("keeps a correction through any number of runs", () => {
    let set = editedSet();
    for (let run = 0; run < 5; run += 1) {
      set = mergeDetection("front", detectionOf(DETECTOR_IDS, { runtimeMs: run }), set).set;
    }
    const original = editedSet();
    for (const id of ["pronasale", "subnasale", "menton", "my.point", "tragion.l"])
      expect(set.points[id]).toEqual(original.points[id]);
  });

  // Until 2026-11-22 this test was called "lets the detector place a landmark again once the
  // hand-placed one has been removed". What it sets up is a landmark that is absent with no record of
  // a removal — every set stored before removals were recorded looks like this — and that is still
  // filled. A landmark a person removed in the editor is recorded and stays away:
  // tests/landmark-removal.test.ts.
  it("fills a landmark that is absent and that nobody is recorded to have removed", () => {
    const before = editedSet();
    delete before.points.subnasale;
    const { set, withheld } = mergeDetection("front", detectionOf(DETECTOR_IDS), before);
    expect(set.points.subnasale.source).toBe("detected");
    expect(withheld).toEqual([]);
    expect(set.removed).toBeUndefined();
  });

  it("toLandmarkSet is the same merge", () => {
    const detection = detectionOf(DETECTOR_IDS);
    const viaMerge = mergeDetection("front", detection, editedSet()).set;
    const viaHelper = toLandmarkSet("front", detection, editedSet());
    expect(viaHelper.points).toEqual(viaMerge.points);
    expect(viaHelper.customDefs).toEqual(viaMerge.customDefs);
  });

  it.each(ALL_SOURCES)(
    "a point with source '%s' on a landmark the detector places: kept unless the detector owned it",
    (source) => {
      const before: LandmarkSet = { view: "front", points: { nasion: point(1, 2, source, 0.33) }, customDefs: [] };
      const { set } = mergeDetection("front", detectionOf(["nasion"]), before);
      if (source === "detected") expect(set.points.nasion).toMatchObject({ x: 500, y: 600, source: "detected" });
      else expect(set.points.nasion).toEqual({ x: 1, y: 2, confidence: 0.33, source });
    },
  );

  it.each(["front", "side", "threeQuarter"] as const)("applies to the %s view alike", (view) => {
    const before = { ...editedSet(), view };
    const { set } = mergeDetection(view, detectionOf(DETECTOR_IDS), before);
    expect(set.view).toBe(view);
    expect(set.points.pronasale).toEqual(before.points.pronasale);
    expect(set.points.subnasale).toEqual(before.points.subnasale);
  });
});

describe("undo and redo around a detection run", () => {
  /**
   * The editor keeps whole landmark sets in its history: the set before the run is pushed as one undo
   * step and the merged set becomes current. This models that with the same values.
   */
  it("one step back restores the previous set exactly, one step forward the merged set", () => {
    const beforeRun = editedSet();
    const merged = mergeDetection("front", detectionOf(DETECTOR_IDS), beforeRun).set;
    const past: LandmarkSet[] = [beforeRun];
    const future: LandmarkSet[] = [];

    // undo
    let current = merged;
    future.unshift(current);
    current = past.pop()!;
    expect(current).toEqual(editedSet());
    // …including the detector point the run had dropped and the old detector position.
    expect(current.points["gonion.l"]).toEqual(point(21, 22, "detected", 0.7));
    expect(current.points.nasion).toEqual(point(100, 110, "detected", 0.8));
    expect(current.detection).toMatchObject({ model: "old.task", delegate: "GPU" });

    // redo
    past.push(current);
    current = future.shift()!;
    expect(current).toBe(merged);
    expect(current.points.pronasale.source).toBe("adjusted");
    expect(current.points.nasion.source).toBe("detected");
  });

  it("an edit after the run is not lost by a later run", () => {
    const first = mergeDetection("front", detectionOf(DETECTOR_IDS), null).set;
    // The editor's drag: same point, new position, detected → adjusted, confidence unchanged.
    const edited: LandmarkSet = {
      ...first,
      points: { ...first.points, stomion: { ...first.points.stomion, x: 9, y: 8, source: "adjusted" } },
    };
    const second = mergeDetection("front", detectionOf(DETECTOR_IDS), edited).set;
    expect(second.points.stomion).toMatchObject({ x: 9, y: 8, source: "adjusted", confidence: 0.9 });
  });
});

describe("after the analysis has been stored and loaded again", () => {
  const profile = () => cloneProfile(BUILT_IN_PROFILES[0]);
  const analysisWith = (id: string, set: LandmarkSet): Analysis => {
    const analysis = emptyAnalysis(id, profile());
    analysis.landmarkSets = { front: set };
    return analysis;
  };
  const keptIds = ["pronasale", "subnasale", "menton", "my.point", "tragion.l"];

  it("keeps every source through IndexedDB, so the rule still applies after a reload", async () => {
    await repositories.analyses.save(analysisWith("reload-1", editedSet()));
    resetDatabaseConnection(); // a new page: nothing is shared with the writer but the database
    const loaded = await repositories.analyses.load("reload-1");
    expect(loaded).toBeDefined();
    const stored = loaded!.landmarkSets.front!;
    expect(stored).toEqual(editedSet());
    expect(Object.fromEntries(Object.entries(stored.points).map(([id, p]) => [id, p.source]))).toEqual({
      nasion: "detected",
      pronasale: "adjusted",
      subnasale: "manual",
      menton: "template",
      "my.point": "custom",
      "tragion.l": "manual",
      "gonion.l": "detected",
    });

    const merge = mergeDetection("front", detectionOf(DETECTOR_IDS), stored);
    const original = editedSet();
    for (const id of keptIds) expect(merge.set.points[id]).toEqual(original.points[id]);
    expect(merge.set.points.nasion).toMatchObject({ x: 500, y: 600, source: "detected" });
    expect(merge.kept).toEqual({ manual: 2, adjusted: 1, custom: 1, other: 1, total: 5 });
  });

  it("keeps them through a second store-and-load of the merged set", async () => {
    const merged = mergeDetection("front", detectionOf(DETECTOR_IDS), editedSet()).set;
    await repositories.analyses.save(analysisWith("reload-2", merged));
    resetDatabaseConnection();
    const stored = (await repositories.analyses.load("reload-2"))!.landmarkSets.front!;
    expect(stored).toEqual(merged);
    expect(stored.detection).toMatchObject({ delegate: "CPU", requestedDelegate: "CPU" });
    const again = mergeDetection("front", detectionOf(DETECTOR_IDS, { runtimeMs: 7 }), stored).set;
    const original = editedSet();
    for (const id of keptIds) expect(again.points[id]).toEqual(original.points[id]);
  });

  it("keeps them through the JSON form used by the unsaved-change journal and by backups", () => {
    const analysis = analysisWith("reload-3", editedSet());
    const revived = migrateAnalysis(JSON.parse(JSON.stringify(analysis)) as Analysis);
    const stored = revived.landmarkSets.front!;
    expect(stored).toEqual(editedSet());
    const { set } = mergeDetection("front", detectionOf(DETECTOR_IDS), stored);
    const original = editedSet();
    for (const id of keptIds) expect(set.points[id]).toEqual(original.points[id]);
  });

  it("reads a set stored before the delegate was recorded, and records it from then on", async () => {
    const legacy = editedSet();
    legacy.detection = { provider: "mediapipe", model: "face_landmarker.task", at: 1, runtimeMs: 300 };
    await repositories.analyses.save(analysisWith("reload-4", legacy));
    resetDatabaseConnection();
    const stored = (await repositories.analyses.load("reload-4"))!.landmarkSets.front!;
    expect(stored.detection).toEqual({ provider: "mediapipe", model: "face_landmarker.task", at: 1, runtimeMs: 300 });
    const { set } = mergeDetection("front", detectionOf(DETECTOR_IDS), stored);
    expect(set.detection).toMatchObject({ delegate: "CPU", requestedDelegate: "CPU" });
  });
  it("keeps mesh3d from the detector or existing set when merging detection runs", () => {
    const sampleMesh: [number, number, number][] = Array.from({ length: 468 }, (_, i) => [0.5, 0.5, -0.01 + i * 0]);
    const initial = mergeDetection("front", detectionOf(DETECTOR_IDS, { mesh3d: sampleMesh })).set;
    expect(initial.mesh3d).toHaveLength(468);

    const nextWithoutMesh = mergeDetection("front", detectionOf(DETECTOR_IDS), initial).set;
    expect(nextWithoutMesh.mesh3d).toEqual(sampleMesh);
  });
});

describe("a result that arrives after the photograph changed", () => {
  // A run takes seconds. Meanwhile another analysis can be opened, or the view can get another image.
  const startedOn = { analysisId: "a1", imageId: "img-front", view: "front" as const };
  const open = (id: string, images: { id: string; role: string }[]) => ({ id, images });

  it("is written when the same image is still this view's image in the same analysis", () => {
    expect(
      detectionStillApplies(
        startedOn,
        open("a1", [
          { id: "img-front", role: "front" },
          { id: "img-side", role: "side" },
        ]),
      ),
    ).toBe(true);
  });

  it("is not written into another analysis", () => {
    // Before the check, the landmarks of one person's photograph were written into whichever analysis was open.
    expect(detectionStillApplies(startedOn, open("a2", [{ id: "img-front", role: "front" }]))).toBe(false);
  });

  it("is not written when no analysis is open any more", () => {
    expect(detectionStillApplies(startedOn, null)).toBe(false);
    expect(detectionStillApplies(startedOn, undefined)).toBe(false);
  });

  it("is not written when the view holds a different image now", () => {
    expect(detectionStillApplies(startedOn, open("a1", [{ id: "img-other", role: "front" }]))).toBe(false);
  });

  it("is not written when the image was filed under another view meanwhile", () => {
    expect(detectionStillApplies(startedOn, open("a1", [{ id: "img-front", role: "threeQuarter" }]))).toBe(false);
  });

  it("is not written when the image was removed", () => {
    expect(detectionStillApplies(startedOn, open("a1", []))).toBe(false);
  });

  it("is not written for a run that started without an open analysis", () => {
    expect(
      detectionStillApplies({ ...startedOn, analysisId: undefined }, open("a1", [{ id: "img-front", role: "front" }])),
    ).toBe(false);
  });
});

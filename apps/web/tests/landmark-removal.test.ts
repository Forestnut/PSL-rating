/**
 * A landmark a person removed stays removed.
 *
 * The defect: the editor deleted the point and nothing else. To the next Detect the landmark was
 * simply missing, so the detector put it back — a person removes a point the detector got wrong,
 * presses Detect for some other reason, and the wrong point is there again.
 *
 * The rule now (`src/domain/landmarks/removal.ts`): a removal by a person is written into the set
 * (`LandmarkSet.removed`, with the point as it was). A detector run leaves such a landmark out; only
 * a person ends a removal — by placing the landmark, by putting it back, by allowing detection for it,
 * or by undoing the removal. These tests go through every point source, the detector merge, the
 * editor's history, storage, the journal's JSON form, a backup round trip, and the scores.
 */
import "fake-indexeddb/auto";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeAnalysis } from "@facelab/domain/analysis/compute";
import { emptyAnalysis, type Analysis } from "@facelab/domain/analysis/types";
import {
  forgetRemoval,
  isRemoved,
  placeLandmarkInSet,
  removalsBeside,
  removeLandmarkFromSet,
  removedIds,
  restoreRemovedLandmark,
} from "@facelab/domain/landmarks/removal";
import type { LandmarkPoint, LandmarkSet, LandmarkSource } from "@facelab/domain/landmarks/types";
import { BUILT_IN_PROFILES, cloneProfile } from "@facelab/domain/scoring/profiles";
import { mergeDetection, type DetectionResult } from "../src/lib/detection";
import { migrateAnalysis, repositories, resetDatabaseConnection } from "../src/lib/persistence";
import { frontSet } from "@facelab/domain/testing/fixtures";

const point = (x: number, y: number, source: LandmarkSource, confidence = 1): LandmarkPoint => ({
  x,
  y,
  confidence,
  source,
});

const DETECTOR_IDS = ["nasion", "pronasale", "subnasale", "menton", "pupil.l", "pupil.r", "stomion"];

/** A detector run that places `ids` at a recognisable position (x = 500 + index, y = 600 + index). */
const detectionOf = (ids: string[] = DETECTOR_IDS): DetectionResult => ({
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
});

/** One point of every source, as the editor produces them. */
const workedSet = (): LandmarkSet => ({
  view: "front",
  points: {
    nasion: point(100, 110, "detected", 0.92),
    pronasale: point(201.5, 212.25, "adjusted", 0.92),
    subnasale: point(301, 312, "manual", 1),
    menton: point(401, 412, "template", 0.5),
    "my.point": point(71, 72, "custom", 1),
  },
  customDefs: [{ id: "my.point", name: "My point", group: "custom", createdAt: 5 }],
  detection: {
    provider: "mediapipe",
    model: "face_landmarker.task",
    at: 1,
    runtimeMs: 300,
    delegate: "CPU",
    requestedDelegate: "CPU",
  },
});

const freshDatabase = () => {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  (globalThis as unknown as { IDBKeyRange: typeof IDBKeyRange }).IDBKeyRange = IDBKeyRange;
  resetDatabaseConnection();
};
beforeEach(freshDatabase);

describe("removing a landmark", () => {
  it("takes the point away and writes down what it was and when", () => {
    const before = workedSet();
    const after = removeLandmarkFromSet(before, "nasion", 1234);
    expect(after.points.nasion).toBeUndefined();
    expect(after.removed).toEqual({ nasion: { at: 1234, point: point(100, 110, "detected", 0.92) } });
    expect(isRemoved(after, "nasion")).toBe(true);
    expect(isRemoved(after, "pronasale")).toBe(false);
  });

  it.each([
    ["detected", "nasion"],
    ["adjusted", "pronasale"],
    ["manual", "subnasale"],
    ["template", "menton"],
  ] as const)("records the removal of a %s point with its source, position and confidence intact", (source, id) => {
    const before = workedSet();
    const after = removeLandmarkFromSet(before, id, 7);
    expect(after.removed?.[id].point).toEqual(before.points[id]);
    expect(after.removed?.[id].point.source).toBe(source);
  });

  it("removes a custom landmark together with its definition and records nothing: no detector produces it", () => {
    const after = removeLandmarkFromSet(workedSet(), "my.point", 7);
    expect(after.points["my.point"]).toBeUndefined();
    expect(after.customDefs).toEqual([]);
    expect(after.removed).toBeUndefined();
  });

  it("does nothing for a landmark that has no point: there is nothing to remove, and nothing is recorded", () => {
    const before = workedSet();
    expect(removeLandmarkFromSet(before, "gonion.l", 7)).toBe(before);
  });

  it("does not modify the set it was given", () => {
    const before = workedSet();
    const copy = structuredClone(before);
    removeLandmarkFromSet(before, "nasion", 7);
    removeLandmarkFromSet(before, "my.point", 7);
    expect(before).toEqual(copy);
  });

  it("keeps everything else in the set: other points, definitions, detector provenance, pose", () => {
    const before = { ...workedSet(), pose: { yaw: 1, pitch: 2, roll: 3 } };
    const after = removeLandmarkFromSet(before, "nasion", 7);
    const { nasion: _gone, ...others } = before.points;
    expect(after.points).toEqual(others);
    expect(after.customDefs).toEqual(before.customDefs);
    expect(after.detection).toEqual(before.detection);
    expect(after.pose).toEqual(before.pose);
    expect(after.view).toBe("front");
  });

  it("lists removals oldest first", () => {
    let set = removeLandmarkFromSet(workedSet(), "subnasale", 30);
    set = removeLandmarkFromSet(set, "nasion", 10);
    set = removeLandmarkFromSet(set, "menton", 20);
    expect(removedIds(set)).toEqual(["nasion", "menton", "subnasale"]);
    expect(removedIds(null)).toEqual([]);
    expect(removedIds(workedSet())).toEqual([]);
  });

  it("never lists an id as removed and gives it a point at the same time", () => {
    let set = workedSet();
    for (const id of ["nasion", "pronasale", "subnasale"]) set = removeLandmarkFromSet(set, id, 1);
    set = placeLandmarkInSet(set, "nasion", point(1, 2, "manual"));
    set = restoreRemovedLandmark(set, "pronasale");
    for (const id of Object.keys(set.points)) expect(isRemoved(set, id), id).toBe(false);
    expect(removedIds(set)).toEqual(["subnasale"]);
  });
});

describe("ending a removal", () => {
  it("placing the landmark by hand ends it; the hand-placed point is what counts", () => {
    const removed = removeLandmarkFromSet(workedSet(), "nasion", 7);
    const placed = placeLandmarkInSet(removed, "nasion", point(9, 8, "manual"));
    expect(placed.points.nasion).toEqual(point(9, 8, "manual"));
    expect(placed.removed).toBeUndefined();
  });

  it("putting it back returns the point exactly as it was removed", () => {
    const before = workedSet();
    const restored = restoreRemovedLandmark(removeLandmarkFromSet(before, "pronasale", 7), "pronasale");
    expect(restored.points).toEqual(before.points);
    expect(restored.removed).toBeUndefined();
    expect(restored.points.pronasale.source).toBe("adjusted"); // not "detected", not "manual"
  });

  it("putting it back does not overwrite a point placed in the meantime", () => {
    const removed = removeLandmarkFromSet(workedSet(), "nasion", 7);
    // Storage could hold both if another build wrote the set; the newer point wins and the record goes.
    const both: LandmarkSet = { ...removed, points: { ...removed.points, nasion: point(9, 8, "manual") } };
    const restored = restoreRemovedLandmark(both, "nasion");
    expect(restored.points.nasion).toEqual(point(9, 8, "manual"));
    expect(restored.removed).toBeUndefined();
  });

  it("allowing detection forgets the removal and puts nothing back", () => {
    const removed = removeLandmarkFromSet(workedSet(), "nasion", 7);
    const allowed = forgetRemoval(removed, "nasion");
    expect(allowed.points.nasion).toBeUndefined();
    expect(allowed.removed).toBeUndefined();
    expect(forgetRemoval(allowed, "nasion")).toBe(allowed);
  });

  it("leaves other removals alone", () => {
    let set = removeLandmarkFromSet(workedSet(), "nasion", 1);
    set = removeLandmarkFromSet(set, "menton", 2);
    expect(removedIds(restoreRemovedLandmark(set, "nasion"))).toEqual(["menton"]);
    expect(removedIds(forgetRemoval(set, "menton"))).toEqual(["nasion"]);
    expect(removedIds(placeLandmarkInSet(set, "pupil.l", point(1, 1, "manual")))).toEqual(["nasion", "menton"]);
  });

  it("does nothing for a landmark that was not removed", () => {
    const set = workedSet();
    expect(restoreRemovedLandmark(set, "nasion")).toBe(set);
    expect(forgetRemoval(set, "nasion")).toBe(set);
  });

  it("stores no empty record: a set without removals has no `removed` field at all", () => {
    const set = restoreRemovedLandmark(removeLandmarkFromSet(workedSet(), "nasion", 7), "nasion");
    expect("removed" in set).toBe(false);
    expect(
      removalsBeside({ nasion: point(1, 1, "manual") }, { nasion: { at: 1, point: point(0, 0, "detected") } }),
    ).toBeUndefined();
    expect(removalsBeside({}, undefined)).toBeUndefined();
  });
});

describe("Detect after a removal", () => {
  it("does not put a removed detector point back — the reported defect", () => {
    const removed = removeLandmarkFromSet(workedSet(), "nasion", 7);
    const merge = mergeDetection("front", detectionOf(), removed);
    expect(merge.set.points.nasion).toBeUndefined();
    expect(merge.withheld).toEqual(["nasion"]);
    expect(merge.set.removed).toEqual(removed.removed);
  });

  it.each([
    ["adjusted", "pronasale"],
    ["manual", "subnasale"],
    ["template", "menton"],
  ] as const)("does not fill in a landmark whose %s point a person removed", (_source, id) => {
    const removed = removeLandmarkFromSet(workedSet(), id, 7);
    const merge = mergeDetection("front", detectionOf(), removed);
    expect(merge.set.points[id]).toBeUndefined();
    expect(merge.withheld).toEqual([id]);
  });

  it("still does everything else a run does: replaces the detector's points, adds new ones, keeps a person's", () => {
    const removed = removeLandmarkFromSet(workedSet(), "nasion", 7);
    const merge = mergeDetection("front", detectionOf(), removed);
    expect(merge.set.points.pronasale).toEqual(point(201.5, 212.25, "adjusted", 0.92));
    expect(merge.set.points.subnasale).toEqual(point(301, 312, "manual", 1));
    expect(merge.set.points["pupil.l"]).toMatchObject({ source: "detected", x: 504 });
    expect(merge.set.points.stomion).toMatchObject({ source: "detected" });
    expect(merge.set.points["my.point"]).toEqual(point(71, 72, "custom", 1));
    expect(merge.kept).toEqual({ manual: 1, adjusted: 1, custom: 1, other: 1, total: 4 });
  });

  it("stays removed through any number of runs", () => {
    let set = removeLandmarkFromSet(workedSet(), "nasion", 7);
    for (let run = 0; run < 5; run += 1) {
      const merge = mergeDetection("front", detectionOf(), set);
      expect(merge.withheld).toEqual(["nasion"]);
      set = merge.set;
    }
    expect(set.points.nasion).toBeUndefined();
    expect(set.removed?.nasion).toEqual({ at: 7, point: point(100, 110, "detected", 0.92) });
  });

  it("does not count a withheld landmark as one a kept point took precedence over", () => {
    const removed = removeLandmarkFromSet(workedSet(), "nasion", 7);
    const merge = mergeDetection("front", detectionOf(), removed);
    expect(merge.superseded.sort()).toEqual(["menton", "pronasale", "subnasale"]);
    expect(merge.superseded).not.toContain("nasion");
  });

  it("reports nothing withheld when the detector does not produce the removed landmark anyway", () => {
    const removed = removeLandmarkFromSet(workedSet(), "nasion", 7);
    const merge = mergeDetection("front", detectionOf(["pronasale", "menton"]), removed);
    expect(merge.withheld).toEqual([]);
    expect(merge.set.removed).toEqual(removed.removed);
  });

  it("is placed by the detector again after a person allowed detection for it", () => {
    const allowed = forgetRemoval(removeLandmarkFromSet(workedSet(), "nasion", 7), "nasion");
    const merge = mergeDetection("front", detectionOf(), allowed);
    expect(merge.set.points.nasion).toMatchObject({ x: 500, y: 600, source: "detected" });
    expect(merge.withheld).toEqual([]);
    expect(merge.set.removed).toBeUndefined();
  });

  it("is replaced by the detector after it was put back as a detector point, and kept after it was put back as a corrected one", () => {
    const detected = restoreRemovedLandmark(removeLandmarkFromSet(workedSet(), "nasion", 7), "nasion");
    expect(mergeDetection("front", detectionOf(), detected).set.points.nasion).toMatchObject({
      x: 500,
      source: "detected",
    });
    const corrected = restoreRemovedLandmark(removeLandmarkFromSet(workedSet(), "pronasale", 7), "pronasale");
    expect(mergeDetection("front", detectionOf(), corrected).set.points.pronasale).toEqual(
      point(201.5, 212.25, "adjusted", 0.92),
    );
  });

  it("keeps a landmark placed by hand after its removal, like any hand-placed point", () => {
    const placed = placeLandmarkInSet(removeLandmarkFromSet(workedSet(), "nasion", 7), "nasion", point(9, 8, "manual"));
    const merge = mergeDetection("front", detectionOf(), placed);
    expect(merge.set.points.nasion).toEqual(point(9, 8, "manual"));
    expect(merge.withheld).toEqual([]);
  });

  it("treats a set without the field — every set stored before removals were recorded — exactly as before", () => {
    const legacy = workedSet();
    delete legacy.points.nasion; // absent, and nobody is recorded to have removed it
    const merge = mergeDetection("front", detectionOf(), legacy);
    expect(merge.set.points.nasion).toMatchObject({ source: "detected" });
    expect(merge.withheld).toEqual([]);
    expect("removed" in merge.set).toBe(false);
  });

  it("drops a record for a landmark that has a point after all, instead of keeping both", () => {
    // A set written by another build could carry a record next to a hand-placed point.
    const inconsistent: LandmarkSet = {
      ...workedSet(),
      removed: { subnasale: { at: 1, point: point(0, 0, "detected") } },
    };
    const merge = mergeDetection("front", detectionOf(), inconsistent);
    expect(merge.set.points.subnasale).toEqual(point(301, 312, "manual", 1));
    expect(merge.set.removed).toBeUndefined();
  });

  it("does not modify the previous set", () => {
    const removed = removeLandmarkFromSet(workedSet(), "nasion", 7);
    const copy = structuredClone(removed);
    mergeDetection("front", detectionOf(), removed);
    expect(removed).toEqual(copy);
  });
});

describe("undo and redo around a removal", () => {
  /**
   * The editor keeps whole landmark sets in its history and writes whole sets back. This models its
   * three operations with the same values: an edit pushes the current set, undo and redo swap sets.
   */
  const history = (initial: LandmarkSet) => {
    let current = initial;
    const past: LandmarkSet[] = [];
    const future: LandmarkSet[] = [];
    return {
      get current() {
        return current;
      },
      apply(make: (set: LandmarkSet) => LandmarkSet) {
        const next = make(current);
        if (next === current) return;
        past.push(current);
        future.length = 0;
        current = next;
      },
      undo() {
        const previous = past.pop();
        if (!previous) return;
        future.unshift(current);
        current = previous;
      },
      redo() {
        const next = future.shift();
        if (!next) return;
        past.push(current);
        current = next;
      },
    };
  };

  it("undo brings the point back and the record goes with it; redo removes it again", () => {
    const editor = history(workedSet());
    editor.apply((set) => removeLandmarkFromSet(set, "nasion", 7));
    expect(isRemoved(editor.current, "nasion")).toBe(true);

    editor.undo();
    expect(editor.current).toEqual(workedSet());
    expect(isRemoved(editor.current, "nasion")).toBe(false);
    // The removal is undone, so the detector owns the point again and replaces it.
    expect(mergeDetection("front", detectionOf(), editor.current).set.points.nasion).toMatchObject({
      x: 500,
      source: "detected",
    });

    editor.redo();
    expect(editor.current.points.nasion).toBeUndefined();
    expect(mergeDetection("front", detectionOf(), editor.current).withheld).toEqual(["nasion"]);
  });

  it("undoing a Detect that came after the removal leaves the landmark removed", () => {
    const editor = history(workedSet());
    editor.apply((set) => removeLandmarkFromSet(set, "nasion", 7));
    const beforeRun = editor.current;
    editor.apply((set) => mergeDetection("front", detectionOf(), set).set);
    expect(editor.current.points["pupil.l"]).toBeDefined();
    editor.undo();
    expect(editor.current).toBe(beforeRun);
    expect(isRemoved(editor.current, "nasion")).toBe(true);
  });

  it("undoing a placement that ended a removal brings the removal back", () => {
    const editor = history(workedSet());
    editor.apply((set) => removeLandmarkFromSet(set, "nasion", 7));
    editor.apply((set) => placeLandmarkInSet(set, "nasion", point(9, 8, "manual")));
    expect(isRemoved(editor.current, "nasion")).toBe(false);
    editor.undo();
    expect(editor.current.points.nasion).toBeUndefined();
    expect(isRemoved(editor.current, "nasion")).toBe(true);
    editor.redo();
    expect(editor.current.points.nasion).toEqual(point(9, 8, "manual"));
  });

  it("undoing 'put back' and 'allow detection' restores the removal", () => {
    for (const end of [restoreRemovedLandmark, forgetRemoval]) {
      const editor = history(workedSet());
      editor.apply((set) => removeLandmarkFromSet(set, "pronasale", 7));
      editor.apply((set) => end(set, "pronasale"));
      editor.undo();
      expect(editor.current.removed?.pronasale.point).toEqual(point(201.5, 212.25, "adjusted", 0.92));
    }
  });

  it("removing the same landmark twice — remove, undo, remove — leaves one record", () => {
    const editor = history(workedSet());
    editor.apply((set) => removeLandmarkFromSet(set, "nasion", 7));
    editor.undo();
    editor.apply((set) => removeLandmarkFromSet(set, "nasion", 9));
    expect(editor.current.removed).toEqual({ nasion: { at: 9, point: point(100, 110, "detected", 0.92) } });
  });

  // ------------------------------------------------------------------ control of 2026-11-22
  // The question asked: can undo or redo bring back something that is out of date?

  it("offers no redo after a new edit: an undone removal is not applied again over a point that was moved since", () => {
    const editor = history(workedSet());
    editor.apply((set) => removeLandmarkFromSet(set, "nasion", 7));
    editor.undo();
    editor.apply((set) => placeLandmarkInSet(set, "nasion", point(150, 160, "adjusted", 0.92)));
    const moved = editor.current;
    editor.redo();
    expect(editor.current).toBe(moved);
    expect(editor.current.points.nasion).toEqual(point(150, 160, "adjusted", 0.92));
    expect("removed" in editor.current).toBe(false);
    // …and the moved point is a person's: the next run keeps it.
    expect(mergeDetection("front", detectionOf(), editor.current).set.points.nasion).toEqual(
      point(150, 160, "adjusted", 0.92),
    );
  });

  it("after 'put back', a move and two undos the removal is the recorded one — 'put back' returns the point of then, not the moved one", () => {
    const editor = history(workedSet());
    editor.apply((set) => removeLandmarkFromSet(set, "pronasale", 7));
    const removed = editor.current;
    editor.apply((set) => restoreRemovedLandmark(set, "pronasale"));
    editor.apply((set) => placeLandmarkInSet(set, "pronasale", point(900, 901, "adjusted", 0.92)));
    editor.undo();
    editor.undo();
    expect(editor.current).toBe(removed);
    expect(editor.current.removed?.pronasale).toEqual({ at: 7, point: point(201.5, 212.25, "adjusted", 0.92) });
    editor.apply((set) => restoreRemovedLandmark(set, "pronasale"));
    expect(editor.current).toEqual(workedSet());
  });

  it("a removal made, undone and made again after a move remembers the moved point — not the one of the first removal", () => {
    const editor = history(workedSet());
    editor.apply((set) => removeLandmarkFromSet(set, "nasion", 7));
    editor.undo();
    editor.apply((set) => placeLandmarkInSet(set, "nasion", point(150, 160, "adjusted", 0.92)));
    editor.apply((set) => removeLandmarkFromSet(set, "nasion", 11));
    expect(editor.current.removed).toEqual({ nasion: { at: 11, point: point(150, 160, "adjusted", 0.92) } });
    expect(restoreRemovedLandmark(editor.current, "nasion").points.nasion).toEqual(point(150, 160, "adjusted", 0.92));
  });

  it("in any order of operations: undo gives exactly the state before, redo exactly the state undone, and no state is changed after it was made", () => {
    // The history holds whole sets and hands the same objects back. If an operation changed a set it
    // was given — or a record or a point shared between two sets — undo would "restore" a state that
    // never was. 300 histories of 30 steps from a fixed seed; every state is compared with the text
    // it had when it was made.
    let seed = 20261122;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
    const IDS = ["nasion", "pronasale", "subnasale", "menton", "my.point", "pupil.l", "stomion"] as const;
    let clock = 100;
    const operations: ((set: LandmarkSet) => LandmarkSet)[] = [
      (set) => removeLandmarkFromSet(set, pick(IDS), (clock += 1)),
      (set) => removeLandmarkFromSet(set, pick(IDS), (clock += 1)),
      (set) => restoreRemovedLandmark(set, pick(IDS)),
      (set) => forgetRemoval(set, pick(IDS)),
      (set) =>
        placeLandmarkInSet(
          set,
          pick(IDS),
          point(Math.round(random() * 1000), Math.round(random() * 1000), pick(["manual", "adjusted"] as const)),
        ),
      (set) => mergeDetection("front", detectionOf(), set).set,
    ];
    let undone = 0;
    let redone = 0;
    let refused = 0;
    for (let run = 0; run < 300; run += 1) {
      const editor = history(workedSet());
      // What the history must show: the states in order, and where in them the editor stands.
      let timeline: { set: LandmarkSet; text: string }[] = [
        { set: editor.current, text: JSON.stringify(editor.current) },
      ];
      let cursor = 0;
      for (let step = 0; step < 30; step += 1) {
        const roll = random();
        if (roll < 0.25) {
          editor.undo();
          if (cursor > 0) {
            cursor -= 1;
            undone += 1;
          }
        } else if (roll < 0.4) {
          editor.redo();
          if (cursor < timeline.length - 1) {
            cursor += 1;
            redone += 1;
          } else {
            refused += 1;
          }
        } else {
          const before = editor.current;
          editor.apply(pick(operations));
          if (editor.current !== before) {
            timeline = [
              ...timeline.slice(0, cursor + 1),
              { set: editor.current, text: JSON.stringify(editor.current) },
            ];
            cursor += 1;
          }
        }
        expect(editor.current).toBe(timeline[cursor].set);
        // No landmark is placed and removed at once, in this state or in any state still in the history.
        for (const { set, text } of timeline) {
          expect(JSON.stringify(set)).toBe(text);
          for (const id of removedIds(set)) expect(set.points[id]).toBeUndefined();
        }
      }
    }
    // The run did go through what it is about.
    expect(undone).toBeGreaterThan(500);
    expect(redone).toBeGreaterThan(200);
    expect(refused).toBeGreaterThan(200);
  });
});

describe("a removal survives storage", () => {
  const analysisWith = (id: string, set: LandmarkSet): Analysis => {
    const analysis = emptyAnalysis(id, cloneProfile(BUILT_IN_PROFILES[0]));
    analysis.landmarkSets = { front: set };
    return analysis;
  };
  const removedSet = () => removeLandmarkFromSet(removeLandmarkFromSet(workedSet(), "nasion", 7), "pronasale", 8);

  it("through IndexedDB: after a reload Detect still leaves the landmark out", async () => {
    await repositories.analyses.save(analysisWith("removal-1", removedSet()));
    resetDatabaseConnection(); // a new page: nothing is shared with the writer but the database
    const stored = (await repositories.analyses.load("removal-1"))!.landmarkSets.front!;
    expect(stored).toEqual(removedSet());
    const merge = mergeDetection("front", detectionOf(), stored);
    expect(merge.withheld.sort()).toEqual(["nasion", "pronasale"]);
    expect(merge.set.points.nasion).toBeUndefined();
    expect(merge.set.points.pronasale).toBeUndefined();
  });

  it("through a second store-and-load of the set a run produced", async () => {
    const merged = mergeDetection("front", detectionOf(), removedSet()).set;
    await repositories.analyses.save(analysisWith("removal-2", merged));
    resetDatabaseConnection();
    const stored = (await repositories.analyses.load("removal-2"))!.landmarkSets.front!;
    expect(stored.removed).toEqual(removedSet().removed);
    expect(mergeDetection("front", detectionOf(), stored).set.points.nasion).toBeUndefined();
  });

  it("through the JSON form used by the unsaved-change journal", () => {
    const revived = migrateAnalysis(JSON.parse(JSON.stringify(analysisWith("removal-3", removedSet()))) as Analysis);
    expect(revived.landmarkSets.front).toEqual(removedSet());
  });

  it("through a backup: export, a fresh browser profile, import", async () => {
    await repositories.analyses.save(analysisWith("removal-4", removedSet()));
    const backup = await repositories.data.exportAll();
    // The file is JSON: what is in it is what a person would carry to another machine.
    const file = JSON.parse(JSON.stringify(backup)) as unknown;
    freshDatabase();
    const summary = await repositories.data.importAll(file);
    expect(summary.analyses).toBe(1);
    expect(summary.skipped).toEqual([]);
    const restored = (await repositories.analyses.load("removal-4"))!.landmarkSets.front!;
    expect(restored).toEqual(removedSet());
    expect(restored.removed?.pronasale.point.source).toBe("adjusted");
    expect(mergeDetection("front", detectionOf(), restored).withheld.sort()).toEqual(["nasion", "pronasale"]);
  });

  it("through a backup imported as a copy next to the original", async () => {
    await repositories.analyses.save(analysisWith("removal-5", removedSet()));
    const backup = JSON.parse(JSON.stringify(await repositories.data.exportAll())) as unknown;
    const summary = await repositories.data.importAll(backup, { onConflict: "copy" });
    expect(summary.analyses).toBe(1);
    const all = await repositories.analyses.list();
    expect(all).toHaveLength(2);
    for (const analysis of all) expect(analysis.landmarkSets.front?.removed).toEqual(removedSet().removed);
  });

  it("reads a record written before removals existed: nothing is removed, and nothing is invented", async () => {
    const legacy = analysisWith("removal-6", workedSet());
    await repositories.analyses.save(legacy);
    resetDatabaseConnection();
    const stored = (await repositories.analyses.load("removal-6"))!.landmarkSets.front!;
    expect("removed" in stored).toBe(false);
    expect(removedIds(stored)).toEqual([]);
  });

  // ------------------------------------------------------------------ control of 2026-11-22
  // The question asked: do a removal *and its end* survive export and import?

  const carried = async (id: string, set: LandmarkSet) => {
    await repositories.analyses.save(analysisWith(id, set));
    const file = JSON.parse(JSON.stringify(await repositories.data.exportAll())) as { analyses: Analysis[] };
    freshDatabase();
    const summary = await repositories.data.importAll(file);
    expect(summary.analyses).toBe(1);
    expect(summary.skipped).toEqual([]);
    return { file, imported: (await repositories.analyses.load(id))!.landmarkSets.front! };
  };

  it("a landmark put back before the export travels as a placed point: the file holds no trace of the removal", async () => {
    const putBack = restoreRemovedLandmark(restoreRemovedLandmark(removedSet(), "nasion"), "pronasale");
    expect(putBack).toEqual(workedSet());
    const { file, imported } = await carried("removal-7", putBack);
    expect("removed" in file.analyses[0].landmarkSets.front!).toBe(false);
    expect(imported).toEqual(workedSet());
    // Detect treats each by its source again: the detector's own point is replaced, the correction kept.
    const merge = mergeDetection("front", detectionOf(), imported);
    expect(merge.withheld).toEqual([]);
    expect(merge.set.points.nasion).toMatchObject({ x: 500, y: 600, source: "detected" });
    expect(merge.set.points.pronasale).toEqual(workedSet().points.pronasale);
  });

  it("a landmark removed before the export can be put back after the import — exactly the point that was removed", async () => {
    const { imported } = await carried("removal-8", removedSet());
    expect(removedIds(imported)).toEqual(["nasion", "pronasale"]);
    expect(restoreRemovedLandmark(restoreRemovedLandmark(imported, "nasion"), "pronasale")).toEqual(workedSet());
  });

  it("one landmark put back and one still removed travel as exactly that", async () => {
    const mixed = restoreRemovedLandmark(removedSet(), "nasion");
    const { imported } = await carried("removal-9", mixed);
    expect(imported).toEqual(mixed);
    expect(imported.points.nasion).toEqual(workedSet().points.nasion);
    expect(removedIds(imported)).toEqual(["pronasale"]);
    expect(mergeDetection("front", detectionOf(), imported).withheld).toEqual(["pronasale"]);
  });

  it("a removal ended by placing the landmark by hand, or by allowing detection, travels as ended", async () => {
    const placed = placeLandmarkInSet(removedSet(), "nasion", point(9, 8, "manual"));
    const allowed = forgetRemoval(placed, "pronasale");
    const { imported } = await carried("removal-10", allowed);
    expect("removed" in imported).toBe(false);
    expect(imported.points.nasion).toEqual(point(9, 8, "manual"));
    expect(imported.points.pronasale).toBeUndefined();
    const merge = mergeDetection("front", detectionOf(), imported);
    expect(merge.set.points.nasion).toEqual(point(9, 8, "manual")); // a hand-placed point stays
    expect(merge.set.points.pronasale).toMatchObject({ x: 501, source: "detected" }); // the detector may place it again
  });

  it("export, import and export again: the second file says about the set what the first did", async () => {
    const { file } = await carried("removal-11", removedSet());
    const again = JSON.parse(JSON.stringify(await repositories.data.exportAll())) as { analyses: Analysis[] };
    expect(again.analyses[0].landmarkSets).toEqual(file.analyses[0].landmarkSets);
  });

  it("a backup written before removals were recorded is imported as it always was: nothing removed, Detect fills and replaces", async () => {
    await repositories.analyses.save(analysisWith("removal-12", workedSet()));
    const file = JSON.parse(JSON.stringify(await repositories.data.exportAll())) as { analyses: Analysis[] };
    // Such a file has no `removed` anywhere — which is also what this build writes for a set without removals.
    expect(JSON.stringify(file.analyses[0].landmarkSets)).not.toContain("removed");
    freshDatabase();
    await repositories.data.importAll(file);
    const imported = (await repositories.analyses.load("removal-12"))!.landmarkSets.front!;
    expect(imported).toEqual(workedSet());
    const merge = mergeDetection("front", detectionOf(), imported);
    expect(merge.withheld).toEqual([]);
    expect(Object.keys(merge.set.points).sort()).toEqual(
      [...new Set([...Object.keys(workedSet().points), ...DETECTOR_IDS])].sort(),
    );
    // …and the first removal in such an analysis starts the record.
    expect(removeLandmarkFromSet(imported, "nasion", 7).removed).toEqual({
      nasion: { at: 7, point: point(100, 110, "detected", 0.92) },
    });
  });
});

describe("removal records that cannot be relied on", () => {
  const analysisWith = (id: string, set: unknown): Analysis => {
    const analysis = emptyAnalysis(id, cloneProfile(BUILT_IN_PROFILES[0]));
    analysis.landmarkSets = { front: set as LandmarkSet };
    return analysis;
  };
  const sound = () => removeLandmarkFromSet(workedSet(), "nasion", 7);

  it("are dropped when a record is read, entry by entry — the landmark is then simply not placed", () => {
    const record = sound().removed!.nasion;
    const damaged = {
      ...sound(),
      removed: {
        nasion: record, // sound
        glabella: { at: 3 }, // no point
        "pupil.l": { at: "yesterday", point: record.point },
        "pupil.r": { at: 4, point: { x: 1, y: Number.NaN, confidence: 1, source: "detected" } },
        stomion: { at: 4, point: { x: 1, y: 2, confidence: 1 } }, // no source
        "chelion.l": null,
        "chelion.r": "removed",
        subnasale: { at: 5, point: record.point }, // listed as removed although it has a point
      },
    };
    const read = migrateAnalysis(analysisWith("damaged-1", damaged)).landmarkSets.front!;
    expect(read.removed).toEqual({ nasion: record });
    expect(read.points).toEqual(sound().points); // nothing else was touched
    expect(read.customDefs).toEqual(sound().customDefs);
    // What the editor does with it afterwards cannot trip over a missing point.
    expect(removedIds(read)).toEqual(["nasion"]);
    expect(restoreRemovedLandmark(read, "nasion").points.nasion).toEqual(record.point);
    expect(mergeDetection("front", detectionOf(), read).withheld).toEqual(["nasion"]);
  });

  it.each([
    ["a list", []],
    ["a string", "nasion"],
    ["null", null],
    ["a number", 3],
    ["an empty object", {}],
    ["only damaged entries", { nasion: { at: 1 } }],
  ])("leave no `removed` behind when it is %s", (_name, removed) => {
    const read = migrateAnalysis(analysisWith("damaged-2", { ...workedSet(), removed })).landmarkSets.front!;
    expect("removed" in read).toBe(false);
    expect(read.points).toEqual(workedSet().points);
    expect(isRemoved(read, "nasion")).toBe(false);
  });

  it("leave a sound record exactly as it is: reading twice changes nothing", () => {
    const analysis = analysisWith("sound-1", sound());
    const once = migrateAnalysis(analysis);
    expect(once.landmarkSets).toBe(analysis.landmarkSets); // not even copied
    expect(migrateAnalysis(once).landmarkSets.front).toEqual(sound());
  });

  it("do not stop a backup with one such record from being imported", async () => {
    await repositories.analyses.save(analysisWith("damaged-3", sound()));
    const backup = JSON.parse(JSON.stringify(await repositories.data.exportAll())) as {
      analyses: { landmarkSets: { front: { removed: Record<string, unknown> } } }[];
    };
    backup.analyses[0].landmarkSets.front.removed.glabella = { at: 1, point: "nowhere" };
    freshDatabase();
    const summary = await repositories.data.importAll(backup);
    expect(summary.analyses).toBe(1);
    const restored = (await repositories.analyses.load("damaged-3"))!.landmarkSets.front!;
    expect(Object.keys(restored.removed ?? {})).toEqual(["nasion"]);
  });
});

describe("removing and placing through the store", () => {
  /** A page: the store loaded afresh over this test's database and an empty localStorage. */
  const openStore = async () => {
    vi.resetModules();
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      get length() {
        return data.size;
      },
      key: (index: number) => [...data.keys()][index] ?? null,
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key),
      clear: () => data.clear(),
    });
    const [{ useAnalysisStore }, persistence] = await Promise.all([
      import("../src/store/analysis"),
      import("../src/lib/persistence"),
    ]);
    const store = () => useAnalysisStore.getState();
    await store().hydrate();
    const id = await store().createAnalysis({ name: "removal through the store" });
    await store().openAnalysis(id);
    store().setLandmarkSet("front", workedSet());
    await store().save();
    return {
      store,
      id,
      stored: async () => (await persistence.repositories.analyses.load(id))!.landmarkSets.front!,
      front: () => store().active!.landmarkSets.front!,
    };
  };

  afterEach(() => vi.unstubAllGlobals());

  it("removeLandmark records the removal with the point as it was, and the record is what gets stored", async () => {
    const page = await openStore();
    page.store().removeLandmark("front", "pronasale");

    expect(page.front().points.pronasale).toBeUndefined();
    expect(page.front().removed?.pronasale.point).toEqual(workedSet().points.pronasale);
    expect(Object.keys(page.front().points).sort()).toEqual(["menton", "my.point", "nasion", "subnasale"]);
    expect(page.store().dirty).toBe(true);

    await page.store().save();
    const stored = await page.stored();
    expect(stored.removed?.pronasale.point).toEqual(workedSet().points.pronasale);
    expect(stored.points.pronasale).toBeUndefined();
    // …and a detector run on what is stored leaves it out.
    expect(mergeDetection("front", detectionOf(), stored).withheld).toEqual(["pronasale"]);
  });

  it("removeLandmark on a custom landmark deletes point and definition and records nothing", async () => {
    const page = await openStore();
    page.store().removeLandmark("front", "my.point");
    expect(page.front().points["my.point"]).toBeUndefined();
    expect(page.front().customDefs).toEqual([]);
    expect("removed" in page.front()).toBe(false);
  });

  it("removeLandmark on a landmark that has no point changes nothing", async () => {
    const page = await openStore();
    const before = page.front();
    page.store().removeLandmark("front", "glabella");
    expect(page.front()).toEqual(before);
    expect("removed" in page.front()).toBe(false);
  });

  it("moveLandmark on a removed landmark places it and ends the removal", async () => {
    const page = await openStore();
    page.store().removeLandmark("front", "nasion");
    page.store().removeLandmark("front", "pronasale");
    page.store().moveLandmark("front", "nasion", { x: 150, y: 160, source: "manual" });

    expect(page.front().points.nasion).toEqual({ x: 150, y: 160, z: undefined, confidence: 1, source: "manual" });
    expect(Object.keys(page.front().removed ?? {})).toEqual(["pronasale"]); // the other removal is untouched
    await page.store().save();
    const stored = await page.stored();
    expect(stored.points.nasion).toMatchObject({ x: 150, y: 160, source: "manual" });
    expect(Object.keys(stored.removed ?? {})).toEqual(["pronasale"]);
    // A person's point: the next run keeps it where it is.
    const merge = mergeDetection("front", detectionOf(), stored);
    expect(merge.set.points.nasion).toMatchObject({ x: 150, y: 160, source: "manual" });
    expect(merge.withheld).toEqual(["pronasale"]);
  });

  it("moveLandmark on a placed landmark moves it and leaves the removals of others alone", async () => {
    const page = await openStore();
    page.store().removeLandmark("front", "pronasale");
    page.store().moveLandmark("front", "nasion", { x: 111, y: 112, source: "adjusted" });
    expect(page.front().points.nasion).toMatchObject({ x: 111, y: 112, source: "adjusted", confidence: 0.92 });
    expect(Object.keys(page.front().removed ?? {})).toEqual(["pronasale"]);
  });

  it("keeps the removal through leaving the analysis and opening it again from storage", async () => {
    const page = await openStore();
    page.store().removeLandmark("front", "nasion");
    await page.store().save();
    page.store().closeAnalysis();
    await page.store().openAnalysis(page.id);
    expect(removedIds(page.front())).toEqual(["nasion"]);
    expect(page.front().points.nasion).toBeUndefined();
  });
});

describe("a removal record changes no measurement and no score", () => {
  const profile = () => cloneProfile(BUILT_IN_PROFILES[0]);
  const withFront = (set: LandmarkSet): Analysis => {
    const analysis = emptyAnalysis("scores", profile());
    analysis.images = [
      {
        id: "image-front",
        blobId: "blob-front",
        role: "front",
        width: 1000,
        height: 1200,
        mimeType: "image/jpeg",
        sizeBytes: 1,
        addedAt: 1,
        transform: { rotation: 0 },
      },
    ];
    analysis.landmarkSets = { front: set };
    return analysis;
  };
  const complete = (): LandmarkSet => frontSet();
  /** Everything a computation produces except the moment it was made. */
  const scoresOf = (analysis: Analysis) => {
    const computation = computeAnalysis(analysis);
    return { scores: { ...computation.scores, generatedAt: 0 }, results: computation.resultsByView };
  };

  it("a removed landmark counts exactly like one that was never placed", () => {
    const removed = removeLandmarkFromSet(complete(), "exocanthion.l", 7);
    const { "exocanthion.l": _gone, ...others } = complete().points;
    const neverPlaced: LandmarkSet = { view: "front", points: others, customDefs: [] };
    expect(scoresOf(withFront(removed))).toEqual(scoresOf(withFront(neverPlaced)));
    // …and it is a real difference to the complete set: the test would be empty otherwise.
    expect(scoresOf(withFront(removed)).scores.raw).not.toBe(scoresOf(withFront(complete())).scores.raw);
  });

  it("the remembered point is not used: its coordinates do not reach any metric", () => {
    const removed = removeLandmarkFromSet(complete(), "exocanthion.l", 7);
    const moved: LandmarkSet = {
      ...removed,
      removed: { "exocanthion.l": { at: 7, point: point(1, 1, "detected", 0.1) } },
    };
    expect(scoresOf(withFront(moved))).toEqual(scoresOf(withFront(removed)));
  });

  it("putting the landmark back restores every score exactly", () => {
    const before = scoresOf(withFront(complete()));
    const after = scoresOf(
      withFront(restoreRemovedLandmark(removeLandmarkFromSet(complete(), "exocanthion.l", 7), "exocanthion.l")),
    );
    expect(after).toEqual(before);
  });
});

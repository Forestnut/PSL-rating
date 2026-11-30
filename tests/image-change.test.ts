/**
 * What belongs to one photograph.
 *
 * The rule is the whole safety property of replacing a photograph: a landmark on a different face
 * would silently move every metric that uses it, so nothing measured on the old photograph may
 * survive. It is one function (`src/lib/imageChange.ts`) used by both the dialog that asks for
 * permission and the store that carries the change out — these cases pin down what it decides, and
 * the store tests (`image-management.test.ts`) prove the decision is acted on.
 */
import { describe, expect, it } from "vitest";
import { imageChangeImpact, impactSummary, interpretationsOfView, viewLabel } from "../src/lib/imageChange";
import { emptyAnalysis } from "../src/domain/analysis/types";
import { BUILT_IN_PROFILES } from "../src/domain/scoring/profiles";
import type { Analysis } from "../src/domain/analysis/types";

const analysis = (mutate: (draft: Analysis) => void): Analysis => {
  const draft = emptyAnalysis("analysis-1", BUILT_IN_PROFILES[0]);
  mutate(draft);
  return draft;
};

const front = (draft: Analysis) => {
  draft.landmarkSets.front = {
    view: "front",
    points: {
      nasion: { x: 1, y: 1, confidence: 1, source: "manual" },
      menton: { x: 1, y: 2, confidence: 1, source: "manual" },
    },
    customDefs: [],
  };
  draft.landmarkSets.side = {
    view: "side",
    points: { tragion: { x: 1, y: 1, confidence: 1, source: "manual" } },
    customDefs: [],
  };
};

const measurement = (id: string, landmarkIds: string[], secondaryIds?: string[]) => ({
  id,
  name: id,
  kind: "distance" as const,
  landmarkIds,
  secondaryIds,
  view: "front" as const,
  visible: true,
  createdAt: 1,
  updatedAt: 1,
});

describe("what a new photograph takes with it", () => {
  it("counts the landmarks of the view it replaces", () => {
    const impact = imageChangeImpact(analysis(front), "front");
    expect(impact.landmarks).toBe(2);
  });

  it("takes a measurement that uses even one landmark of the view", () => {
    const impact = imageChangeImpact(
      analysis((draft) => {
        front(draft);
        draft.measurements = [measurement("mixed", ["nasion", "tragion"]), measurement("profile-only", ["tragion"])];
      }),
      "front"
    );
    expect(impact.droppedMeasurements.map((entry) => entry.id)).toEqual(["mixed"]);
    expect(impact.keptMeasurements.map((entry) => entry.id)).toEqual(["profile-only"]);
  });

  it("takes a measurement that names a landmark of the view as its second group", () => {
    const impact = imageChangeImpact(
      analysis((draft) => {
        front(draft);
        draft.measurements = [measurement("ratio", ["tragion"], ["menton"])];
      }),
      "front"
    );
    expect(impact.droppedMeasurements).toHaveLength(1);
  });

  it("leaves a measurement with no landmarks of the view, even where it claims to belong to it", () => {
    const impact = imageChangeImpact(
      analysis((draft) => {
        front(draft);
        draft.measurements = [measurement("not-placed", ["gonion"])];
      }),
      "front"
    );
    expect(impact.keptMeasurements.map((entry) => entry.id)).toEqual(["not-placed"]);
  });

  it("takes the interpretations about the view and about its landmarks, and no others", () => {
    const withInterpretations = analysis((draft) => {
      front(draft);
      draft.interpretations = {
        overall: { targetId: "overall", text: "", model: "m", provider: "p", at: 1, durationMs: 1 },
        nasion: { targetId: "nasion", text: "", model: "m", provider: "p", at: 1, durationMs: 1 },
        tragion: { targetId: "tragion", text: "", model: "m", provider: "p", at: 1, durationMs: 1 },
      };
    });
    expect(interpretationsOfView(withInterpretations, "front").sort()).toEqual(["nasion"]);
    expect(imageChangeImpact(withInterpretations, "front").interpretations).toBe(1);
  });

  it("is empty for a view with nothing measured", () => {
    const impact = imageChangeImpact(analysis(() => undefined), "side");
    expect(impact).toEqual({ landmarks: 0, interpretations: 0, droppedMeasurements: [], keptMeasurements: [] });
    expect(impactSummary({ landmarks: 0, dropped: 0, interpretations: 0 })).toBe("");
  });

  it("says what will go in one clause a person can act on", () => {
    expect(impactSummary({ landmarks: 3, dropped: 1, interpretations: 2 })).toBe(
      "3 landmarks, 1 line measurement, 2 AI interpretations"
    );
    expect(impactSummary({ landmarks: 1, dropped: 0, interpretations: 0 })).toBe("1 landmark");
    expect(impactSummary({ landmarks: 0, dropped: 1, interpretations: 0 })).toBe("1 line measurement");
  });

  it("names views the way the rest of the interface does", () => {
    expect(viewLabel("front")).toBe("front view");
    expect(viewLabel("side")).toBe("profile view");
    expect(viewLabel("threeQuarter")).toBe("three-quarter view");
  });
});

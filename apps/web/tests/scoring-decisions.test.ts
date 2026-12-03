/**
 * The numbers of `docs/design/scoring-decisions.md`.
 *
 * That document describes rules that are **not built** — what `penalize` should do about a missing
 * photograph (D2), what confidence a corrected landmark should carry (D5), how coverage should be
 * reported instead of the 80 % "partial" label — and quotes what each variant would do to a score.
 * This file is where those figures come from, so the document cannot drift from the engine: a
 * figure that stops being true fails here.
 *
 * Nothing in this file changes a score. The variants are computed in `scoring-variants.ts`, outside
 * the engine, and the first block shows that the same computation reproduces the engine as it is.
 */
import { describe, expect, it } from "vitest";
import { computeAnalysis } from "@facelab/domain/analysis/compute";
import { LANDMARK_CATALOG } from "@facelab/domain/landmarks/catalog";
import type { ViewType } from "@facelab/domain/landmarks/types";
import { ALL_METRICS } from "@facelab/domain/metrics/registry";
import { describeCoverage } from "@facelab/domain/scoring/describe";
import { PARTIAL_MODEL_THRESHOLD } from "@facelab/domain/scoring/types";
import { mapMeshToLandmarks } from "../src/lib/detection";
import {
  EXEMPT_MISSING_PHOTOGRAPH,
  PENALIZE_MISSING_PHOTOGRAPH,
  PHOTO_SETS,
  TODAY,
  absentScoredAt,
  asDetected,
  basisOf,
  buildAnalysis,
  correctedConfidence,
  detectorConfidence,
  penalize,
  reaggregate,
  withCorrections,
  withUniformConfidence,
  type CaseOptions,
  type ConfidenceRule,
  type Corrected,
  type Face,
  type PhotoSet,
  type Rule,
} from "@facelab/domain/testing/scoring-variants";

const PROFILES = ["psl", "proportion", "angularity-focus"] as const;
const FACES: Face[] = ["ideal", "uneven"];

/** The displayed score of a case under a rule. */
const shown = (face: Face, photos: PhotoSet, options: CaseOptions, rule: Rule): number | null => {
  const analysis = buildAnalysis(face, photos, options);
  return reaggregate(analysis, computeAnalysis(analysis), rule).display;
};

const engine = (face: Face, photos: PhotoSet, options: CaseOptions = {}) =>
  computeAnalysis(buildAnalysis(face, photos, options)).scores;

describe("the second aggregation is the engine's", () => {
  it("reproduces every layer, pillar, region and overall score of the engine as it is", () => {
    let compared = 0;
    for (const profile of PROFILES) {
      for (const policy of [undefined, penalize(40), penalize(0)]) {
        for (const face of FACES) {
          for (const photos of PHOTO_SETS) {
            for (const extra of [{}, { unmarked: ["side" as ViewType] }, { rated: { count: 9, value: 70 } }]) {
              if (extra.unmarked && photos.includes("side")) continue;
              const analysis = buildAnalysis(face, photos, { profile, policy, ...extra });
              const computation = computeAnalysis(analysis);
              const again = reaggregate(analysis, computation, TODAY);
              const report = computation.scores;
              expect(again.raw).toBeCloseTo(report.raw as number, 9);
              expect(again.display).toBe(report.display);
              for (const layer of ["pillars", "regions"] as const) {
                if (report.layerScores[layer] === null) expect(again.layers[layer]).toBeNull();
                else expect(again.layers[layer]).toBeCloseTo(report.layerScores[layer] as number, 9);
              }
              report.pillars.forEach((pillar, index) => {
                if (pillar.score === null) expect(again.pillars[index].score).toBeNull();
                else expect(again.pillars[index].score).toBeCloseTo(pillar.score, 9);
              });
              report.regions.forEach((region, index) => {
                if (region.score === null) expect(again.regions[index].score).toBeNull();
                else expect(again.regions[index].score).toBeCloseTo(region.score, 9);
              });
              compared += 1;
            }
          }
        }
      }
    }
    expect(compared).toBe(3 * 3 * 2 * (4 + 2 + 4));
  });

  it("the faces are the fixtures of the scoring design: 9.35 with a front photograph, 8.07 with a side one added", () => {
    expect(engine("ideal", "front").display).toBe(9.35);
    expect(engine("ideal", "front+side").display).toBe(8.07);
    expect(engine("uneven", "front").display).toBe(9);
    expect(engine("uneven", "front+side").display).toBe(7.64);
  });

  it("the scores of both faces are spread out, so a change of weights has something to move", () => {
    for (const face of FACES) {
      const scores = computeAnalysis(buildAnalysis(face, "front+threeQuarter+side")).scoringResults.flatMap((result) =>
        result.score === null ? [] : [result.score],
      );
      expect(scores.length).toBe(90);
      expect(scores.filter((score) => score < 50).length).toBeGreaterThanOrEqual(25);
      expect(scores.filter((score) => score > 99.5).length).toBeGreaterThanOrEqual(50);
    }
  });
});

describe("a three-quarter photograph beside a front one", () => {
  it("no metric has the three-quarter view as its own: 44 can be read from it, all of them front metrics", () => {
    const byViews = new Map<string, number>();
    for (const def of ALL_METRICS) byViews.set(def.views.join("+"), (byViews.get(def.views.join("+")) ?? 0) + 1);
    expect(Object.fromEntries(byViews)).toEqual({ "front+threeQuarter": 44, front: 17, side: 30 });
  });

  it("so it changes no score, no coverage and no missing input — under any profile and policy tested", () => {
    for (const profile of PROFILES) {
      for (const policy of [undefined, penalize(40), penalize(0)]) {
        for (const face of FACES) {
          for (const [without, withIt] of [
            ["front", "front+threeQuarter"],
            ["front+side", "front+threeQuarter+side"],
          ] as [PhotoSet, PhotoSet][]) {
            const a = engine(face, without, { profile, policy });
            const b = engine(face, withIt, { profile, policy });
            expect(b.raw).toBe(a.raw);
            expect(b.coverage).toBe(a.coverage);
            expect(b.photoCoverage).toBe(a.photoCoverage);
            expect(b.missing.length).toBe(a.missing.length);
          }
        }
      }
    }
  });
});

describe("D2 — `penalize` and a photograph that was never added", () => {
  const variants = (face: Face, photos: PhotoSet, options: CaseOptions) => ({
    today: shown(face, photos, options, TODAY),
    exempt: shown(face, photos, options, EXEMPT_MISSING_PHOTOGRAPH),
    penalised: shown(face, photos, options, PENALIZE_MISSING_PHOTOGRAPH),
  });

  it("PSL, penalty 40: the three variants on the four sets of photographs", () => {
    const options = { policy: penalize(40) };
    expect(variants("ideal", "front", options)).toEqual({ today: 7.66, exempt: 7.92, penalised: 7.14 });
    expect(variants("ideal", "front+threeQuarter", options)).toEqual({ today: 7.66, exempt: 7.92, penalised: 7.14 });
    expect(variants("ideal", "front+side", options)).toEqual({ today: 7.07, exempt: 7.07, penalised: 7.07 });
    expect(variants("ideal", "front+threeQuarter+side", options)).toEqual({
      today: 7.07,
      exempt: 7.07,
      penalised: 7.07,
    });
    expect(variants("uneven", "front", options)).toEqual({ today: 7.47, exempt: 7.7, penalised: 6.94 });
    expect(variants("uneven", "front+side", options)).toEqual({ today: 6.78, exempt: 6.78, penalised: 6.78 });
  });

  it("PSL, penalty 0: the same, with the penalty at the bottom of the scale", () => {
    const options = { policy: penalize(0) };
    expect(variants("ideal", "front", options)).toEqual({ today: 6.45, exempt: 6.88, penalised: 5.52 });
    expect(variants("ideal", "front+side", options)).toEqual({ today: 6.15, exempt: 6.15, penalised: 6.15 });
    expect(variants("uneven", "front", options)).toEqual({ today: 6.25, exempt: 6.67, penalised: 5.32 });
    expect(variants("uneven", "front+side", options)).toEqual({ today: 5.85, exempt: 5.85, penalised: 5.85 });
  });

  it("where today's rule is inconsistent: the two layers of one profile treat the same absent input differently", () => {
    const analysis = buildAnalysis("ideal", "front", { policy: penalize(40) });
    const computation = computeAnalysis(analysis);
    const today = reaggregate(analysis, computation, TODAY);
    const exempt = reaggregate(analysis, computation, EXEMPT_MISSING_PHOTOGRAPH);
    const penalised = reaggregate(analysis, computation, PENALIZE_MISSING_PHOTOGRAPH);
    // Today's pillar layer is the exempting one, today's region layer the penalising one.
    expect(today.layers.pillars).toBeCloseTo(exempt.layers.pillars as number, 9);
    expect(today.layers.regions).toBeCloseTo(penalised.layers.regions as number, 9);
    expect([today.layers.pillars, today.layers.regions].map((value) => (value as number).toFixed(2))).toEqual([
      "83.02",
      "69.20",
    ]);
    expect([exempt.layers.regions, penalised.layers.pillars].map((value) => (value as number).toFixed(2))).toEqual([
      "73.61",
      "66.44",
    ]);
    // 30 inputs wait for a side photograph; the "Side harmony" pillar has nothing else.
    expect(computation.scores.missing.filter((input) => input.state === "no-view").length).toBe(30);
    expect(today.pillars.find((pillar) => pillar.id === "harmony.side")?.score).toBeNull();
    expect(penalised.pillars.find((pillar) => pillar.id === "harmony.side")?.score).toBeCloseTo(40, 9);
  });

  it("a profile without regions does not penalise a missing photograph at all today", () => {
    for (const [profile, renormalized, penalised40, penalised0] of [
      ["proportion", 91.7, 72, 56.4],
      ["angularity-focus", 91.3, 63.9, 42.5],
    ] as const) {
      expect(engine("ideal", "front", { profile }).display).toBe(renormalized);
      const forty = variants("ideal", "front", { profile, policy: penalize(40) });
      const zero = variants("ideal", "front", { profile, policy: penalize(0) });
      expect(forty.exempt).toBe(forty.today);
      expect(zero.exempt).toBe(zero.today);
      expect(forty.penalised).toBe(penalised40);
      expect(zero.penalised).toBe(penalised0);
    }
    // Proportion asks for no features, so with every front landmark placed nothing is absent in a
    // pillar that has a photograph: `penalize` gives exactly the score `renormalize` gives.
    expect(variants("ideal", "front", { profile: "proportion", policy: penalize(40) }).today).toBe(91.7);
    expect(variants("ideal", "front", { profile: "proportion", policy: penalize(0) }).today).toBe(91.7);
    // Angularity focus asks for four features; unrated, they are penalised — the 30 side inputs are not.
    expect(variants("ideal", "front", { profile: "angularity-focus", policy: penalize(40) }).today).toBe(88.4);
    expect(variants("ideal", "front", { profile: "angularity-focus", policy: penalize(0) }).today).toBe(86.1);
  });

  it("a side photograph that was added and not marked: free today, penalised under either consistent rule", () => {
    const options = { policy: penalize(40), unmarked: ["side" as ViewType] };
    expect(variants("ideal", "front", options)).toEqual({ today: 7.66, exempt: 7.14, penalised: 7.14 });
    const analysis = buildAnalysis("ideal", "front", options);
    const missing = computeAnalysis(analysis).scores.missing;
    expect(missing.filter((input) => input.state === "no-view").length).toBe(0);
    expect(missing.filter((input) => input.state === "missing-landmark").length).toBe(30);
  });

  it("no variant touches a score under `renormalize`, the policy of every built-in profile", () => {
    for (const profile of PROFILES) {
      for (const face of FACES) {
        for (const photos of PHOTO_SETS) {
          const all = variants(face, photos, { profile });
          expect(all.exempt).toBe(all.today);
          expect(all.penalised).toBe(all.today);
        }
      }
    }
  });
});

describe("D5 — the confidence of a landmark a person corrected", () => {
  it("the detector's confidence is a table by landmark group and view, the same for every photograph", () => {
    // A mesh with every vertex somewhere else: the confidence does not depend on where.
    for (const spread of [0.31, 0.77]) {
      const mesh = Array.from({ length: 478 }, (_, index) => ({
        x: ((index * spread) % 1) * 0.9 + 0.05,
        y: ((index * 0.37 * spread) % 1) * 0.9 + 0.05,
        z: 0,
      }));
      for (const view of ["front", "threeQuarter", "side"] as ViewType[]) {
        const { points } = mapMeshToLandmarks(mesh, 1000, 1200, view);
        expect(Object.keys(points).length).toBeGreaterThan(40);
        for (const [id, point] of Object.entries(points))
          expect({ id, view, confidence: point.confidence }).toEqual({
            id,
            view,
            confidence: detectorConfidence(id, view),
          });
      }
    }
    expect(detectorConfidence("menton", "front")).toBe(0.92);
    expect(detectorConfidence("trichion", "front")).toBe(0.7);
    expect(detectorConfidence("menton", "threeQuarter")).toBeCloseTo(0.874, 12);
    expect(detectorConfidence("tragion.l", "side")).toBe(0.6);
    expect(detectorConfidence("pupil.l", "side")).toBe(0.45);
    // The flag that would mark a landmark as not observable on a profile is declared and set nowhere.
    expect(LANDMARK_CATALOG.filter((def) => def.hiddenInProfile).length).toBe(0);
  });

  it("`hiddenInProfile`: what setting it would and would not reach (docs/archive/audit.md, 2026-11-26)", () => {
    // The flag is read in one place: under the side role it lowers a mesh landmark's confidence to
    // 0.45, next to the same rule for the eye and brow groups. These are the facts the conclusion
    // in the audit rests on; a catalogue or registry that changes them fails here.
    const sideMetrics = ALL_METRICS.filter((metric) => metric.views[0] === "side");
    expect(sideMetrics.length).toBe(30);
    const read = new Set(sideMetrics.flatMap((metric) => [...metric.sources]));
    const withMesh = LANDMARK_CATALOG.filter((def) => def.mesh);
    expect(withMesh.length).toBe(45);

    // 1. The discount that exists (eye and brow, 16 landmarks) reaches no side metric: none reads one.
    const eyeAndBrow = withMesh.filter((def) => def.group === "eye" || def.group === "brow");
    expect(eyeAndBrow.length).toBe(16);
    expect(eyeAndBrow.filter((def) => read.has(def.id))).toEqual([]);

    // 2. Fourteen paired mesh landmarks keep 0.92 under the side role — on a profile one of each
    //    pair is behind the face. A side metric reads two of them, the gonion pair, and takes the
    //    left one when it is there.
    const pairedAtFull = withMesh.filter(
      (def) => def.side !== "midline" && !["eye", "brow", "ear"].includes(def.group),
    );
    expect(pairedAtFull.map((def) => def.id).sort()).toEqual(
      [
        "alare.l",
        "alare.r",
        "chelion.l",
        "chelion.r",
        "gonion.l",
        "gonion.r",
        "jaw.mid.l",
        "jaw.mid.r",
        "malar.l",
        "malar.r",
        "subalare.l",
        "subalare.r",
        "zygion.l",
        "zygion.r",
      ].sort(),
    );
    for (const def of pairedAtFull) expect(detectorConfidence(def.id, "side")).toBe(0.92);
    expect(
      pairedAtFull
        .filter((def) => read.has(def.id))
        .map((def) => def.id)
        .sort(),
    ).toEqual(["gonion.l", "gonion.r"]);

    // 3. So the flag would change a score only where it were set on a landmark a side metric reads:
    //    the gonion pair, the ear (already 0.6) or one of the ten midline points.
    const meshReadBySide = withMesh.filter((def) => read.has(def.id));
    expect(meshReadBySide.filter((def) => def.side === "midline").length).toBe(10);
    expect(
      meshReadBySide
        .filter((def) => def.side !== "midline")
        .map((def) => def.id)
        .sort(),
    ).toEqual(["gonion.l", "gonion.r", "tragion.l", "tragion.r"]);

    // 4. The mapping writes every mesh landmark onto a picture given the side role, whatever views
    //    the catalogue lists for it: 29 of the 45 do not list the side view.
    expect(withMesh.filter((def) => !def.views.includes("side")).length).toBe(29);
    const mesh = Array.from({ length: 478 }, (_, index) => ({
      x: ((index * 0.31) % 1) * 0.9 + 0.05,
      y: ((index * 0.11) % 1) * 0.9 + 0.05,
      z: 0,
    }));
    const { points } = mapMeshToLandmarks(mesh, 1000, 1200, "side");
    expect(
      withMesh.filter((def) => !def.views.includes("side")).every((def) => points[def.id]?.source === "detected"),
    ).toBe(true);

    // 5. What "not observable on a profile" is done with instead: six landmarks have no mesh
    //    vertices and are placed by hand.
    expect(
      LANDMARK_CATALOG.filter((def) => def.manualOnly)
        .map((def) => def.id)
        .sort(),
    ).toEqual(["cervicale", "cheekbone.side", "condylion", "forehead.side", "orbitale", "submental"]);
    expect(LANDMARK_CATALOG.filter((def) => def.manualOnly && def.mesh)).toEqual([]);
  });

  it("what a confidence does: it scales the weight of a metric, never its score", () => {
    for (const [confidence, reliability, weight] of [
      [1, 1, 1],
      [0.92, 0.94, 0.961],
      [0.7, 0.775, 0.85375],
      [0.6, 0.7, 0.805],
      [0.45, 0.5875, 0.731875],
    ]) {
      expect(0.25 + 0.75 * confidence).toBeCloseTo(reliability, 12);
      expect(0.35 + 0.65 * (0.25 + 0.75 * confidence)).toBeCloseTo(weight, 12);
    }
    // In the engine: the chin height ratio with every landmark at 0.92, and at 0.45.
    const at = (confidence: number) => {
      const report = engine("ideal", "front", { landmarks: withUniformConfidence(confidence) });
      return report.pillars.flatMap((pillar) => pillar.contributions).filter((c) => c.kind === "metric" && c.present);
    };
    const high = at(0.92);
    const low = at(0.45);
    expect(high.length).toBe(low.length);
    high.forEach((contribution, index) => {
      expect(low[index].id).toBe(contribution.id);
      expect(low[index].score).toBe(contribution.score);
      expect(contribution.reliability).toBeCloseTo(0.94, 12);
      expect(low[index].reliability).toBeCloseTo(0.5875, 12);
      expect(low[index].weight / contribution.weight).toBeCloseTo(0.731875 / 0.961, 12);
    });
  });

  it("the same confidence on every input cancels out: only differences between inputs move a score", () => {
    for (const face of FACES) {
      const scores = [0.3, 0.45, 0.7, 0.92, 1].map(
        (confidence) => engine(face, "front", { landmarks: withUniformConfidence(confidence) }).raw as number,
      );
      for (const score of scores) expect(score).toBeCloseTo(scores[0], 9);
    }
    // With a side photograph the hand-placed profile points (confidence 1) stand beside the detected
    // ones, and the value starts to matter: half a point of 100 between the extremes.
    const low = engine("ideal", "front+side", { landmarks: withUniformConfidence(0.3) });
    const high = engine("ideal", "front+side", { landmarks: withUniformConfidence(1) });
    expect([low.display, high.display]).toEqual([8.02, 8.07]);
    expect((high.raw as number) - (low.raw as number)).toBeCloseTo(0.537, 2);
  });

  it('the pages\' "low confidence" mark (reliability under 0.55) cannot appear for points the detector returned', () => {
    // The lowest reliability the table allows: every landmark of a metric at the table's lowest value.
    const reliability = (confidence: number, factor = 1) => (0.25 + 0.75 * confidence) * factor;
    expect(reliability(0.45)).toBeCloseTo(0.5875, 12); // a metric's own view: eye and brow points on a profile
    expect(reliability(0.7, 0.9 * 0.88)).toBeCloseTo(0.6138, 5); // read from a three-quarter image: the hairline
    expect(reliability(0.45)).toBeGreaterThan(0.55);
    expect(reliability(0.7, 0.9 * 0.88)).toBeGreaterThan(0.55);
    // And in the engine, on every set of photographs, with the landmarks as detection leaves them.
    const lowest: Record<string, number> = {};
    for (const photos of PHOTO_SETS) {
      const computation = computeAnalysis(buildAnalysis("ideal", photos, { landmarks: asDetected() }));
      for (const view of ["front", "threeQuarter", "side"] as ViewType[]) {
        const values = computation.resultsByView[view]
          .filter((result) => result.value !== null)
          .map((result) => result.reliability);
        if (values.length === 0) continue;
        expect(values.filter((value) => value < 0.55)).toEqual([]);
        lowest[view] = Math.min(lowest[view] ?? 1, ...values);
      }
    }
    expect(Object.fromEntries(Object.entries(lowest).map(([view, value]) => [view, value.toFixed(3)]))).toEqual({
      front: "0.885",
      threeQuarter: "0.683",
      side: "0.856",
    });
  });

  it("today: correcting a point changes its source and nothing in any score", () => {
    for (const profile of PROFILES) {
      for (const face of FACES) {
        for (const photos of PHOTO_SETS) {
          const untouched = engine(face, photos, { profile, landmarks: asDetected() });
          for (const which of ["all", "uncertain", "trichion"] as Corrected[]) {
            expect(engine(face, photos, { profile, landmarks: withCorrections(which, "keep") }).raw).toBe(
              untouched.raw,
            );
          }
        }
      }
    }
  });

  it("the three rules on the corrected point itself", () => {
    expect(
      (["keep", "one", "at-least-detected"] as ConfidenceRule[]).map((rule) => correctedConfidence(rule, 0.7)),
    ).toEqual([0.7, 1, 0.92]);
    expect(
      (["keep", "one", "at-least-detected"] as ConfidenceRule[]).map((rule) => correctedConfidence(rule, 0.92)),
    ).toEqual([0.92, 1, 0.92]);
    expect(
      (["keep", "one", "at-least-detected"] as ConfidenceRule[]).map((rule) => correctedConfidence(rule, 0.45)),
    ).toEqual([0.45, 1, 0.92]);
  });

  const d5 = (
    face: Face,
    photos: PhotoSet,
    which: Corrected,
    options: { profile?: string; sideByHand?: boolean } = {},
  ) => {
    const base = asDetected({ sideByHand: options.sideByHand });
    const of = (rule: ConfidenceRule) =>
      engine(face, photos, { profile: options.profile, landmarks: withCorrections(which, rule, base) });
    const keep = of("keep");
    const one = of("one");
    const floor = of("at-least-detected");
    return {
      shown: [keep.display, one.display, floor.display],
      moved: [(one.raw as number) - (keep.raw as number), (floor.raw as number) - (keep.raw as number)].map((value) =>
        Number(value.toFixed(3)),
      ),
    };
  };

  it("PSL: every detected point corrected — keep, 1, at least 0.92", () => {
    expect(d5("ideal", "front", "all")).toEqual({ shown: [9.34, 9.35, 9.35], moved: [0.023, 0.023] });
    expect(d5("ideal", "front+threeQuarter", "all")).toEqual({ shown: [9.34, 9.35, 9.35], moved: [0.023, 0.023] });
    expect(d5("ideal", "front+side", "all")).toEqual({ shown: [8.07, 8.07, 8.06], moved: [-0.066, -0.109] });
    expect(d5("ideal", "front+threeQuarter+side", "all")).toEqual({
      shown: [8.07, 8.07, 8.06],
      moved: [-0.066, -0.109],
    });
    // The usual profile: the detector found no face on it and every point of it was placed by hand.
    expect(d5("ideal", "front+side", "all", { sideByHand: true })).toEqual({
      shown: [8.04, 8.07, 8.05],
      moved: [0.29, 0.054],
    });
    expect(d5("uneven", "front", "all")).toEqual({ shown: [9, 9, 9], moved: [0.02, 0.02] });
    expect(d5("uneven", "front+side", "all")).toEqual({ shown: [7.64, 7.64, 7.63], moved: [-0.028, -0.084] });
    expect(d5("uneven", "front+side", "all", { sideByHand: true })).toEqual({
      shown: [7.61, 7.64, 7.61],
      moved: [0.304, 0.055],
    });
  });

  it("PSL: only the hairline corrected, and only the points the table calls uncertain", () => {
    expect(d5("ideal", "front", "trichion")).toEqual({ shown: [9.34, 9.35, 9.35], moved: [0.031, 0.023] });
    expect(d5("ideal", "front+side", "trichion")).toEqual({ shown: [8.07, 8.08, 8.08], moved: [0.072, 0.053] });
    expect(d5("ideal", "front+side", "uncertain")).toEqual({ shown: [8.07, 8.06, 8.06], moved: [-0.13, -0.109] });
  });

  it("across the built-in profiles, both faces and every set of photographs: under 0.6 of 100, in either direction", () => {
    let largest = 0;
    let up = 0;
    let down = 0;
    let cases = 0;
    for (const profile of PROFILES) {
      for (const face of FACES) {
        for (const photos of PHOTO_SETS) {
          for (const sideByHand of [false, true]) {
            if (sideByHand && !photos.includes("side")) continue;
            for (const which of ["all", "uncertain", "trichion"] as Corrected[]) {
              for (const change of d5(face, photos, which, { profile, sideByHand }).moved) {
                largest = Math.max(largest, Math.abs(change));
                if (change > 0) up += 1;
                if (change < 0) down += 1;
                cases += 1;
              }
            }
          }
        }
      }
    }
    expect(cases).toBe(3 * 2 * (4 + 2) * 3 * 2);
    expect(largest).toBe(0.507);
    // A correction that counts for more does not mean a higher score: it moves both ways.
    expect(up).toBeGreaterThan(40);
    expect(down).toBeGreaterThan(40);
  });
});

describe("coverage without a threshold", () => {
  it("the label rests on one number: 0.8", () => {
    expect(PARTIAL_MODEL_THRESHOLD).toBe(0.8);
  });

  it('a front photograph alone stops being "partial" once the features are rated — with 30 inputs and a whole pillar missing', () => {
    const before = basisOf(buildAnalysis("ideal", "front"));
    expect({ score: before.score, inputs: before.inputs, partial: before.partial }).toEqual({
      score: 9.35,
      inputs: { scored: 61, asked: 123 },
      partial: true,
    });
    expect([before.coverage, before.photoCoverage].map((value) => (value * 100).toFixed(1))).toEqual(["55.1", "71.2"]);
    expect(before.range).toEqual({ low: 5.52, high: 9.57 });

    const rated = buildAnalysis("ideal", "front", { rated: { count: 32, value: 70 } });
    const after = basisOf(rated);
    expect({
      score: after.score,
      inputs: after.inputs,
      metrics: after.metrics,
      features: after.features,
      partial: after.partial,
    }).toEqual({
      score: 8.7,
      inputs: { scored: 93, asked: 123 },
      metrics: { scored: 61, asked: 91 },
      features: { rated: 32, asked: 32 },
      partial: false,
    });
    expect((after.coverage * 100).toFixed(1)).toBe("80.5");
    expect(after.range).toEqual({ low: 7.13, high: 8.88 });
    expect(after.gaps).toEqual(["Add a side photograph: 30 inputs need one."]);
    const report = computeAnalysis(rated).scores;
    expect(report.pillars.find((pillar) => pillar.id === "harmony.side")).toMatchObject({ score: null, coverage: 0 });
  });

  it("one feature rating flips the label: 96 of 123 inputs is partial, 97 is not; the score is the same", () => {
    const six = basisOf(buildAnalysis("ideal", "front+side", { rated: { count: 6, value: 70 } }));
    const seven = basisOf(buildAnalysis("ideal", "front+side", { rated: { count: 7, value: 70 } }));
    expect({
      score: six.score,
      inputs: six.inputs,
      partial: six.partial,
      coverage: (six.coverage * 100).toFixed(1),
    }).toEqual({ score: 8.01, inputs: { scored: 96, asked: 123 }, partial: true, coverage: "79.5" });
    expect({
      score: seven.score,
      inputs: seven.inputs,
      partial: seven.partial,
      coverage: (seven.coverage * 100).toFixed(1),
    }).toEqual({ score: 8.01, inputs: { scored: 97, asked: 123 }, partial: false, coverage: "80.3" });
    expect(six.range).toEqual({ low: 6.48, high: 8.32 });
    expect(seven.range).toEqual({ low: 6.53, high: 8.3 });
  });

  it('what the headline says today, in the app\'s own words: the same "80%" with and without the label, and "100%" with an input missing', () => {
    const said = (photos: PhotoSet, rated: number) => {
      const described = describeCoverage(engine("ideal", photos, { rated: { count: rated, value: 70 } }));
      return described.note ?? `${described.model} of the model`;
    };
    expect(said("front", 0)).toBe(
      "Partial model: 55% of it was evaluated — 30 inputs need a side photograph, 32 features are not rated.",
    );
    expect(said("front+side", 0)).toBe(
      "Partial model: 74% of it was evaluated — 1 input is missing landmarks, 32 features are not rated.",
    );
    // One rating apart: the page prints 80% for both, and calls one of them partial.
    expect(said("front+side", 6)).toBe(
      "Partial model: 80% of it was evaluated — 1 input is missing landmarks, 26 features are not rated.",
    );
    expect(said("front+side", 7)).toBe("80% of the model");
    // No side photograph, and nothing on the headline says so.
    expect(said("front", 32)).toBe("81% of the model");
    expect(describeCoverage(engine("ideal", "front", { rated: { count: 32, value: 70 } })).actions).toEqual([
      "Add a side photograph: 30 inputs need one.",
    ]);
    // 122 of 123 inputs is printed as 100%.
    expect(said("front+side", 32)).toBe("100% of the model");
    expect(engine("ideal", "front+side", { rated: { count: 32, value: 70 } }).missing).toHaveLength(1);
  });

  it("what each analysis would say instead: counted inputs, what is missing, and the two ends of the score", () => {
    const row = (photos: PhotoSet, rated: number) => {
      const basis = basisOf(buildAnalysis("ideal", photos, { rated: { count: rated, value: 70 } }));
      return `${basis.score} | ${basis.inputs.scored}/${basis.inputs.asked} | ${(basis.coverage * 100).toFixed(1)} % | ${basis.partial ? "partial" : "—"} | ${basis.range.low}–${basis.range.high}`;
    };
    expect(row("front", 0)).toBe("9.35 | 61/123 | 55.1 % | partial | 5.52–9.57");
    expect(row("front+threeQuarter", 0)).toBe("9.35 | 61/123 | 55.1 % | partial | 5.52–9.57");
    expect(row("front+side", 0)).toBe("8.07 | 90/123 | 74.2 % | partial | 6.15–8.47");
    expect(row("front+threeQuarter+side", 0)).toBe("8.07 | 90/123 | 74.2 % | partial | 6.15–8.47");
    expect(row("front", 32)).toBe("8.7 | 93/123 | 80.5 % | — | 7.13–8.88");
    expect(row("front+side", 32)).toBe("7.76 | 122/123 | 99.7 % | — | 7.75–7.78");
  });

  it("the two ends hold the score between them, and close as inputs arrive", () => {
    for (const profile of PROFILES) {
      for (const face of FACES) {
        let width = Infinity;
        for (const [photos, rated] of [
          ["front", 0],
          ["front+side", 0],
          ["front+side", 32],
        ] as [PhotoSet, number][]) {
          const analysis = buildAnalysis(face, photos, { profile, rated: { count: rated, value: 70 } });
          const computation = computeAnalysis(analysis);
          const low = reaggregate(analysis, computation, absentScoredAt(0)).raw as number;
          const high = reaggregate(analysis, computation, absentScoredAt(100)).raw as number;
          const score = computation.scores.raw as number;
          expect(low).toBeLessThanOrEqual(score + 1e-9);
          expect(high).toBeGreaterThanOrEqual(score - 1e-9);
          expect(high - low).toBeLessThanOrEqual(width + 1e-9);
          width = high - low;
        }
      }
    }
  });
});

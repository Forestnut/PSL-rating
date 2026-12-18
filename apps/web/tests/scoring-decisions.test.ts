/**
 * The numbers of `docs/design/scoring-decisions.md`.
 *
 * That document set out what `penalize` should do about a missing photograph (D2), what confidence a
 * corrected landmark should carry (D5), and how coverage should be reported instead of the 80 %
 * "partial" label — and quoted what each variant would do to a score. Engine 0.6.0 built the chosen
 * variants (D2: C by default, B per profile; D5: F; P1 and P2). This file is where the figures come
 * from, so the document cannot drift from the engine: a figure that stops being true fails here.
 *
 * Nothing in this file changes a score. The variants are computed in `scoring-variants.ts`, outside
 * the engine, and the first block shows that the same computation reproduces the engine as it is.
 */
import { describe, expect, it } from "vitest";
import { computeAnalysis } from "@facelab/domain/analysis/compute";
import { LANDMARK_CATALOG } from "@facelab/domain/landmarks/catalog";
import type { ViewType } from "@facelab/domain/landmarks/types";
import { ALL_METRICS, METRIC_BY_ID } from "@facelab/domain/metrics/registry";
import { describeCoverage } from "@facelab/domain/scoring/describe";
import { PARTIAL_MODEL_THRESHOLD } from "@facelab/domain/scoring/types";
import { mapMeshToLandmarks } from "../src/lib/detection";
import {
  EXEMPT_MISSING_PHOTOGRAPH,
  PENALIZE_MISSING_PHOTOGRAPH,
  PHOTO_SETS,
  ENGINE_RULE,
  RULE_0_5,
  absentScoredAt,
  asDetected,
  basisOf,
  buildAnalysis,
  correctedConfidence,
  detectorConfidence,
  penalize,
  penalizeExemptingViews,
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
      for (const policy of [undefined, penalize(40), penalize(0), penalizeExemptingViews(40)]) {
        for (const face of FACES) {
          for (const photos of PHOTO_SETS) {
            for (const extra of [{}, { unmarked: ["side" as ViewType] }, { rated: { count: 9, value: 70 } }]) {
              if (extra.unmarked && photos.includes("side")) continue;
              const analysis = buildAnalysis(face, photos, { profile, policy, ...extra });
              const computation = computeAnalysis(analysis);
              const again = reaggregate(analysis, computation, ENGINE_RULE);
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
    expect(compared).toBe(3 * 4 * 2 * (4 + 2 + 4));
  });

  it("the faces are the fixtures of the scoring design: 9.57 with a front photograph, 8.49 with a side one added", () => {
    expect(engine("ideal", "front").display).toBe(9.58);
    expect(engine("ideal", "front+side").display).toBe(8.48);
    expect(engine("uneven", "front").display).toBe(9.18);
    expect(engine("uneven", "front+side").display).toBe(8);
  });

  it("the scores of both faces are spread out, so a change of weights has something to move", () => {
    for (const face of FACES) {
      const scores = computeAnalysis(buildAnalysis(face, "front+threeQuarter+side")).scoringResults.flatMap((result) =>
        result.score === null ? [] : [result.score],
      );
      expect(scores.length).toBe(93);
      expect(scores.filter((score) => score < 50).length).toBeGreaterThanOrEqual(15);
      expect(scores.filter((score) => score > 99.5).length).toBeGreaterThanOrEqual(50);
    }
  });
});

describe("a three-quarter photograph beside a front one", () => {
  it("no metric has the three-quarter view as its own: 44 can be read from it, all of them front metrics", () => {
    const byViews = new Map<string, number>();
    for (const def of ALL_METRICS) byViews.set(def.views.join("+"), (byViews.get(def.views.join("+")) ?? 0) + 1);
    expect(Object.fromEntries(byViews)).toEqual({ "front+threeQuarter": 44, front: 18, side: 32 });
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
    today: shown(face, photos, options, RULE_0_5),
    exempt: shown(face, photos, options, EXEMPT_MISSING_PHOTOGRAPH),
    penalised: shown(face, photos, options, PENALIZE_MISSING_PHOTOGRAPH),
  });

  it("PSL, penalty 40: the three variants on the four sets of photographs", () => {
    const options = { policy: penalize(40) };
    expect(variants("ideal", "front", options)).toEqual({ today: 7.86, exempt: 8.12, penalised: 7.33 });
    expect(variants("ideal", "front+threeQuarter", options)).toEqual({ today: 7.86, exempt: 8.12, penalised: 7.33 });
    expect(variants("ideal", "front+side", options)).toEqual({ today: 7.43, exempt: 7.43, penalised: 7.43 });
    expect(variants("ideal", "front+threeQuarter+side", options)).toEqual({
      today: 7.43,
      exempt: 7.43,
      penalised: 7.43,
    });
    expect(variants("uneven", "front", options)).toEqual({ today: 7.65, exempt: 7.89, penalised: 7.11 });
    expect(variants("uneven", "front+side", options)).toEqual({ today: 7.11, exempt: 7.11, penalised: 7.11 });
  });

  it("PSL, penalty 0: the same, with the penalty at the bottom of the scale", () => {
    const options = { policy: penalize(0) };
    expect(variants("ideal", "front", options)).toEqual({ today: 6.64, exempt: 7.08, penalised: 5.71 });
    expect(variants("ideal", "front+side", options)).toEqual({ today: 6.5, exempt: 6.5, penalised: 6.5 });
    expect(variants("uneven", "front", options)).toEqual({ today: 6.43, exempt: 6.85, penalised: 5.49 });
    expect(variants("uneven", "front+side", options)).toEqual({ today: 6.18, exempt: 6.18, penalised: 6.18 });
  });

  it("engine 0.6.0: variant C by default, variant B where the profile exempts a missing photograph", () => {
    for (const face of FACES) {
      for (const photos of PHOTO_SETS) {
        for (const penalty of [40, 0]) {
          const all = variants(face, photos, { policy: penalize(penalty) });
          expect(engine(face, photos, { policy: penalize(penalty) }).display).toBe(all.penalised);
          expect(engine(face, photos, { policy: penalizeExemptingViews(penalty) }).display).toBe(all.exempt);
        }
      }
    }
  });

  it('where the 0.5 rule ("today" below) was inconsistent: the two layers of one profile treated the same absent input differently', () => {
    const analysis = buildAnalysis("ideal", "front", { policy: penalize(40) });
    const computation = computeAnalysis(analysis);
    const today = reaggregate(analysis, computation, RULE_0_5);
    const exempt = reaggregate(analysis, computation, EXEMPT_MISSING_PHOTOGRAPH);
    const penalised = reaggregate(analysis, computation, PENALIZE_MISSING_PHOTOGRAPH);
    // Today's pillar layer is the exempting one, today's region layer the penalising one.
    expect(today.layers.pillars).toBeCloseTo(exempt.layers.pillars as number, 9);
    expect(today.layers.regions).toBeCloseTo(penalised.layers.regions as number, 9);
    expect([today.layers.pillars, today.layers.regions].map((value) => (value as number).toFixed(2))).toEqual([
      "83.91",
      "72.11",
    ]);
    expect([exempt.layers.regions, penalised.layers.pillars].map((value) => (value as number).toFixed(2))).toEqual([
      "76.54",
      "67.04",
    ]);
    // 32 inputs wait for a side photograph; the "Side harmony" pillar has nothing else.
    expect(computation.scores.missing.filter((input) => input.state === "no-view").length).toBe(32);
    expect(today.pillars.find((pillar) => pillar.id === "harmony.side")?.score).toBeNull();
    expect(penalised.pillars.find((pillar) => pillar.id === "harmony.side")?.score).toBeCloseTo(40, 9);
  });

  it("a profile without regions did not penalise a missing photograph at all under the 0.5 rule", () => {
    for (const [profile, renormalized, penalised40, penalised0] of [
      ["proportion", 93, 72.8, 57.2],
      ["angularity-focus", 92.2, 64.3, 42.8],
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
    expect(variants("ideal", "front", { profile: "proportion", policy: penalize(40) }).today).toBe(93);
    expect(variants("ideal", "front", { profile: "proportion", policy: penalize(0) }).today).toBe(93);
    // Angularity focus asks for four features; unrated, they are penalised — the 32 side inputs are not.
    expect(variants("ideal", "front", { profile: "angularity-focus", policy: penalize(40) }).today).toBe(89.2);
    expect(variants("ideal", "front", { profile: "angularity-focus", policy: penalize(0) }).today).toBe(86.9);
  });

  it("a side photograph that was added and not marked: free under the 0.5 rule, penalised under either consistent rule", () => {
    const options = { policy: penalize(40), unmarked: ["side" as ViewType] };
    expect(variants("ideal", "front", options)).toEqual({ today: 7.86, exempt: 7.33, penalised: 7.33 });
    const analysis = buildAnalysis("ideal", "front", options);
    const missing = computeAnalysis(analysis).scores.missing;
    expect(missing.filter((input) => input.state === "no-view").length).toBe(0);
    expect(missing.filter((input) => input.state === "missing-landmark").length).toBe(32);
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
    // The flag that would have marked a landmark as not observable on a profile was set nowhere, and
    // is gone since 0.6.0: visibility is the person's to say (docs/design/landmark-visibility.md).
    expect(LANDMARK_CATALOG.some((def) => "hiddenInProfile" in def)).toBe(false);
  });

  it("`hiddenInProfile` (removed in 0.6.0): what setting it would and would not have reached (docs/archive/audit.md, 2026-11-26)", () => {
    // The flag was read in one place: under the side role it lowered a mesh landmark's confidence to
    // 0.45, next to the same rule for the eye and brow groups. These are the facts the conclusion
    // in the audit rests on; a catalogue or registry that changes them fails here.
    const sideMetrics = ALL_METRICS.filter((metric) => metric.views[0] === "side");
    expect(sideMetrics.length).toBe(32);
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
      const hairlineFactor = METRIC_BY_ID[contribution.id]?.sources.includes("trichion") ? 0.8 : 1;
      expect(contribution.reliability).toBeCloseTo(0.94 * hairlineFactor, 12);
      expect(low[index].reliability).toBeCloseTo(0.5875 * hairlineFactor, 12);
      expect(low[index].weight / contribution.weight).toBeCloseTo(
        (0.35 + 0.65 * 0.5875 * hairlineFactor) / (0.35 + 0.65 * 0.94 * hairlineFactor),
        12,
      );
    });
  });

  it("uniform confidence mostly cancels out, while the fixed hairline discount preserves its effect", () => {
    for (const face of FACES) {
      const scores = [0.3, 0.45, 0.7, 0.92, 1].map(
        (confidence) => engine(face, "front", { landmarks: withUniformConfidence(confidence) }).raw as number,
      );
      expect(Math.max(...scores) - Math.min(...scores)).toBeLessThan(0.04);
      expect(Math.max(...scores) - Math.min(...scores)).toBeGreaterThan(0);
    }
    // With a side photograph the hand-placed profile points (confidence 1) stand beside the detected
    // ones, and the value starts to matter: half a point of 100 between the extremes.
    const low = engine("ideal", "front+side", { landmarks: withUniformConfidence(0.3) });
    const high = engine("ideal", "front+side", { landmarks: withUniformConfidence(1) });
    expect([low.display, high.display]).toEqual([8.44, 8.48]);
    expect((high.raw as number) - (low.raw as number)).toBeCloseTo(0.4868, 3);
  });

  it("the pages' low-confidence mark under 0.55 is limited to trichion-dependent metrics", () => {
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
        const lowConfidence = computation.resultsByView[view].filter(
          (result) => result.value !== null && result.reliability < 0.55,
        );
        expect(lowConfidence.every((result) => METRIC_BY_ID[result.metricId]?.sources.includes("trichion"))).toBe(true);
        lowest[view] = Math.min(lowest[view] ?? 1, ...values);
      }
    }
    expect(Object.fromEntries(Object.entries(lowest).map(([view, value]) => [view, value.toFixed(3)]))).toEqual({
      front: "0.708",
      threeQuarter: "0.546",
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
    expect(d5("ideal", "front", "all")).toEqual({ shown: [9.58, 9.58, 9.58], moved: [-0.012, -0.013] });
    expect(d5("ideal", "front+threeQuarter", "all")).toEqual({ shown: [9.58, 9.58, 9.58], moved: [-0.012, -0.013] });
    expect(d5("ideal", "front+side", "all")).toEqual({ shown: [8.49, 8.48, 8.48], moved: [-0.092, -0.132] });
    expect(d5("ideal", "front+threeQuarter+side", "all")).toEqual({
      shown: [8.49, 8.48, 8.48],
      moved: [-0.092, -0.132],
    });
    // The usual profile: the detector found no face on it and every point of it was placed by hand.
    expect(d5("ideal", "front+side", "all", { sideByHand: true })).toEqual({
      shown: [8.46, 8.48, 8.46],
      moved: [0.228, 0.011],
    });
    expect(d5("uneven", "front", "all")).toEqual({ shown: [9.19, 9.18, 9.18], moved: [-0.016, -0.018] });
    expect(d5("uneven", "front+side", "all")).toEqual({ shown: [8.01, 8, 8], moved: [-0.04, -0.092] });
    expect(d5("uneven", "front+side", "all", { sideByHand: true })).toEqual({
      shown: [7.98, 8, 7.98],
      moved: [0.236, 0.009],
    });
  });

  it("PSL: only the hairline corrected, and only the points the table calls uncertain", () => {
    expect(d5("ideal", "front", "trichion")).toEqual({ shown: [9.58, 9.58, 9.58], moved: [-0.018, -0.013] });
    expect(d5("ideal", "front+side", "trichion")).toEqual({ shown: [8.49, 8.49, 8.49], moved: [0.015, 0.011] });
    expect(d5("ideal", "front+side", "uncertain")).toEqual({ shown: [8.49, 8.47, 8.48], moved: [-0.163, -0.132] });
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
    expect(largest).toBe(0.428);
    // A correction that counts for more does not mean a higher score: it moves both ways.
    expect(up).toBeGreaterThan(40);
    expect(down).toBeGreaterThan(40);
  });
});

describe("coverage without a threshold (P1, P2 — built in 0.6.0)", () => {
  it("the 0.8 threshold is left only for reports stored before 0.6.0, which counted no inputs", () => {
    expect(PARTIAL_MODEL_THRESHOLD).toBe(0.8);
    const stored = { raw: 70, coverage: 0.79, partial: undefined, basis: undefined };
    expect(describeCoverage(stored).partial).toBe(true);
    expect(describeCoverage({ ...stored, coverage: 0.81 }).partial).toBe(false);
    expect(describeCoverage({ ...stored, coverage: 0.81 }).headline).toBeNull();
  });

  it("a front photograph alone stays partial once the features are rated: 32 inputs and a whole pillar are still missing", () => {
    const before = basisOf(buildAnalysis("ideal", "front"));
    expect({ score: before.score, inputs: before.inputs, partial: before.partial }).toEqual({
      score: 9.58,
      inputs: { scored: 62, asked: 126 },
      partial: true,
    });
    expect([before.coverage, before.photoCoverage].map((value) => (value * 100).toFixed(1))).toEqual(["55.0", "71.1"]);
    expect(before.range).toEqual({ low: 5.71, high: 9.76 });

    const rated = buildAnalysis("ideal", "front", { rated: { count: 32, value: 70 } });
    const after = basisOf(rated);
    expect({
      score: after.score,
      inputs: after.inputs,
      metrics: after.metrics,
      features: after.features,
      partial: after.partial,
    }).toEqual({
      score: 8.9,
      inputs: { scored: 94, asked: 126 },
      metrics: { scored: 62, asked: 94 },
      features: { rated: 32, asked: 32 },
      partial: true,
    });
    expect((after.coverage * 100).toFixed(1)).toBe("80.5");
    expect(after.range).toEqual({ low: 7.32, high: 9.07 });
    expect(after.gaps).toEqual(["Add a side photograph: 32 inputs need one."]);
    const report = computeAnalysis(rated).scores;
    expect(report.pillars.find((pillar) => pillar.id === "harmony.side")).toMatchObject({ score: null, coverage: 0 });
  });

  it("the engine's own basis and range are the ones computed here", () => {
    for (const profile of PROFILES) {
      for (const face of FACES) {
        for (const photos of PHOTO_SETS) {
          for (const rated of [0, 7, 32]) {
            const analysis = buildAnalysis(face, photos, { profile, rated: { count: rated, value: 70 } });
            const computation = computeAnalysis(analysis);
            const report = computation.scores;
            const basis = basisOf(analysis);
            expect(report.basis).toEqual(basis.inputs);
            expect(report.partial).toBe(report.raw !== null && basis.inputs.scored < basis.inputs.asked);
            if (report.raw === null) continue;
            expect(report.range?.low).toBeCloseTo(
              reaggregate(analysis, computation, absentScoredAt(0)).raw as number,
              9,
            );
            expect(report.range?.high).toBeCloseTo(
              reaggregate(analysis, computation, absentScoredAt(100)).raw as number,
              9,
            );
          }
        }
      }
    }
  });

  it("one feature rating apart: 96 and 97 of 126 inputs are both partial, and say so in numbers", () => {
    const six = basisOf(buildAnalysis("ideal", "front+side", { rated: { count: 6, value: 70 } }));
    const seven = basisOf(buildAnalysis("ideal", "front+side", { rated: { count: 7, value: 70 } }));
    expect({
      score: six.score,
      inputs: six.inputs,
      partial: six.partial,
      coverage: (six.coverage * 100).toFixed(1),
    }).toEqual({ score: 8.38, inputs: { scored: 99, asked: 126 }, partial: true, coverage: "79.5" });
    expect({
      score: seven.score,
      inputs: seven.inputs,
      partial: seven.partial,
      coverage: (seven.coverage * 100).toFixed(1),
    }).toEqual({ score: 8.38, inputs: { scored: 100, asked: 126 }, partial: true, coverage: "80.3" });
    expect(six.range).toEqual({ low: 6.84, high: 8.68 });
    expect(seven.range).toEqual({ low: 6.88, high: 8.66 });
  });

  it("what the headline says, in the app's own words: counted inputs and what is missing; complete only when nothing is", () => {
    const said = (photos: PhotoSet, rated: number) =>
      describeCoverage(engine("ideal", photos, { rated: { count: rated, value: 70 } })).headline;
    expect(said("front", 0)).toBe("from 62 of 126 inputs · 32 need a side photograph · 32 features not rated");
    expect(said("front+side", 0)).toBe("from 93 of 126 inputs · 1 lacks landmarks · 32 features not rated");
    expect(said("front+side", 6)).toBe("from 99 of 126 inputs · 1 lacks landmarks · 26 features not rated");
    expect(said("front+side", 7)).toBe("from 100 of 126 inputs · 1 lacks landmarks · 25 features not rated");
    // No side photograph, and the headline says so.
    expect(said("front", 32)).toBe("from 94 of 126 inputs · 32 need a side photograph");
    // 125 of 126 inputs is not complete.
    expect(said("front+side", 32)).toBe("from 125 of 126 inputs · 1 lacks landmarks");
    expect(engine("ideal", "front+side", { rated: { count: 32, value: 70 } }).missing).toHaveLength(1);
  });

  it("each analysis: counted inputs, what is missing, and the two ends of the score", () => {
    const row = (photos: PhotoSet, rated: number) => {
      const basis = basisOf(buildAnalysis("ideal", photos, { rated: { count: rated, value: 70 } }));
      return `${basis.score} | ${basis.inputs.scored}/${basis.inputs.asked} | ${(basis.coverage * 100).toFixed(1)} % | ${basis.partial ? "partial" : "—"} | ${basis.range.low}–${basis.range.high}`;
    };
    expect(row("front", 0)).toBe("9.58 | 62/126 | 55.0 % | partial | 5.71–9.76");
    expect(row("front+threeQuarter", 0)).toBe("9.58 | 62/126 | 55.0 % | partial | 5.71–9.76");
    expect(row("front+side", 0)).toBe("8.48 | 93/126 | 74.2 % | partial | 6.5–8.82");
    expect(row("front+threeQuarter+side", 0)).toBe("8.48 | 93/126 | 74.2 % | partial | 6.5–8.82");
    expect(row("front", 32)).toBe("8.9 | 94/126 | 80.5 % | partial | 7.32–9.07");
    expect(row("front+side", 32)).toBe("8.12 | 125/126 | 99.7 % | partial | 8.11–8.13");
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

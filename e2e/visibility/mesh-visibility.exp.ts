/**
 * Experiment: does the "mesh test" of `docs/design/landmark-visibility.md` §5.2 agree with the
 * occlusion the renderer knows?
 *
 *   npm run exp:visibility -- e2e/visibility/mesh-visibility.exp.ts   # this one alone
 *   npm run exp:visibility                                            # together with the pose calibration
 *
 * Not a test suite and not part of the product: nothing under `src/` is changed or decided by it.
 *
 * Method, in the order of the code below.
 *   1. The head scan is rendered at known angles (the same renderer as the browser suite).
 *   2. The project's build of MediaPipe runs on every picture; the raw mesh is kept.
 *   3. Ground truth. Every mesh vertex and every FaceLab landmark of the *frontal* picture is traced
 *      onto the scan: the ray through its pixel meets the skin at one spot. That spot is then asked
 *      about in every other pose — is it the first thing the camera's ray meets? Because the frontal
 *      position is itself only as good as the detector, each point is traced nine times, at its
 *      pixel and on a small circle around it; the truth is `visible` or `occluded` only when all
 *      nine agree, otherwise `borderline`, which is left out of every rate. Two other readings of
 *      the same traces — the majority of the nine, and the centre trace alone — have no borderline
 *      class and are reported next to it, because leaving the hard cases out flatters any test.
 *   4. The mesh test (`e2e/support/mesh-visibility.ts`) is run on the mesh of each picture. It sees
 *      the mesh only — not the scan, not the angle.
 *   5. Both are compared: a hidden point called visible is *false-visible*, a visible point called
 *      hidden is *false-occluded*.
 *   6. For context, the pose table of the design (§5.1) is given the true turn and put next to the
 *      mesh test, alone and combined the way the design combines them; and the detector's two yaw
 *      readings are listed against the true turn. Nothing is fitted or calibrated here: that is
 *      the other experiment of this folder, `pose-calibration.exp.ts`.
 *
 * What it cannot show: one head, bald, eyes closed, rendered, no hair, no glasses, one lens, one
 * light. A rate measured here is a rate on this scan.
 *
 * Output: e2e/.artifacts/mesh-visibility/<delegate>/{results.json,report.md,*.png}. The pictures
 * show the scan of a real person and stay out of git, like every render.
 *
 * Switches: FACELAB_VIS_DELEGATE (CPU, the app's default, or GPU), FACELAB_VIS_YAW_MAX (70),
 * FACELAB_VIS_YAW_STEP (5), FACELAB_VIS_RADIUS_PERCENT (2).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser, Page } from "puppeteer-core";
import { LANDMARK_CATALOG } from "../../src/domain/landmarks/catalog";
import { poseFromMatrix } from "../../src/lib/detection";
import { launchBrowser, resolveChrome, type ChromeChoice } from "../support/browser";
import { ARTIFACTS_DIR, E2E_ROOT, MODEL, REPO_ROOT, env, type Pose } from "../support/env";
import { ensureModel, openRenderer, renderOptions, renderPoses, type RenderedImage } from "../support/fixtures";
import {
  DESIGN_RULE,
  addConfusion,
  classifyVertex,
  combineVerdicts,
  describeTopology,
  emptyConfusion,
  frontSignOf,
  measureVisibility,
  rates,
  tally,
  trianglesFromConnections,
  type Confusion,
  type MeshVerdict,
  type MeshVertex,
  type Triangle,
  type Truth,
  type VertexMeasure,
  type VisibilityRule,
} from "../support/mesh-visibility";
import { serveStatic, type StaticServer } from "../support/static-server";

const number = (value: string | undefined, fallback: number): number =>
  value !== undefined && Number.isFinite(Number(value)) ? Number(value) : fallback;

const settings = {
  delegate: (process.env.FACELAB_VIS_DELEGATE ?? "CPU") as "CPU" | "GPU",
  yawMax: number(process.env.FACELAB_VIS_YAW_MAX, 70),
  yawStep: number(process.env.FACELAB_VIS_YAW_STEP, 5),
  /** Radius of the circle a point is traced on besides its own pixel, in percent of the frontal interpupillary distance. */
  radiusPercent: number(process.env.FACELAB_VIS_RADIUS_PERCENT, 2),
  /** A spot counts as seen when the camera's ray meets the scan within this distance of it (scene units; a pixel is about 0.007). */
  epsilon: 1e-3,
};

const OUT = path.join(ARTIFACTS_DIR, "mesh-visibility", settings.delegate.toLowerCase());
/**
 * The regressed depth is said to be in the unit of x and to grow away from the camera. These factors
 * ask how much the answers depend on that; −1 swaps nearer and farther.
 */
const DEPTH_SCALES = [-1, 0.5, 0.75, 1, 1.5, 2];
/** A rule with thresholds, for the depth-scale check: the rule as written has none and cannot depend on the scale. */
const THRESHOLD_RULE = (ipd: number): VisibilityRule => ({ leastFacing: 0.2, depthBehind: 0.02 * ipd });
const IMAGE_SIZE = 1024;
const SAMPLES = 9;

// ------------------------------------------------------------------------------------- poses

const poseName = (pose: Pose): string =>
  `yaw ${pose.yaw ?? 0}${pose.pitch ? `, pitch ${pose.pitch > 0 ? "+" : ""}${pose.pitch}` : ""}`;
const POSE_LIST: Pose[] = [];
for (let yaw = -settings.yawMax; yaw <= settings.yawMax; yaw += settings.yawStep) POSE_LIST.push({ yaw });
for (const yaw of [0, 30, -30]) for (const pitch of [15, -15]) POSE_LIST.push({ yaw, pitch });
const POSES: Record<string, Pose> = Object.fromEntries(POSE_LIST.map((pose) => [poseName(pose), pose]));
const FRONTAL = poseName({ yaw: 0 });

// ------------------------------------------------------------------------------------- rules

interface NamedRule {
  id: string;
  /** What makes a vertex hidden, in words. `ipd` is the frontal interpupillary distance in pixels. */
  label: string;
  family: "design" | "triangles" | "normal" | "depth" | "combined" | "baseline";
  rule: (ipd: number) => VisibilityRule;
}

const percent = (value: number): string => `${Math.round(value * 100)}`;
const RULES: NamedRule[] = [
  { id: "today", label: "nothing is ever hidden (what the app does today)", family: "baseline", rule: () => ({}) },
  {
    id: "design",
    label: "§5.2 as written: a triangle around it faces away, or anything lies in front",
    family: "design",
    rule: () => DESIGN_RULE,
  },
  ...[0, 0.1, 0.2, 0.3, 0.4, 0.5].map((c): NamedRule => ({
    id: `triangles≤${c}`,
    label: `a triangle around it has a facing cosine ≤ ${c}`,
    family: "triangles",
    rule: () => ({ leastFacing: c }),
  })),
  ...[0, 0.1, 0.2, 0.3, 0.4, 0.5].map((c): NamedRule => ({
    id: `normal≤${c}`,
    label: `its vertex normal has a facing cosine ≤ ${c}`,
    family: "normal",
    rule: () => ({ facing: c }),
  })),
  ...[0, 0.01, 0.02, 0.05, 0.1].map((t): NamedRule => ({
    id: `depth>${percent(t)}%`,
    label: `it lies more than ${percent(t)} % of the interpupillary distance behind a covering triangle`,
    family: "depth",
    rule: (ipd) => ({ depthBehind: t * ipd }),
  })),
  ...[0, 0.2, 0.4].flatMap((c) =>
    [0.02, 0.05].map((t): NamedRule => ({
      id: `triangles≤${c}+depth>${percent(t)}%`,
      label: `a triangle around it has a facing cosine ≤ ${c}, or it lies more than ${percent(t)} % of the interpupillary distance behind a covering triangle`,
      family: "combined",
      rule: (ipd) => ({ leastFacing: c, depthBehind: t * ipd }),
    })),
  ),
];

// -------------------------------------------------------------------- the design's pose table

/**
 * `docs/design/landmark-visibility.md` §5.1, quoted: the turn from which a landmark on the far side
 * is "no longer observed directly". Starting values of an unapproved proposal, derived from an
 * earlier sweep of this same scan — they are data for a comparison here, not an implementation.
 */
const POSE_TABLE: { ids: RegExp; estimatedFrom: number }[] = [
  { ids: /^tragion\./, estimatedFrom: 8 },
  { ids: /^(zygion|gonion|malar)\./, estimatedFrom: 10 },
  { ids: /^(alare|jaw\.mid)\./, estimatedFrom: 20 },
  { ids: /^(subalare|chelion)\./, estimatedFrom: 30 },
  { ids: /^(brow\.lateral|exocanthion)\./, estimatedFrom: 40 },
  { ids: /^(endocanthion|pupil|eyelid\.upper|eyelid\.lower|brow\.medial|brow\.peak)\./, estimatedFrom: 50 },
];
/** Midline points: `estimated` from 60°. Near-side points: "visible throughout the detection range". */
const MIDLINE_ESTIMATED_FROM = 60;

type LandmarkSide = "left" | "right" | "midline";
/** With a positive yaw the renderer turns the nose towards the right of the picture: the subject's left half turns away. */
const farSideAt = (yaw: number): LandmarkSide | null => (yaw > 0 ? "left" : yaw < 0 ? "right" : null);

const estimatedFromOf = (id: string, side: LandmarkSide): number => {
  if (side === "midline") return MIDLINE_ESTIMATED_FROM;
  const row = POSE_TABLE.find((entry) => entry.ids.test(id));
  if (!row) throw new Error(`The pose table of the design has no row for ${id}.`);
  return row.estimatedFrom;
};

/** What the pose table alone would say, given the true turn — the best case for it. */
const tableVerdict = (id: string, side: LandmarkSide, yaw: number): "visible" | "hidden" => {
  if (side !== "midline" && side !== farSideAt(yaw)) return "visible";
  return Math.abs(yaw) < estimatedFromOf(id, side) ? "visible" : "hidden";
};

// ------------------------------------------------------------------------------------- types

interface Detection {
  width: number;
  height: number;
  faces: number;
  landmarks: number[] | null;
  matrix: number[] | null;
  error?: string;
}
interface Spot {
  point: [number, number, number];
  normal: [number, number, number];
  facing: number;
}
interface SpotView {
  x: number;
  y: number;
  inFront: number | null;
  facing: number;
}
interface Target {
  id: string;
  kind: "vertex" | "landmark";
  /** Mesh vertices it is built from (one for a vertex target). */
  vertices: number[];
  pixel: [number, number];
  /** Index of its first sample in the flat sample list; the centre comes first. */
  first: number;
}
interface TargetTruth {
  /** All nine traces agree, or `borderline`. `null`: the frontal pixel shows background, so there is no spot to ask about. */
  truth: Truth | null;
  /** What most of the nine traces say (the centre decides a tie). No borderline class. */
  majority: "visible" | "occluded" | null;
  /** The same from the centre trace alone. */
  centre: "visible" | "occluded" | null;
  /** Cosine between the scan's surface at the centre spot and the line of sight in this pose. */
  facing: number | null;
  /** Where the centre spot lands in this picture. */
  x: number | null;
  y: number | null;
  /** How far in front of the spot the ray meets the scan first (scene units); about 0 when the spot is seen. */
  inFront: number | null;
}
interface PoseResult {
  name: string;
  pose: Required<Pose>;
  faceFound: boolean;
  matrixYaw: number | null;
  /** Yaw read from the 3D vector between the outer canthi (mesh vertices 33 → 263). */
  canthalYaw: number | null;
  truth: Record<string, TargetTruth>;
  /** The detector's mesh in pixels; null when no face was found. */
  vertices: MeshVertex[] | null;
  measures: VertexMeasure[] | null;
  /** Mean distance between a vertex the detector placed and its traced spot, over vertices that are truly visible, in percent of the interpupillary distance. */
  placementErrorPercent: number | null;
  confusion: Record<string, { vertex: Confusion; landmark: Confusion }>;
}

type DetectorWindow = {
  detector: {
    create(delegate: string): Promise<{ ok: boolean; connections?: [number, number][]; error?: string }>;
    detect(url: string): Promise<Detection>;
    overlay(url: string, marks: [number, number, string, number, boolean][], caption: string): Promise<string>;
    close(): string | null;
  };
};
type RendererWindow = {
  scanPointsAt(options: object, pixels: [number, number][]): (Spot | null)[];
  scanVisibilityAt(options: object, spots: (Spot | null)[]): (SpotView | null)[];
  scanScale(options: object): { unitsPerPixel: number; triangles: number };
};

// ----------------------------------------------------------------------------------- helpers

const chunked = <T>(items: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
const mean = (values: number[]): number | null =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
const fixed = (value: number | null | undefined, digits = 1): string =>
  value === null || value === undefined ? "—" : value.toFixed(digits);
const share = (part: number, whole: number): string => (whole === 0 ? "—" : `${((part / whole) * 100).toFixed(1)} %`);
const count = (part: number, whole: number): string => `${part} / ${whole}`;

const toVertices = (detection: Detection): MeshVertex[] => {
  const flat = detection.landmarks ?? [];
  const vertices: MeshVertex[] = [];
  // z "uses roughly the same scale as x" (MediaPipe): scaled by the width, like x.
  for (let index = 0; index < flat.length; index += 3)
    vertices.push({
      x: flat[index] * detection.width,
      y: flat[index + 1] * detection.height,
      z: flat[index + 2] * detection.width,
    });
  return vertices;
};

const samplePixels = ([x, y]: [number, number], radius: number): [number, number][] => [
  [x, y],
  ...Array.from({ length: SAMPLES - 1 }, (_, index): [number, number] => {
    const angle = (index / (SAMPLES - 1)) * Math.PI * 2;
    return [x + radius * Math.cos(angle), y + radius * Math.sin(angle)];
  }),
];

const BANDS = ["0–15°", "20–35°", "40–55°", "60° and more"];
const yawBand = (yaw: number): string => {
  const a = Math.abs(yaw);
  return BANDS[a <= 15 ? 0 : a <= 35 ? 1 : a <= 55 ? 2 : 3];
};

// -------------------------------------------------------------------------------- experiment

let chrome: ChromeChoice;
let browser: Browser;
let server: StaticServer;
let images: Record<string, RenderedImage>;

describe("mesh visibility against the occlusion the renderer knows", () => {
  beforeAll(async () => {
    chrome = await resolveChrome();
    const model = await ensureModel();
    browser = await launchBrowser(chrome);
    images = await renderPoses(browser, POSES);
    server = await serveStatic({
      "/lib/": path.join(REPO_ROOT, "node_modules", "@mediapipe", "tasks-vision"),
      "/model/face_landmarker.task": model,
      "/images/": path.dirname(images[FRONTAL].file),
      "/": path.join(E2E_ROOT, "support", "detector"),
    });
    mkdirSync(OUT, { recursive: true });
  });

  afterAll(async () => {
    await browser?.close().catch(() => undefined);
    await server?.close();
  });

  it("reports false-visible and false-occluded per pose", async () => {
    const libraryVersion = (
      JSON.parse(
        readFileSync(path.join(REPO_ROOT, "node_modules", "@mediapipe", "tasks-vision", "package.json"), "utf8"),
      ) as { version: string }
    ).version;
    const imageUrl = (name: string): string => `${server.url}/images/${path.basename(images[name].file)}`;

    // ---- 2. the detector's mesh for every pose ---------------------------------------------
    const page: Page = await browser.newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(String(error)));
    await page.goto(`${server.url}/detect.html`);
    await page.waitForFunction("window.__detectorReady === true", { timeout: 60_000 });
    const created = await page.evaluate(
      (delegate: string) => (window as unknown as DetectorWindow).detector.create(delegate),
      settings.delegate,
    );
    expect(created.ok, created.error).toBe(true);
    const triangles: Triangle[] = trianglesFromConnections(
      (created.connections ?? []).map(([start, end]) => ({ start, end })),
    );
    const topology = describeTopology(triangles);
    expect(topology.inconsistentEdges).toBe(0);

    const detections: Record<string, Detection> = {};
    for (const name of Object.keys(POSES)) {
      detections[name] = await page.evaluate(
        (url: string) => (window as unknown as DetectorWindow).detector.detect(url),
        imageUrl(name),
      );
    }
    const frontal = detections[FRONTAL];
    expect(frontal.faces, "the frontal picture must give a face: everything is traced from it").toBe(1);
    expect(frontal.width).toBe(IMAGE_SIZE);
    const frontalVertices = toVertices(frontal);
    expect(frontalVertices.length).toBe(478);

    const frontSign = frontSignOf(frontalVertices, triangles);
    const frontalMeasures = measureVisibility(frontalVertices, triangles, frontSign);
    const frontalFacing = frontalMeasures.filter(
      (measure) => measure.triangles > 0 && (measure.facing ?? 0) > 0,
    ).length;
    // The sign is only meaningful if the frontal mesh overwhelmingly faces the viewer under it.
    expect(frontalFacing / topology.vertices).toBeGreaterThan(0.9);

    const ipd = Math.hypot(
      frontalVertices[468].x - frontalVertices[473].x,
      frontalVertices[468].y - frontalVertices[473].y,
    );
    const radius = (settings.radiusPercent / 100) * ipd;

    // ---- 3. ground truth -------------------------------------------------------------------
    const targets: Target[] = [];
    const pixels: [number, number][] = [];
    const addTarget = (id: string, kind: Target["kind"], vertices: number[]) => {
      const points = vertices.map((index) => frontalVertices[index]);
      const pixel: [number, number] = [mean(points.map((p) => p.x))!, mean(points.map((p) => p.y))!];
      targets.push({ id, kind, vertices, pixel, first: pixels.length });
      pixels.push(...samplePixels(pixel, radius));
    };
    frontalVertices.forEach((_, index) => addTarget(`v${index}`, "vertex", [index]));
    for (const def of LANDMARK_CATALOG) if (def.mesh) addTarget(def.id, "landmark", def.mesh);

    const renderer = await openRenderer(browser);
    const results: PoseResult[] = [];
    let scale: { unitsPerPixel: number; triangles: number };
    const spots: (Spot | null)[] = [];
    try {
      const frontalOptions = renderOptions(POSES[FRONTAL]);
      scale = await renderer.page.evaluate(
        (options: object) => (window as unknown as RendererWindow).scanScale(options),
        frontalOptions,
      );
      for (const part of chunked(pixels, 1500)) {
        spots.push(
          ...(await renderer.page.evaluate(
            (options: object, list: [number, number][]) =>
              (window as unknown as RendererWindow).scanPointsAt(options, list),
            frontalOptions,
            part,
          )),
        );
      }

      for (const name of Object.keys(POSES)) {
        const options = renderOptions(POSES[name]);
        const views: (SpotView | null)[] = [];
        for (const part of chunked(spots, 1500)) {
          views.push(
            ...(await renderer.page.evaluate(
              (o: object, list: (Spot | null)[]) => (window as unknown as RendererWindow).scanVisibilityAt(o, list),
              options,
              part,
            )),
          );
        }
        const seen = (view: SpotView | null): boolean =>
          view !== null &&
          view.inFront !== null &&
          Math.abs(view.inFront) <= settings.epsilon &&
          view.x >= 0 &&
          view.x <= IMAGE_SIZE &&
          view.y >= 0 &&
          view.y <= IMAGE_SIZE;

        const truth: Record<string, TargetTruth> = {};
        for (const target of targets) {
          const centre = views[target.first];
          if (!centre) {
            truth[target.id] = {
              truth: null,
              majority: null,
              centre: null,
              facing: null,
              x: null,
              y: null,
              inFront: null,
            };
            continue;
          }
          const flags = views
            .slice(target.first, target.first + SAMPLES)
            .filter((view) => view !== null)
            .map(seen);
          const seenCount = flags.filter(Boolean).length;
          truth[target.id] = {
            truth: flags.every(Boolean) ? "visible" : flags.some(Boolean) ? "borderline" : "occluded",
            majority:
              seenCount * 2 > flags.length || (seenCount * 2 === flags.length && seen(centre)) ? "visible" : "occluded",
            centre: seen(centre) ? "visible" : "occluded",
            facing: centre.facing,
            x: centre.x,
            y: centre.y,
            inFront: centre.inFront,
          };
        }

        // ---- 4. the mesh test, which sees the mesh of this picture and nothing else ---------
        const detection = detections[name];
        const faceFound = detection.faces > 0 && detection.landmarks !== null;
        const vertices = faceFound ? toVertices(detection) : null;
        const measures = vertices ? measureVisibility(vertices, triangles, frontSign) : null;

        const confusion: PoseResult["confusion"] = {};
        if (measures) {
          for (const rule of RULES) {
            const verdicts = measures.map((measure) => classifyVertex(measure, rule.rule(ipd)));
            const cell = { vertex: emptyConfusion(), landmark: emptyConfusion() };
            for (const target of targets) {
              const state = truth[target.id].truth;
              if (state === null) continue;
              tally(cell[target.kind], state, combineVerdicts(target.vertices.map((index) => verdicts[index])));
            }
            confusion[rule.id] = cell;
          }
        }

        const errors = vertices
          ? targets
              .filter((target) => target.kind === "vertex" && truth[target.id].truth === "visible")
              .map((target) =>
                Math.hypot(
                  vertices[target.vertices[0]].x - truth[target.id].x!,
                  vertices[target.vertices[0]].y - truth[target.id].y!,
                ),
              )
          : [];
        const matrixPose = detection.matrix ? poseFromMatrix(detection.matrix) : null;
        results.push({
          name,
          pose: images[name].pose,
          faceFound,
          matrixYaw: matrixPose ? matrixPose.yaw : null,
          canthalYaw: vertices
            ? (Math.atan2(vertices[263].z - vertices[33].z, vertices[263].x - vertices[33].x) * 180) / Math.PI
            : null,
          truth,
          vertices,
          measures,
          placementErrorPercent: errors.length ? (mean(errors)! / ipd) * 100 : null,
          confusion,
        });
      }
    } finally {
      await renderer.close();
    }

    // ---- self-checks of the ground truth ----------------------------------------------------
    const frontalResult = results.find((result) => result.name === FRONTAL)!;
    const anchored = targets.filter((target) => spots[target.first] !== null);
    const unanchored = targets.filter((target) => spots[target.first] === null);
    for (const target of anchored) {
      const back = frontalResult.truth[target.id];
      // Traced from this very picture: the spot must land on the pixel it came from and be seen there.
      expect(Math.hypot(back.x! - target.pixel[0], back.y! - target.pixel[1]), `${target.id} round trip`).toBeLessThan(
        0.05,
      );
      expect(back.centre, `${target.id} is seen where it was traced`).toBe("visible");
    }
    expect(anchored.filter((target) => target.kind === "vertex").length).toBeGreaterThan(400);

    // ---- 5. tables ---------------------------------------------------------------------------
    const withFace = results.filter((result) => result.faceFound);
    type TruthMode = "unanimous" | "majority" | "centre";
    const truthIn = (state: TargetTruth, mode: TruthMode): Truth | null =>
      mode === "unanimous" ? state.truth : mode === "majority" ? state.majority : state.centre;

    /** Every pose with a face, one rule, one reading of the truth; optionally with the regressed depth stretched. */
    const compare = (
      rule: VisibilityRule,
      mode: TruthMode,
      depthScale = 1,
      only: (result: PoseResult) => boolean = () => true,
    ) => {
      const sum = { vertex: emptyConfusion(), landmark: emptyConfusion() };
      for (const result of withFace.filter(only)) {
        const measures =
          depthScale === 1
            ? result.measures!
            : measureVisibility(
                result.vertices!.map((vertex) => ({ ...vertex, z: vertex.z * depthScale })),
                triangles,
                frontSign,
              );
        const verdicts = measures.map((measure) => classifyVertex(measure, rule));
        for (const target of targets) {
          const state = truthIn(result.truth[target.id], mode);
          if (state === null) continue;
          tally(sum[target.kind], state, combineVerdicts(target.vertices.map((index) => verdicts[index])));
        }
      }
      return sum;
    };
    const pooled = (
      ruleId: string,
      kind: "vertex" | "landmark",
      only: (result: PoseResult) => boolean = () => true,
    ): Confusion =>
      withFace
        .filter(only)
        .reduce((sum, result) => addConfusion(sum, result.confusion[ruleId][kind]), emptyConfusion());
    const falseVisibleOf = (c: Confusion): string =>
      `${count(c.falseVisible, c.falseVisible + c.occludedCorrect)} (${share(c.falseVisible, c.falseVisible + c.occludedCorrect)})`;
    const falseOccludedOf = (c: Confusion): string =>
      `${count(c.falseOccluded, c.falseOccluded + c.visibleCorrect)} (${share(c.falseOccluded, c.falseOccluded + c.visibleCorrect)})`;

    const truthCounts = (result: PoseResult, kind: Target["kind"]) => {
      const states = targets.filter((target) => target.kind === kind).map((target) => result.truth[target.id].truth);
      return {
        visible: states.filter((state) => state === "visible").length,
        occluded: states.filter((state) => state === "occluded").length,
        borderline: states.filter((state) => state === "borderline").length,
      };
    };

    // Which half of the design rule finds a truly hidden vertex, and how far behind the occluder the missed ones are.
    const caughtBy = { both: 0, trianglesOnly: 0, depthOnly: 0, neither: 0 };
    const DEPTH_BINS = ["under 10 %", "10 … 20 %", "20 … 50 %", "over 50 %"] as const;
    const depthBin = (percentOfIpd: number): (typeof DEPTH_BINS)[number] =>
      percentOfIpd < 10
        ? "under 10 %"
        : percentOfIpd < 20
          ? "10 … 20 %"
          : percentOfIpd < 50
            ? "20 … 50 %"
            : "over 50 %";
    const hiddenByDepth = Object.fromEntries(DEPTH_BINS.map((bin) => [bin, { hidden: 0, calledVisible: 0 }])) as Record<
      (typeof DEPTH_BINS)[number],
      { hidden: number; calledVisible: number }
    >;
    // Truly seen vertices the design rule hides, by how squarely the scan's surface faces the camera there.
    const FACING_BINS = ["facing ≥ 0.5", "0.2 … 0.5", "< 0.2 (nearly edge-on)"] as const;
    const facingBin = (facing: number): (typeof FACING_BINS)[number] =>
      facing >= 0.5 ? "facing ≥ 0.5" : facing >= 0.2 ? "0.2 … 0.5" : "< 0.2 (nearly edge-on)";
    const seenByFacing = Object.fromEntries(FACING_BINS.map((bin) => [bin, { seen: 0, calledHidden: 0 }])) as Record<
      (typeof FACING_BINS)[number],
      { seen: number; calledHidden: number }
    >;
    const falseVisibleVertices = new Map<string, number>();
    // Where on the face the wrong answers are: the FaceLab landmark nearest to the vertex in the frontal picture,
    // and whether that side of the face is turned towards the camera or away from it.
    const landmarkTargets = targets.filter((target) => target.kind === "landmark");
    const sideOfLandmark = new Map<string, LandmarkSide>(
      LANDMARK_CATALOG.map((def) => [def.id, def.side as LandmarkSide]),
    );
    const turnedSide = (side: LandmarkSide, yaw: number): string =>
      side === "midline" ? "midline" : yaw === 0 ? "no turn" : side === farSideAt(yaw) ? "far side" : "near side";
    const nearestLandmark = new Map<string, string>();
    for (const target of targets) {
      if (target.kind !== "vertex") continue;
      let best = landmarkTargets[0];
      for (const candidate of landmarkTargets) {
        if (
          Math.hypot(candidate.pixel[0] - target.pixel[0], candidate.pixel[1] - target.pixel[1]) <
          Math.hypot(best.pixel[0] - target.pixel[0], best.pixel[1] - target.pixel[1])
        )
          best = candidate;
      }
      nearestLandmark.set(target.id, best.id);
    }
    const placeOf = (target: Target, yaw: number): string => {
      const landmark = nearestLandmark.get(target.id)!;
      return `${landmark.replace(/\.[lr]$/, "")}, ${turnedSide(sideOfLandmark.get(landmark)!, yaw)}`;
    };
    const falseVisibleAt = new Map<string, number>();
    const falseOccludedAt = new Map<string, number>();
    const bump = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
    for (const result of withFace) {
      for (const target of targets) {
        if (target.kind !== "vertex") continue;
        const state = result.truth[target.id];
        const measure = result.measures![target.vertices[0]];
        if (measure.triangles === 0 || state.truth === null || state.truth === "borderline") continue;
        const byTriangles = classifyVertex(measure, { leastFacing: 0 }) === "hidden";
        const byDepth = classifyVertex(measure, { depthBehind: 0 }) === "hidden";
        if (state.truth === "occluded") {
          caughtBy[
            byTriangles && byDepth ? "both" : byTriangles ? "trianglesOnly" : byDepth ? "depthOnly" : "neither"
          ] += 1;
          // How far in front of the spot the camera's ray is stopped, as a share of the interpupillary distance.
          const bin =
            hiddenByDepth[
              depthBin((Math.abs(state.inFront ?? Number.POSITIVE_INFINITY) / scale!.unitsPerPixel / ipd) * 100)
            ];
          bin.hidden += 1;
          if (!byTriangles && !byDepth) {
            bin.calledVisible += 1;
            bump(falseVisibleVertices, target.id);
            bump(falseVisibleAt, placeOf(target, result.pose.yaw));
          }
        } else {
          const bin = seenByFacing[facingBin(state.facing!)];
          bin.seen += 1;
          if (byTriangles || byDepth) {
            bin.calledHidden += 1;
            bump(falseOccludedAt, placeOf(target, result.pose.yaw));
          }
        }
      }
    }

    // Per landmark, under the design rule. The side is the subject's own, as the catalogue names it.
    const designVerdict = (result: PoseResult, target: Target): MeshVerdict =>
      combineVerdicts(target.vertices.map((index) => classifyVertex(result.measures![index], DESIGN_RULE)));
    const reasonOf = (result: PoseResult, target: Target): string => {
      const measures = target.vertices.map((index) => result.measures![index]);
      const byTriangles = measures.some((measure) => classifyVertex(measure, { leastFacing: 0 }) === "hidden");
      const byDepth = measures.some((measure) => classifyVertex(measure, { depthBehind: 0 }) === "hidden");
      return byTriangles && byDepth ? "both" : byTriangles ? "a triangle faces away" : "something in front";
    };
    const landmarkRows = targets
      .filter((target) => target.kind === "landmark")
      .map((target) => {
        const row = {
          id: target.id,
          side: sideOfLandmark.get(target.id)!,
          anchored: spots[target.first] !== null,
          judged: true,
          occludedPoses: 0,
          falseVisible: [] as string[],
          visiblePoses: 0,
          falseOccluded: [] as string[],
          falseOccludedWhy: {} as Record<string, number>,
          borderline: 0,
          /** The same two lists when every case is counted, by the majority of the nine traces. */
          falseVisibleByMajority: [] as string[],
          falseOccludedByMajority: [] as string[],
        };
        for (const result of withFace) {
          const state = result.truth[target.id].truth;
          const verdict = designVerdict(result, target);
          if (verdict === "not-judged") {
            row.judged = false;
            continue;
          }
          const where = `${result.name} (${turnedSide(row.side, result.pose.yaw)})`;
          if (result.truth[target.id].majority === "occluded" && verdict === "visible")
            row.falseVisibleByMajority.push(where);
          if (result.truth[target.id].majority === "visible" && verdict === "hidden")
            row.falseOccludedByMajority.push(where);
          if (state === "borderline") row.borderline += 1;
          else if (state === "occluded") {
            row.occludedPoses += 1;
            if (verdict === "visible") row.falseVisible.push(result.name);
          } else if (state === "visible") {
            row.visiblePoses += 1;
            if (verdict === "hidden") {
              row.falseOccluded.push(result.name);
              const why = reasonOf(result, target);
              row.falseOccludedWhy[why] = (row.falseOccludedWhy[why] ?? 0) + 1;
            }
          }
        }
        return row;
      });

    // ---- the pose table of §5.1 next to the mesh test ------------------------------------------
    for (const target of landmarkTargets) {
      // Every mapped landmark has a row, and the table hides nothing in a frontal picture.
      expect(tableVerdict(target.id, sideOfLandmark.get(target.id)!, 0)).toBe("visible");
      estimatedFromOf(target.id, sideOfLandmark.get(target.id)!);
    }
    // "Far side" is taken from the renderer's convention; the truth has to bear it out.
    for (const result of results) {
      if (result.pose.pitch !== 0 || Math.abs(result.pose.yaw) < 30) continue;
      const hiddenOn = (side: LandmarkSide) =>
        landmarkTargets.filter(
          (target) => sideOfLandmark.get(target.id) === side && result.truth[target.id].majority === "occluded",
        ).length;
      const far = farSideAt(result.pose.yaw)!;
      expect(hiddenOn(far), `${result.name}: more is hidden on the far side`).toBeGreaterThan(
        hiddenOn(far === "left" ? "right" : "left"),
      );
    }

    type Combined = {
      table: Confusion;
      mesh: Confusion;
      both: Confusion;
      meshCatches: number;
      meshMisses: number;
      meshCosts: number;
      meshKeeps: number;
    };
    const combine = (mode: TruthMode): Combined => {
      const sum: Combined = {
        table: emptyConfusion(),
        mesh: emptyConfusion(),
        both: emptyConfusion(),
        meshCatches: 0,
        meshMisses: 0,
        meshCosts: 0,
        meshKeeps: 0,
      };
      for (const result of withFace) {
        for (const target of landmarkTargets) {
          const state = truthIn(result.truth[target.id], mode);
          const mesh = designVerdict(result, target);
          // The pupils are not part of the triangulation; they are left out so that all three columns count the same points.
          if (state === null || mesh === "not-judged") continue;
          const byTable = tableVerdict(target.id, sideOfLandmark.get(target.id)!, result.pose.yaw);
          tally(sum.table, state, byTable);
          tally(sum.mesh, state, mesh);
          tally(sum.both, state, byTable === "visible" && mesh === "visible" ? "visible" : "hidden");
          if (byTable !== "visible" || state === "borderline") continue;
          if (state === "occluded") sum[mesh === "hidden" ? "meshCatches" : "meshMisses"] += 1;
          else sum[mesh === "hidden" ? "meshCosts" : "meshKeeps"] += 1;
        }
      }
      return sum;
    };
    const combined = { unanimous: combine("unanimous"), majority: combine("majority") };

    // Hidden landmarks that the table (with the true turn) and the mesh test both call visible.
    const escapes: string[] = [];
    for (const result of withFace) {
      for (const target of landmarkTargets) {
        if (result.truth[target.id].majority !== "occluded" || designVerdict(result, target) !== "visible") continue;
        if (tableVerdict(target.id, sideOfLandmark.get(target.id)!, result.pose.yaw) !== "visible") continue;
        const side = sideOfLandmark.get(target.id)!;
        escapes.push(
          `\`${target.id}\` at ${result.name} (${turnedSide(side, result.pose.yaw)}${result.truth[target.id].truth === "borderline" ? ", borderline" : ""})`,
        );
      }
    }

    // From which turn the scan hides each landmark, read off the yaw-only poses (also those without a detected face).
    const yawOnly = results.filter((result) => result.pose.pitch === 0 && result.pose.yaw !== 0);
    const firstHidden = (target: Target, turns: PoseResult[]): string => {
      const sorted = [...turns].sort((a, b) => Math.abs(a.pose.yaw) - Math.abs(b.pose.yaw));
      const index = sorted.findIndex((result) => result.truth[target.id].majority === "occluded");
      if (index < 0) return "—";
      const later = sorted.slice(index);
      const seenAgain = later.filter((result) => result.truth[target.id].majority === "visible").length;
      return `${Math.abs(sorted[index].pose.yaw)}°${seenAgain ? ` (seen again at ${seenAgain} larger turn${seenAgain > 1 ? "s" : ""})` : ""}`;
    };
    const hiddenFromRows = landmarkTargets.map((target) => {
      const side = sideOfLandmark.get(target.id)!;
      const positive = yawOnly.filter((result) => result.pose.yaw > 0);
      const negative = yawOnly.filter((result) => result.pose.yaw < 0);
      if (side === "midline")
        return [
          target.id,
          "midline",
          `${MIDLINE_ESTIMATED_FROM}°`,
          `${firstHidden(target, positive)} / ${firstHidden(target, negative)}`,
          "—",
        ];
      const farTurns = side === "left" ? positive : negative;
      const nearTurns = side === "left" ? negative : positive;
      return [
        target.id,
        side,
        `${estimatedFromOf(target.id, side)}°`,
        firstHidden(target, farTurns),
        firstHidden(target, nearTurns),
      ];
    });

    // ---- pictures: the truth, and the outcome of the design rule ------------------------------
    const pictures: string[] = [];
    for (const yaw of [0, 20, -20, 40, -40, 60, -60]) {
      const result = results.find((candidate) => candidate.name === poseName({ yaw }));
      if (!result) continue;
      const truthColour = { visible: "#22c55e", occluded: "#ef4444", borderline: "#facc15" } as const;
      const truthMarks = targets
        .filter((target) => target.kind === "vertex" && result.truth[target.id].truth !== null)
        .map((target): [number, number, string, number, boolean] => [
          result.truth[target.id].x!,
          result.truth[target.id].y!,
          truthColour[result.truth[target.id].truth!],
          3,
          true,
        ]);
      const save = async (file: string, marks: [number, number, string, number, boolean][], caption: string) => {
        const dataUrl = await page.evaluate(
          (url: string, list: [number, number, string, number, boolean][], text: string) =>
            (window as unknown as DetectorWindow).detector.overlay(url, list, text),
          imageUrl(result.name),
          marks,
          caption,
        );
        writeFileSync(path.join(OUT, file), Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64"));
        pictures.push(file);
      };
      await save(
        `truth-yaw${yaw}.png`,
        truthMarks,
        `${result.name} — where the frontal mesh's spots are on the scan\ngreen seen · red hidden · yellow borderline`,
      );
      if (!result.faceFound) continue;
      const vertices = toVertices(detections[result.name]);
      const outcomeMarks = targets
        .filter((target) => target.kind === "vertex")
        .map((target): [number, number, string, number, boolean] => {
          const vertex = vertices[target.vertices[0]];
          const state = result.truth[target.id].truth;
          const verdict = designVerdict(result, target);
          if (verdict === "not-judged" || state === null) return [vertex.x, vertex.y, "#ffffff", 3, false];
          if (state === "borderline") return [vertex.x, vertex.y, "#9ca3af", 2, true];
          if (state === "visible")
            return verdict === "visible"
              ? [vertex.x, vertex.y, "#22c55e", 3, true]
              : [vertex.x, vertex.y, "#f97316", 5, true];
          return verdict === "hidden"
            ? [vertex.x, vertex.y, "#3b82f6", 3, true]
            : [vertex.x, vertex.y, "#ef4444", 5, true];
        });
      await save(
        `outcome-yaw${yaw}.png`,
        outcomeMarks,
        `${result.name} — the detector's vertices, judged by the mesh test (§5.2 as written)\ngreen seen, called visible · blue hidden, called hidden · RED hidden, called visible · ORANGE seen, called hidden · grey borderline`,
      );
    }
    const closed = await page.evaluate(() => (window as unknown as DetectorWindow).detector.close());
    await page.close();

    // ---- report ----------------------------------------------------------------------------
    const design = compare(DESIGN_RULE, "unanimous");
    const lines: string[] = [];
    const table = (header: string[], rows: (string | number)[][]) => {
      lines.push(
        `| ${header.join(" | ")} |`,
        `| ${header.map((_, index) => (index === 0 ? "---" : "---:")).join(" | ")} |`,
        ...rows.map((row) => `| ${row.join(" | ")} |`),
        "",
      );
    };

    lines.push(
      "# Mesh visibility experiment — raw report",
      "",
      `Generated ${new Date().toISOString()} by \`npm run exp:visibility\`. One rendered head scan; the method is described at the top of \`e2e/visibility/mesh-visibility.exp.ts\`.`,
      "",
      "*False-visible*: truly hidden, called visible — counted against all truly hidden. *False-occluded*: truly seen, called hidden — counted against all truly seen.",
      "",
      "## Setting",
      "",
    );
    table(
      ["", ""],
      [
        ["@mediapipe/tasks-vision", libraryVersion],
        ["delegate", settings.delegate],
        ["model", `${MODEL.name} sha256 ${MODEL.sha256.slice(0, 12)}…`],
        ["browser", `${await browser.version()} (${chrome.source}), GPU mode ${env.gpu}`],
        ["machine", `${os.cpus()[0]?.model ?? "unknown"}, ${os.platform()} ${os.arch()}, node ${process.version}`],
        [
          "pictures",
          `${IMAGE_SIZE} × ${IMAGE_SIZE} px; ${Object.keys(POSES).length} poses; a face was found in ${withFace.length}`,
        ],
        [
          "triangulation",
          `${topology.triangles} triangles, ${topology.vertices} vertices, ${topology.boundaryEdges} rim edges, ${topology.inconsistentEdges} inconsistently wound`,
        ],
        ["scan", `${scale!.triangles} triangles; one pixel is ${scale!.unitsPerPixel.toFixed(5)} scene units`],
        ["interpupillary distance, frontal", `${ipd.toFixed(1)} px`],
        [
          "traces per point",
          `${SAMPLES}: its pixel and ${SAMPLES - 1} on a circle of ${radius.toFixed(2)} px (${settings.radiusPercent} % of the interpupillary distance)`,
        ],
        [
          "vertices with a spot on the scan",
          `${anchored.filter((t) => t.kind === "vertex").length} of 478 (no spot: ${
            unanchored
              .filter((t) => t.kind === "vertex")
              .map((t) => t.id)
              .join(", ") || "none"
          })`,
        ],
        [
          "landmarks with a spot on the scan",
          `${anchored.filter((t) => t.kind === "landmark").length} of ${targets.filter((t) => t.kind === "landmark").length} (no spot: ${
            unanchored
              .filter((t) => t.kind === "landmark")
              .map((t) => t.id)
              .join(", ") || "none"
          })`,
        ],
        ["frontal mesh: vertices whose normal faces the viewer", `${frontalFacing} of ${topology.vertices}`],
      ],
    );

    lines.push(
      "## Poses",
      "",
      `Truth counts are mesh vertices: all nine traces seen, all nine hidden, or mixed (borderline). *Landmarks hidden*: of the ${landmarkTargets.length} FaceLab landmarks the mesh maps, those whose centre trace is hidden. *Placement error*: mean distance between a truly seen vertex as the detector placed it and its traced spot, in percent of the interpupillary distance. The two yaw columns are what the detector's output reads for a known turn — raw readings, nothing is fitted to them here.`,
      "",
    );
    table(
      [
        "Pose",
        "Face",
        "Yaw from matrix",
        "Yaw from outer canthi",
        "Seen",
        "Hidden",
        "Borderline",
        "Landmarks hidden",
        "Placement error",
      ],
      results.map((result) => {
        const counts = truthCounts(result, "vertex");
        const landmarksHidden = landmarkTargets.filter(
          (target) => result.truth[target.id].centre === "occluded",
        ).length;
        return [
          result.name,
          result.faceFound ? "yes" : "**no**",
          fixed(result.matrixYaw),
          fixed(result.canthalYaw),
          counts.visible,
          counts.occluded,
          counts.borderline,
          landmarksHidden,
          result.placementErrorPercent === null ? "—" : `${fixed(result.placementErrorPercent)} %`,
        ];
      }),
    );

    lines.push(
      "## The rule as written in §5.2 — summary",
      "",
      "Three readings of the same nine traces per point. Only the first has a borderline class, which it leaves out.",
      "",
    );
    table(
      [
        "Truth taken from",
        "Vertices false-visible",
        "Vertices false-occluded",
        "Landmarks false-visible",
        "Landmarks false-occluded",
      ],
      (
        [
          ["all nine traces agree (borderline left out)", "unanimous"],
          ["the majority of the nine", "majority"],
          ["the centre trace alone", "centre"],
        ] as [string, TruthMode][]
      ).map(([label, mode]) => {
        const c = compare(DESIGN_RULE, mode);
        return [
          label,
          falseVisibleOf(c.vertex),
          falseOccludedOf(c.vertex),
          falseVisibleOf(c.landmark),
          falseOccludedOf(c.landmark),
        ];
      }),
    );
    {
      const borderline = { vertex: design.vertex.borderline, landmark: design.landmark.borderline };
      const judged = (c: Confusion) =>
        c.visibleCorrect + c.falseOccluded + c.occludedCorrect + c.falseVisible + c.borderline;
      lines.push(
        `Borderline, left out of the first row: ${count(borderline.vertex, judged(design.vertex))} vertex-poses (${share(borderline.vertex, judged(design.vertex))}), ${count(borderline.landmark, judged(design.landmark))} landmark-poses (${share(borderline.landmark, judged(design.landmark))}).`,
        "",
      );
    }

    lines.push("## The rule as written, per pose", "", "Truth: all nine traces agree.", "");
    table(
      [
        "Pose",
        "Vertices false-visible",
        "Vertices false-occluded",
        "Landmarks false-visible",
        "Landmarks false-occluded",
      ],
      withFace.map((result) => {
        const v = result.confusion.design.vertex;
        const l = result.confusion.design.landmark;
        return [
          result.name,
          count(v.falseVisible, v.falseVisible + v.occludedCorrect),
          count(v.falseOccluded, v.falseOccluded + v.visibleCorrect),
          count(l.falseVisible, l.falseVisible + l.occludedCorrect),
          count(l.falseOccluded, l.falseOccluded + l.visibleCorrect),
        ];
      }),
    );

    lines.push("## The rule as written, by size of the turn", "", "Truth: all nine traces agree.", "");
    table(
      [
        "|yaw|",
        "Vertices false-visible",
        "Vertices false-occluded",
        "Landmarks false-visible",
        "Landmarks false-occluded",
      ],
      [...BANDS, "all"].map((band) => {
        const only = (result: PoseResult) => band === "all" || yawBand(result.pose.yaw) === band;
        const v = pooled("design", "vertex", only);
        const l = pooled("design", "landmark", only);
        return [band, falseVisibleOf(v), falseOccludedOf(v), falseVisibleOf(l), falseOccludedOf(l)];
      }),
    );

    lines.push(
      "## Every rule tried, all poses pooled",
      "",
      "The whole list was written down before the first run; only the second row is the proposal. Picking the best-looking row afterwards would be a choice made on this one head. Truth: all nine traces agree; in brackets, the majority of the nine.",
      "",
    );
    table(
      [
        "Rule: a vertex is hidden when…",
        "Vertices false-visible",
        "Vertices false-occluded",
        "Landmarks false-visible",
        "Landmarks false-occluded",
      ],
      RULES.map((rule) => {
        const a = compare(rule.rule(ipd), "unanimous");
        const b = compare(rule.rule(ipd), "majority");
        const cell = (x: Confusion, y: Confusion, key: "falseVisible" | "falseOccluded") => {
          const whole = (c: Confusion) =>
            key === "falseVisible" ? c.falseVisible + c.occludedCorrect : c.falseOccluded + c.visibleCorrect;
          return `${share(x[key], whole(x))} (${share(y[key], whole(y))})`;
        };
        return [
          rule.label,
          cell(a.vertex, b.vertex, "falseVisible"),
          cell(a.vertex, b.vertex, "falseOccluded"),
          cell(a.landmark, b.landmark, "falseVisible"),
          cell(a.landmark, b.landmark, "falseOccluded"),
        ];
      }),
    );

    lines.push(
      "## If the regressed depth had another scale",
      "",
      'MediaPipe states that z "uses roughly the same scale as x" and that smaller is nearer. Every z is multiplied by a factor before the test; −1 swaps nearer and farther. The rule as written compares signs only, so no positive factor can change it; the second rule has thresholds (a triangle with a facing cosine ≤ 0.2, or more than 2 % of the interpupillary distance behind a covering triangle). Vertices; truth: all nine traces agree.',
      "",
    );
    table(
      [
        "z multiplied by",
        "As written: false-visible",
        "As written: false-occluded",
        "With thresholds: false-visible",
        "With thresholds: false-occluded",
      ],
      DEPTH_SCALES.map((factor) => {
        const written = compare(DESIGN_RULE, "unanimous", factor).vertex;
        const thresholds = compare(THRESHOLD_RULE(ipd), "unanimous", factor).vertex;
        return [
          factor === 1 ? "1 (as returned)" : factor === -1 ? "−1 (nearer and farther swapped)" : String(factor),
          falseVisibleOf(written),
          falseOccludedOf(written),
          falseVisibleOf(thresholds),
          falseOccludedOf(thresholds),
        ];
      }),
    );

    lines.push("## Which half of the rule finds a hidden vertex", "", "Truth: all nine traces hidden.", "");
    const hiddenTotal = caughtBy.both + caughtBy.trianglesOnly + caughtBy.depthOnly + caughtBy.neither;
    table(
      ["Truly hidden vertices (all poses)", "Count", "Share"],
      [
        ["found by both halves", caughtBy.both, share(caughtBy.both, hiddenTotal)],
        [
          "found only because a triangle around it faces away",
          caughtBy.trianglesOnly,
          share(caughtBy.trianglesOnly, hiddenTotal),
        ],
        ["found only because something lies in front", caughtBy.depthOnly, share(caughtBy.depthOnly, hiddenTotal)],
        ["found by neither — false-visible", caughtBy.neither, share(caughtBy.neither, hiddenTotal)],
      ],
    );

    lines.push(
      "## Hidden vertices called visible, by how far behind something they are",
      "",
      "On the scan: the distance between the vertex's spot and the surface that stops the camera's ray, in percent of the interpupillary distance.",
      "",
    );
    table(
      ["Behind the occluder by", "Truly hidden", "Called visible", "Rate"],
      DEPTH_BINS.map((bin) => [
        bin,
        hiddenByDepth[bin].hidden,
        hiddenByDepth[bin].calledVisible,
        share(hiddenByDepth[bin].calledVisible, hiddenByDepth[bin].hidden),
      ]),
    );
    lines.push(
      `Vertices called visible while hidden, with the number of poses: ${
        [...falseVisibleVertices.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([id, n]) => `${id.slice(1)}×${n}`)
          .join(", ") || "none"
      }.`,
      "",
    );

    const whereRows = (map: Map<string, number>, limit: number): (string | number)[][] => {
      const sorted = [...map.entries()].sort((a, b) => b[1] - a[1]);
      const total = sorted.reduce((sum, [, n]) => sum + n, 0);
      const shown = sorted.slice(0, limit);
      const rest = sorted.slice(limit).reduce((sum, [, n]) => sum + n, 0);
      return [
        ...shown.map(([place, n]) => [place, n, share(n, total)]),
        ...(rest ? [["elsewhere", rest, share(rest, total)]] : []),
      ];
    };
    lines.push(
      "## Where the wrong answers are",
      "",
      "By the FaceLab landmark nearest to the vertex in the frontal picture, and whether that side of the face is turned towards the camera (near) or away (far). Truth: all nine traces agree.",
      "",
    );
    table(["Hidden vertices called visible, near…", "Readings", "Share"], whereRows(falseVisibleAt, 12));
    table(["Seen vertices called hidden, near…", "Readings", "Share"], whereRows(falseOccludedAt, 12));

    lines.push(
      "## Seen vertices called hidden, by how the skin faces the camera",
      "",
      "The cosine is taken from the scan at the vertex's spot: 1 squarely towards the camera, 0 edge-on.",
      "",
    );
    table(
      ["Scan surface", "Truly seen", "Called hidden", "Rate"],
      FACING_BINS.map((bin) => [
        bin,
        seenByFacing[bin].seen,
        seenByFacing[bin].calledHidden,
        share(seenByFacing[bin].calledHidden, seenByFacing[bin].seen),
      ]),
    );

    lines.push(
      "## FaceLab landmarks under the rule as written",
      "",
      `Poses with a face: ${withFace.length}. A landmark built from two vertices is hidden as soon as one of them is. Truth: all nine traces agree; the rest is borderline.`,
      "",
    );
    table(
      ["Landmark", "Side", "Poses truly hidden", "…called visible", "Poses truly seen", "…called hidden", "Borderline"],
      landmarkRows.map((row) =>
        !row.anchored
          ? [row.id, row.side, "no spot on the scan", "", "", "", ""]
          : !row.judged
            ? [row.id, row.side, "not judged: not part of the triangulation", "", "", "", ""]
            : [
                row.id,
                row.side,
                row.occludedPoses,
                row.falseVisible.length,
                row.visiblePoses,
                row.falseOccluded.length,
                row.borderline,
              ],
      ),
    );
    const listed = (key: "falseVisible" | "falseOccluded") =>
      landmarkRows
        .filter((row) => row[key].length > 0)
        .map(
          (row) =>
            `- \`${row.id}\` (${row[key].length}): ${row[key].join("; ")}${
              key === "falseOccluded"
                ? ` — ${Object.entries(row.falseOccludedWhy)
                    .map(([why, n]) => `${why} ×${n}`)
                    .join(", ")}`
                : ""
            }`,
        );
    lines.push(
      "### Hidden landmarks called visible, with the poses",
      "",
      ...(listed("falseVisible").length ? listed("falseVisible") : ["none"]),
      "",
    );
    lines.push(
      "### Seen landmarks called hidden, with the poses and the half of the rule that hid them",
      "",
      ...(listed("falseOccluded").length ? listed("falseOccluded") : ["none"]),
      "",
    );
    const byMajority = (key: "falseVisibleByMajority" | "falseOccludedByMajority") =>
      landmarkRows
        .filter((row) => row[key].length > 0)
        .map((row) => `- \`${row.id}\` (${row[key].length}): ${row[key].join("; ")}`);
    lines.push(
      "### Counting every case by the majority of the nine traces: hidden landmarks called visible",
      "",
      ...(byMajority("falseVisibleByMajority").length ? byMajority("falseVisibleByMajority") : ["none"]),
      "",
    );
    lines.push(
      "### Counting every case by the majority of the nine traces: seen landmarks called hidden",
      "",
      ...(byMajority("falseOccludedByMajority").length ? byMajority("falseOccludedByMajority") : ["none"]),
      "",
    );

    lines.push(
      "## Next to the pose table of the design (§5.1)",
      "",
      "The design calls a landmark `visible` only when the pose table and the mesh test both do. Here the table is given the **true** turn — its best case — and its starting thresholds, which were derived from an earlier sweep of this same scan. FaceLab landmarks, poses with a face, pupils left out (the mesh test cannot judge them).",
      "",
    );
    table(
      ["Truth taken from", "Test", "Landmarks false-visible", "Landmarks false-occluded"],
      (
        [
          ["all nine traces agree", combined.unanimous],
          ["the majority of the nine", combined.majority],
        ] as [string, Combined][]
      ).flatMap(([label, c]) => [
        [label, "pose table alone", falseVisibleOf(c.table), falseOccludedOf(c.table)],
        [label, "mesh test alone", falseVisibleOf(c.mesh), falseOccludedOf(c.mesh)],
        [label, "both must say visible (the design)", falseVisibleOf(c.both), falseOccludedOf(c.both)],
      ]),
    );
    table(
      ["Where the pose table says visible, the mesh test…", "all nine agree", "majority"],
      [
        [
          "finds a truly hidden landmark the table missed",
          combined.unanimous.meshCatches,
          combined.majority.meshCatches,
        ],
        ["misses it as well — the point stays `visible`", combined.unanimous.meshMisses, combined.majority.meshMisses],
        ["hides a truly seen landmark — the added cost", combined.unanimous.meshCosts, combined.majority.meshCosts],
        ["leaves a truly seen landmark alone", combined.unanimous.meshKeeps, combined.majority.meshKeeps],
      ],
    );
    lines.push(
      `Hidden for most of the nine traces, and called visible by both: ${escapes.length ? escapes.join("; ") : "none"}.`,
      "",
    );

    lines.push(
      "## From which turn the scan hides a landmark",
      "",
      `The smallest turn in the sweep (steps of ${settings.yawStep}°, up to ${settings.yawMax}°, no pitch) at which most of the nine traces are hidden — whether or not a face was detected at that turn. "—": never in the sweep. For a midline landmark: turn to the positive / to the negative side.`,
      "",
    );
    table(
      ["Landmark", "Side", "§5.1: `estimated` from", "On the far side, hidden from", "On the near side, hidden from"],
      hiddenFromRows,
    );

    lines.push(
      "## Pictures",
      "",
      ...pictures.map((file) => `- ${file}`),
      "",
      "They show the scan of a real person: not for the repository.",
      "",
    );
    if (pageErrors.length || closed)
      lines.push(
        "## Page errors",
        "",
        ...pageErrors.map((error) => `- ${error}`),
        ...(closed ? [`- close: ${closed}`] : []),
        "",
      );

    writeFileSync(path.join(OUT, "report.md"), lines.join("\n"));
    writeFileSync(
      path.join(OUT, "results.json"),
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          settings,
          libraryVersion,
          topology,
          frontSign,
          interpupillaryPx: ipd,
          radiusPx: radius,
          scan: scale!,
          rules: RULES.map((rule) => ({ id: rule.id, label: rule.label, family: rule.family, rule: rule.rule(ipd) })),
          targets: targets.map((target) => ({
            id: target.id,
            kind: target.kind,
            vertices: target.vertices,
            pixel: target.pixel,
            anchored: spots[target.first] !== null,
            frontalFacing: spots[target.first]?.facing ?? null,
          })),
          poses: results.map((result) => ({
            ...result,
            vertices: result.vertices?.map((v) => [v.x, v.y, v.z]) ?? null,
            measures: result.measures?.map((m) => [m.triangles, m.facing, m.leastFacing, m.depthBehind]) ?? null,
          })),
          summary: Object.fromEntries(
            (["unanimous", "majority", "centre"] as TruthMode[]).map((mode) => [
              mode,
              Object.fromEntries(RULES.map((rule) => [rule.id, compare(rule.rule(ipd), mode)])),
            ]),
          ),
          depthScale: Object.fromEntries(
            DEPTH_SCALES.map((factor) => [
              factor,
              {
                asWritten: compare(DESIGN_RULE, "unanimous", factor),
                withThresholds: compare(THRESHOLD_RULE(ipd), "unanimous", factor),
              },
            ]),
          ),
          poseTable: { combined, escapes, hiddenFrom: hiddenFromRows },
          caughtBy,
          falseVisibleAt: Object.fromEntries(falseVisibleAt),
          falseOccludedAt: Object.fromEntries(falseOccludedAt),
          hiddenByDepth,
          seenByFacing,
          landmarks: landmarkRows,
        },
        null,
        1,
      ),
    );

    console.log(
      `mesh visibility, §5.2 as written, ${settings.delegate}, ${withFace.length} poses with a face: vertices false-visible ${falseVisibleOf(design.vertex)}, false-occluded ${falseOccludedOf(design.vertex)}; ` +
        `landmarks false-visible ${falseVisibleOf(design.landmark)}, false-occluded ${falseOccludedOf(design.landmark)}. Report: ${path.join(OUT, "report.md")}`,
    );
    // An experiment has no pass mark for its result. It fails only when it could not measure.
    expect(rates(design.vertex).falseVisible).not.toBeNull();
    expect(rates(design.vertex).falseOccluded).not.toBeNull();
    expect(pageErrors).toEqual([]);
  });
});

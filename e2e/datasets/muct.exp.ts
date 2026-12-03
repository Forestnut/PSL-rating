/**
 * Detection measured against hand-placed landmarks on real photographs: the MUCT face database.
 *
 *   FACELAB_MUCT_DIR=/folder npm run eval:muct
 *
 * NOT TO BE RUN FOR NOW. MUCT is "freely available for academic use"; whether this project's use is
 * covered is unresolved (docs/research/real-photo-evaluation.md, §1). The file is kept so the figures in that
 * document can be traced. It is not to be extended — no new condition, landmark or output.
 *
 * The folder holds `jpg/` (the 3755 photographs) and `muct-landmarks/muct76-opencv.csv`, unpacked
 * from https://github.com/StephenMilborrow/muct. Without the variable the run reports itself as
 * skipped. Nothing of the dataset is ever written into the repository: the report and the raw
 * results — two text files, no picture of a photograph — go to `e2e/.artifacts/`, which git ignores.
 *
 * What runs is the project's build of MediaPipe with the app's options and input preparation
 * (`e2e/support/detector/detect.html`) and the app's own mapping from mesh to landmarks
 * (`mapMeshToLandmarks`). The app itself is not driven — that would take hours for a few thousand
 * photographs — so `npm run test:photos` on a handful of the same files is the check that both
 * paths give the same points (see docs/research/real-photo-evaluation.md).
 *
 * An experiment, not a test: nothing passes or fails on the size of an error.
 *
 * Switches: FACELAB_EVAL_DELEGATE (CPU), FACELAB_EVAL_LIMIT (photographs per camera, 0 = all),
 * FACELAB_EVAL_CONDITIONS (comma-separated ids, default all), FACELAB_EVAL_DEGRADED (`subjects`:
 * one frontal photograph per person, the default; `all`: every frontal photograph).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser, Page } from "puppeteer-core";
import { mapMeshToLandmarks, poseFromMatrix } from "@/lib/detection";
import { ARTIFACTS_DIR, E2E_ROOT, REPO_ROOT, env } from "../support/env";
import { launchBrowser, resolveChrome, type ChromeChoice } from "../support/browser";
import { ensureModel } from "../support/fixtures";
import { serveStatic, type StaticServer } from "../support/static-server";
import type { Point } from "../support/landmark-error";
import {
  biasAndScatter,
  distanceToPolyline,
  isCovered,
  otherSide,
  shareAbove,
  summarise,
  transformGeometry,
  type CoverBox,
  type Offset,
  type PictureTransform,
} from "./evaluation";
import {
  MUCT_OUTLINES,
  MUCT_PUPILS,
  MUCT_SIZE,
  MUCT_TO_FACELAB,
  parseMuctCsv,
  referenceLandmarks,
  referenceOutlines,
  sessionKey,
  type MuctCamera,
  type MuctImage,
} from "./muct";

const number = (value: string | undefined, fallback: number): number => {
  const parsed = Number(value);
  return value !== undefined && value !== "" && Number.isFinite(parsed) ? parsed : fallback;
};

const settings = {
  folder: process.env.FACELAB_MUCT_DIR ? path.resolve(process.env.FACELAB_MUCT_DIR) : null,
  delegate: (process.env.FACELAB_EVAL_DELEGATE ?? "CPU") as "CPU" | "GPU",
  limit: number(process.env.FACELAB_EVAL_LIMIT, 0),
  conditions: process.env.FACELAB_EVAL_CONDITIONS
    ? process.env.FACELAB_EVAL_CONDITIONS.split(",").map((id) => id.trim())
    : null,
  degraded: (process.env.FACELAB_EVAL_DEGRADED ?? "subjects") as "subjects" | "all",
};
const csvFile = settings.folder ? path.join(settings.folder, "muct-landmarks", "muct76-opencv.csv") : null;
const imageFolder = settings.folder ? path.join(settings.folder, "jpg") : null;
const available = Boolean(csvFile && imageFolder && existsSync(csvFile) && existsSync(imageFolder));
const OUT = path.join(ARTIFACTS_DIR, "dataset-eval", `muct-${settings.delegate.toLowerCase()}`);

// ---------------------------------------------------------------------------------- conditions

interface Condition {
  id: string;
  label: string;
  /** `all`: every photograph of the five cameras. `frontal`: frontal photographs (see FACELAB_EVAL_DEGRADED). */
  scope: "all" | "frontal";
  /** The change made to the photograph before it is "imported"; may depend on the reference points. */
  transform: (image: MuctImage) => PictureTransform;
  /** A made-up condition, as opposed to something the photographs themselves contain. */
  synthetic: boolean;
}

const at = (image: MuctImage, index: number): Point => image.points[index]!;
const ipdOf = (image: MuctImage): number =>
  Math.hypot(
    at(image, MUCT_PUPILS.right).x - at(image, MUCT_PUPILS.left).x,
    at(image, MUCT_PUPILS.right).y - at(image, MUCT_PUPILS.left).y,
  );

/** Opaque rectangles placed from the reference points of a frontal photograph. */
const covers = {
  /** A dark bar over both eyes, as wide as the face at eye level: sunglasses, roughly. */
  eyes: (image: MuctImage): CoverBox[] => {
    const ipd = ipdOf(image);
    const left = at(image, 0).x;
    const right = at(image, 14).x;
    const y = (at(image, 27).y + at(image, 32).y) / 2;
    return [{ x: left, y: y - 0.3 * ipd, width: right - left, height: 0.6 * ipd, colour: "#111111" }];
  },
  /** Everything from just under the nose down to below the chin: a mask, roughly. */
  lowerFace: (image: MuctImage): CoverBox[] => {
    const ipd = ipdOf(image);
    const left = Math.min(at(image, 2).x, at(image, 3).x);
    const right = Math.max(at(image, 12).x, at(image, 11).x);
    const top = at(image, 41).y + 0.08 * ipd;
    const bottom = at(image, 7).y + 0.15 * ipd;
    return [{ x: left, y: top, width: right - left, height: bottom - top, colour: "#9fb7c9" }];
  },
  /** The picture's left half of the face, from the midline outwards: hair, a hand, the edge of a hood. */
  half: (image: MuctImage): CoverBox[] => {
    const ipd = ipdOf(image);
    const midline = (at(image, MUCT_PUPILS.right).x + at(image, MUCT_PUPILS.left).x) / 2;
    const left = at(image, 0).x - 0.2 * ipd;
    const top = Math.min(at(image, 21).y, at(image, 22).y) - 0.3 * ipd;
    const bottom = at(image, 7).y + 0.15 * ipd;
    return [{ x: left, y: top, width: midline - left, height: bottom - top, colour: "#3a2f28" }];
  },
};

const CONDITIONS: Condition[] = [
  { id: "original", label: "the photograph as it is", scope: "all", transform: () => ({}), synthetic: false },
  {
    id: "mirrored",
    label: "mirrored left to right",
    scope: "all",
    transform: () => ({ mirror: true }),
    synthetic: true,
  },
  {
    id: "size-50",
    label: "half the size (pupils about 45 px apart)",
    scope: "frontal",
    transform: () => ({ scale: 0.5 }),
    synthetic: true,
  },
  {
    id: "size-25",
    label: "a quarter of the size (pupils about 22 px apart)",
    scope: "frontal",
    transform: () => ({ scale: 0.25 }),
    synthetic: true,
  },
  {
    id: "size-12",
    label: "an eighth of the size (pupils about 11 px apart)",
    scope: "frontal",
    transform: () => ({ scale: 0.125 }),
    synthetic: true,
  },
  {
    id: "jpeg-10",
    label: "re-saved as JPEG at quality 10 %",
    scope: "frontal",
    transform: () => ({ jpeg: 0.1 }),
    synthetic: true,
  },
  {
    id: "blur-2",
    label: "blurred, standard deviation 2 px",
    scope: "frontal",
    transform: () => ({ blur: 2 }),
    synthetic: true,
  },
  {
    id: "blur-5",
    label: "blurred, standard deviation 5 px",
    scope: "frontal",
    transform: () => ({ blur: 5 }),
    synthetic: true,
  },
  {
    id: "dark",
    label: "underexposed (brightness × 0.25)",
    scope: "frontal",
    transform: () => ({ brightness: 0.25 }),
    synthetic: true,
  },
  {
    id: "very-dark",
    label: "strongly underexposed (brightness × 0.08)",
    scope: "frontal",
    transform: () => ({ brightness: 0.08 }),
    synthetic: true,
  },
  {
    id: "bright",
    label: "overexposed (brightness × 2.2)",
    scope: "frontal",
    transform: () => ({ brightness: 2.2 }),
    synthetic: true,
  },
  {
    id: "low-contrast",
    label: "flat (contrast × 0.3)",
    scope: "frontal",
    transform: () => ({ contrast: 0.3 }),
    synthetic: true,
  },
  {
    id: "wide-frame",
    label: "in the middle of a 1920 × 1080 frame (face small, landscape)",
    scope: "frontal",
    transform: () => ({ canvas: { width: 1920, height: 1080 } }),
    synthetic: true,
  },
  {
    id: "tall-frame",
    label: "in the middle of a 1080 × 1920 frame (face small, portrait)",
    scope: "frontal",
    transform: () => ({ canvas: { width: 1080, height: 1920 } }),
    synthetic: true,
  },
  {
    id: "roll-20",
    label: "head tilted 20° (picture rotated)",
    scope: "frontal",
    transform: () => ({ rotate: 20 }),
    synthetic: true,
  },
  {
    id: "roll-45",
    label: "head tilted 45° (picture rotated)",
    scope: "frontal",
    transform: () => ({ rotate: 45 }),
    synthetic: true,
  },
  {
    id: "roll-90",
    label: "picture on its side (rotated 90°)",
    scope: "frontal",
    transform: () => ({ rotate: 90 }),
    synthetic: true,
  },
  {
    id: "cover-eyes",
    label: "a dark bar over both eyes",
    scope: "frontal",
    transform: (image) => ({ cover: covers.eyes(image) }),
    synthetic: true,
  },
  {
    id: "cover-lower-face",
    label: "the face covered from under the nose down",
    scope: "frontal",
    transform: (image) => ({ cover: covers.lowerFace(image) }),
    synthetic: true,
  },
  {
    id: "cover-half",
    label: "the picture's left half of the face covered",
    scope: "frontal",
    transform: (image) => ({ cover: covers.half(image) }),
    synthetic: true,
  },
];

// ---------------------------------------------------------------------------------- page types

interface Detection {
  error?: string;
  width: number;
  height: number;
  preparedWidth: number;
  preparedHeight: number;
  faces: number;
  landmarks: number[] | null;
  matrix: number[] | null;
  milliseconds: number;
  luma?: { left: number; right: number } | null;
}

interface DetectorWindow {
  detector: {
    create(delegate: string): Promise<{ ok: boolean; error?: string }>;
    detect(
      url: string,
      options?: { transform?: PictureTransform; luma?: { x: number; y: number; width: number; height: number } },
    ): Promise<Detection>;
    close(): string | null;
  };
}

// No picture of a photograph is drawn or written, for anybody. The README of the dataset asks that
// the images are not reproduced in any publicly available document, and lets eight named people be
// shown "in academic papers" — which this project is not. Until 2026-11-22 the run wrote overlay
// pictures of those eight to the artifacts directory; that was removed (docs/research/real-photo-evaluation.md, §1).

// ---------------------------------------------------------------------------------- results

const GROUPS: Record<string, string[]> = {
  "eye corners": ["exocanthion.r", "endocanthion.r", "exocanthion.l", "endocanthion.l"],
  pupils: ["pupil.r", "pupil.l"],
  eyelids: ["eyelid.upper.r", "eyelid.lower.r", "eyelid.upper.l", "eyelid.lower.l"],
  "eyebrow ends": ["brow.lateral.r", "brow.medial.r", "brow.lateral.l", "brow.medial.l"],
  nose: ["pronasale", "subnasale", "alare.r", "alare.l", "subalare.r", "subalare.l"],
  mouth: ["chelion.r", "chelion.l", "labrale.superius", "labrale.inferius", "stomion"],
  chin: ["menton"],
};
const LANDMARKS = Object.keys(MUCT_TO_FACELAB);

interface ImageResult {
  name: string;
  camera: MuctCamera;
  lighting: string;
  glasses: boolean;
  sex: "f" | "m";
  outcome: "ok" | "no-face" | "error";
  milliseconds: number;
  yaw: number | null;
  pitch: number | null;
  /** Error per landmark in percent of the interpupillary distance; landmark ids are the subject's own sides. */
  errors: Record<string, number>;
  /** Detected − reference, percent of the interpupillary distance, in the axes of the original photograph. */
  offsets: Record<string, Offset>;
  /** Distance of a landmark to the line the annotators drew, same unit. */
  outline: Record<string, number>;
  /** Landmarks under a covering rectangle (the reference point is). */
  covered: string[];
  /** Landmarks the annotators marked unavailable and the detector returned all the same. */
  unavailableReported: string[];
  unavailable: string[];
  luma: { left: number; right: number } | null;
  mean: number | null;
}

const fixed = (value: number | null | undefined, digits = 1): string =>
  value === null || value === undefined || !Number.isFinite(value) ? "—" : value.toFixed(digits);
const percent = (value: number | null | undefined, digits = 1): string =>
  value === null || value === undefined || !Number.isFinite(value) ? "—" : `${(value * 100).toFixed(digits)} %`;
const median = (values: number[]): number | null => summarise(values)?.median ?? null;

let chrome: ChromeChoice;
let browser: Browser;
let server: StaticServer;

describe.skipIf(!available)("detection against hand-placed landmarks: MUCT", () => {
  beforeAll(async () => {
    chrome = await resolveChrome();
    const model = await ensureModel();
    browser = await launchBrowser(chrome);
    server = await serveStatic({
      "/lib/": path.join(REPO_ROOT, "node_modules", "@mediapipe", "tasks-vision"),
      "/model/face_landmarker.task": model,
      "/images/": imageFolder!,
      "/": path.join(E2E_ROOT, "support", "detector"),
    });
    mkdirSync(OUT, { recursive: true });
  });

  afterAll(async () => {
    await browser?.close().catch(() => undefined);
    await server?.close();
  });

  it("measures every landmark the two markups share, per view and per condition", async () => {
    const libraryVersion = (
      JSON.parse(
        readFileSync(path.join(REPO_ROOT, "node_modules", "@mediapipe", "tasks-vision", "package.json"), "utf8"),
      ) as { version: string }
    ).version;
    const everything = parseMuctCsv(readFileSync(csvFile!, "utf8"));
    expect(everything.length).toBe(3755);

    // The length every error is expressed against: the distance between the pupils in the frontal
    // photograph taken at the same instant. It does not shrink when the head is turned.
    const frontalOf = new Map<string, MuctImage>(
      everything.filter((image) => image.camera === "a").map((image) => [sessionKey(image), image]),
    );
    const sizeOf = (image: MuctImage): number => ipdOf(frontalOf.get(sessionKey(image))!);

    const perCamera = (images: MuctImage[]): MuctImage[] => {
      if (!settings.limit) return images;
      const taken = new Map<string, number>();
      return images.filter((image) => {
        const count = taken.get(image.camera) ?? 0;
        taken.set(image.camera, count + 1);
        return count < settings.limit;
      });
    };
    const all = perCamera(everything);
    const frontalAll = everything.filter((image) => image.camera === "a");
    const firstOfSubject = new Map<string, MuctImage>();
    for (const image of frontalAll) if (!firstOfSubject.has(image.subject)) firstOfSubject.set(image.subject, image);
    const frontal = perCamera(settings.degraded === "all" ? frontalAll : [...firstOfSubject.values()]);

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

    const conditions = CONDITIONS.filter(
      (condition) => !settings.conditions || settings.conditions.includes(condition.id),
    );
    const results: Record<string, ImageResult[]> = {};
    const started = Date.now();

    for (const condition of conditions) {
      const images = condition.scope === "all" ? all : frontal;
      const list: ImageResult[] = [];
      for (const image of images) {
        const transform = condition.transform(image);
        const geometry = transformGeometry(transform, MUCT_SIZE);
        const size = sizeOf(image) * geometry.scale;
        const reference = referenceLandmarks(image);
        const outlines = referenceOutlines(image);
        const outline = image.points.slice(0, 27).filter((point): point is Point => point !== null);
        const box = {
          x: Math.min(...outline.map((point) => point.x)),
          y: Math.min(...outline.map((point) => point.y)),
          width: Math.max(...outline.map((point) => point.x)) - Math.min(...outline.map((point) => point.x)),
          height: Math.max(...outline.map((point) => point.y)) - Math.min(...outline.map((point) => point.y)),
        };
        const detection = await page.evaluate(
          (
            url: string,
            options: { transform?: PictureTransform; luma?: { x: number; y: number; width: number; height: number } },
          ) => (window as unknown as DetectorWindow).detector.detect(url, options),
          `${server.url}/images/${image.file}`,
          { transform, luma: condition.id === "original" ? box : undefined },
        );
        const result: ImageResult = {
          name: image.name,
          camera: image.camera,
          lighting: image.lighting,
          glasses: image.glasses,
          sex: image.sex,
          outcome: detection.error ? "error" : detection.landmarks ? "ok" : "no-face",
          milliseconds: detection.milliseconds ?? 0,
          yaw: null,
          pitch: null,
          errors: {},
          offsets: {},
          outline: {},
          covered: [],
          unavailable: LANDMARKS.filter((id) => reference[id] === null),
          unavailableReported: [],
          luma: detection.luma ?? null,
          mean: null,
        };
        if (detection.landmarks) {
          expect(detection.width).toBe(geometry.size.width);
          expect(detection.height).toBe(geometry.size.height);
          const mesh: { x: number; y: number; z: number }[] = [];
          for (let index = 0; index < detection.landmarks.length; index += 3)
            mesh.push({
              x: detection.landmarks[index],
              y: detection.landmarks[index + 1],
              z: detection.landmarks[index + 2],
            });
          // The app's own mapping. The view only sets confidences; positions do not depend on it.
          const detected = mapMeshToLandmarks(mesh, detection.width, detection.height, "front").points;
          const pose = detection.matrix ? poseFromMatrix(detection.matrix) : null;
          result.yaw = pose?.yaw ?? null;
          result.pitch = pose?.pitch ?? null;
          // In a mirrored photograph the detector's "right" is the subject's left.
          const detectedFor = (id: string) => detected[transform.mirror ? otherSide(id) : id];
          for (const id of LANDMARKS) {
            const found = detectedFor(id);
            const truth = reference[id];
            if (truth === null) {
              if (found) result.unavailableReported.push(id);
              continue;
            }
            if (!found) continue;
            const target = geometry.map(truth);
            result.errors[id] = (Math.hypot(found.x - target.x, found.y - target.y) / size) * 100;
            if (condition.id === "original")
              result.offsets[id] = { dx: ((found.x - target.x) / size) * 100, dy: ((found.y - target.y) / size) * 100 };
            if (isCovered(truth, transform.cover)) result.covered.push(id);
          }
          for (const id of Object.keys(MUCT_OUTLINES)) {
            const found = detectedFor(id);
            const line = outlines[id].map(geometry.map);
            const distance = found && line.length >= 2 ? distanceToPolyline(found, line) : null;
            if (distance !== null) result.outline[id] = (distance / size) * 100;
          }
          const values = Object.values(result.errors);
          result.mean = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
        }
        list.push(result);
      }
      results[condition.id] = list;
      const found = list.filter((result) => result.outcome === "ok");
      console.log(
        `${condition.id}: ${found.length} / ${list.length} faces, median error ${fixed(median(found.flatMap((result) => Object.values(result.errors))))} % of the interpupillary distance (${Math.round((Date.now() - started) / 1000)} s so far)`,
      );
    }
    const closed = await page.evaluate(() => (window as unknown as DetectorWindow).detector.close());
    await page.close();

    // ---- report ---------------------------------------------------------------------------
    const lines: string[] = [];
    const table = (header: string[], rows: (string | number)[][]) => {
      lines.push(
        `| ${header.join(" | ")} |`,
        `| ${header.map((_, index) => (index === 0 ? "---" : "---:")).join(" | ")} |`,
        ...rows.map((row) => `| ${row.join(" | ")} |`),
        "",
      );
    };
    const errorsOf = (
      list: ImageResult[],
      ids: string[] = LANDMARKS,
      keep: (result: ImageResult, id: string) => boolean = () => true,
    ): number[] =>
      list.flatMap((result) =>
        ids.filter((id) => result.errors[id] !== undefined && keep(result, id)).map((id) => result.errors[id]),
      );
    const row = (label: string, list: ImageResult[], values: number[]): (string | number)[] => {
      const summary = summarise(values);
      const found = list.filter((result) => result.outcome === "ok");
      const means = found.map((result) => result.mean).filter((value): value is number => value !== null);
      return [
        label,
        list.length,
        `${found.length} (${percent(list.length ? found.length / list.length : null)})`,
        fixed(summary?.median),
        fixed(summary?.mean),
        fixed(summary?.p90),
        fixed(summary?.p95),
        percent(shareAbove(values, 10)),
        percent(shareAbove(means, 10)),
      ];
    };
    const HEADER = [
      "",
      "Photographs",
      "Face found",
      "Median",
      "Mean",
      "90th pct",
      "95th pct",
      "Points off by > 10 %",
      "Photographs with a mean > 10 %",
    ];

    const original = results.original ?? [];
    const ratio = median(
      frontalAll.map(
        (image) => Math.hypot(at(image, 27).x - at(image, 32).x, at(image, 27).y - at(image, 32).y) / ipdOf(image),
      ),
    );
    const ipds = frontalAll.map(ipdOf);

    lines.push(
      "# Detection against hand-placed landmarks — MUCT",
      "",
      "Real photographs, reference points placed by people. Errors are in **percent of the interpupillary distance** of the frontal photograph taken at the same instant, so a turned head is not measured with a shorter ruler.",
      `To compare with figures that use the distance between the outer eye corners: divide by ${fixed(ratio, 2)} (the median ratio of the two lengths in this dataset).`,
      "",
      "This report holds aggregate figures and file names of the dataset; it is not for the repository.",
      "",
      "## Setting",
      "",
    );
    table(
      ["", ""],
      [
        ["@mediapipe/tasks-vision", libraryVersion],
        ["delegate", settings.delegate],
        ["browser", `${await browser.version()} (${chrome.source}), GPU mode ${env.gpu}`],
        ["machine", `${os.cpus()[0]?.model ?? "?"}, ${os.platform()} ${os.arch()}, node ${process.version}`],
        [
          "photographs",
          `${everything.length} in the dataset, 480 × 640 px; ${all.length} used for the whole-dataset conditions, ${frontal.length} frontal ones for the made-up conditions`,
        ],
        [
          "interpupillary distance, frontal",
          `median ${fixed(median(ipds))} px (${fixed(Math.min(...ipds))} – ${fixed(Math.max(...ipds))})`,
        ],
        ["landmarks compared point to point", `${LANDMARKS.length}: ${LANDMARKS.join(", ")}`],
        ["landmarks compared with an annotated line", Object.keys(MUCT_OUTLINES).join(", ")],
        [
          "detection time",
          `median ${fixed(
            median(
              Object.values(results)
                .flat()
                .map((result) => result.milliseconds),
            ),
            0,
          )} ms per photograph`,
        ],
      ],
    );

    if (original.length) {
      const cameras: MuctCamera[] = ["a", "b", "c", "d", "e"];
      const CAMERA_LABEL: Record<MuctCamera, string> = {
        a: "a — frontal",
        b: "b — to the subject's right, slight",
        c: "c — to the subject's right, more",
        d: "d — from above",
        e: "e — from below",
      };
      const byCamera = (camera: MuctCamera) => original.filter((result) => result.camera === camera);

      lines.push(
        "## The photographs as they are, by camera",
        "",
        "All point-to-point landmarks pooled. *Pose read*: the median of what the app derives from the detector's matrix — not a measurement of the camera's position.",
        "",
      );
      table(
        [...HEADER, "Pose read: yaw", "pitch"],
        [
          ...cameras.map((camera) => {
            const list = byCamera(camera);
            const found = list.filter((result) => result.outcome === "ok");
            return [
              ...row(CAMERA_LABEL[camera], list, errorsOf(list)),
              fixed(median(found.map((result) => result.yaw!).filter((value) => value !== null))),
              fixed(median(found.map((result) => result.pitch!).filter((value) => value !== null))),
            ];
          }),
          [...row("all five", original, errorsOf(original)), "", ""],
        ],
      );

      lines.push(
        "## By part of the face and camera",
        "",
        "Median / 90th percentile, percent of the interpupillary distance.",
        "",
      );
      table(
        ["Part", ...cameras.map((camera) => `Camera ${camera}`)],
        Object.keys(GROUPS).map((group) => [
          group,
          ...cameras.map((camera) => {
            const summary = summarise(errorsOf(byCamera(camera), GROUPS[group]));
            return `${fixed(summary?.median)} / ${fixed(summary?.p90)}`;
          }),
        ]),
      );

      lines.push(
        "## By landmark, frontal camera",
        "",
        "*Offset*: the mean displacement of the detected point from the reference (x to the picture's right, y down). *Scatter*: the root-mean-square distance from that mean. A large offset with a small scatter is a consistent difference — of the detector or of the two definitions of the landmark; it cannot be told which from here.",
        "",
      );
      table(
        [
          "Landmark",
          "Definition match",
          "n",
          "Median",
          "90th pct",
          "Max",
          "Offset x",
          "Offset y",
          "Offset length",
          "Scatter",
        ],
        LANDMARKS.map((id) => {
          const list = byCamera("a");
          const summary = summarise(errorsOf(list, [id]));
          const split = biasAndScatter(
            list.map((result) => result.offsets[id]).filter((offset): offset is Offset => offset !== undefined),
          );
          return [
            id,
            MUCT_TO_FACELAB[id].match,
            summary?.n ?? 0,
            fixed(summary?.median),
            fixed(summary?.p90),
            fixed(summary?.max),
            fixed(split?.biasX),
            fixed(split?.biasY),
            fixed(split?.bias),
            fixed(split?.scatter),
          ];
        }),
      );

      lines.push(
        "## By landmark and camera",
        "",
        "Median error; in brackets the number of photographs in which the annotators marked the point unavailable (hidden by the nose or the side of the face).",
        "",
      );
      table(
        ["Landmark", ...cameras.map((camera) => `Camera ${camera}`)],
        LANDMARKS.map((id) => [
          id,
          ...cameras.map((camera) => {
            const list = byCamera(camera);
            const hidden = list.filter((result) => result.unavailable.includes(id)).length;
            return `${fixed(median(errorsOf(list, [id])))}${hidden ? ` (${hidden})` : ""}`;
          }),
        ]),
      );

      lines.push(
        "## Near side and far side in the turned views",
        "",
        "Cameras b and c stand to the subject's right: the subject's left side is turned away. Paired landmarks only; median / 90th percentile.",
        "",
      );
      const paired = LANDMARKS.filter((id) => id.endsWith(".r") || id.endsWith(".l"));
      table(
        ["Camera", "Near side (subject's right)", "Far side (subject's left)"],
        (["a", "b", "c"] as MuctCamera[]).map((camera) => {
          const near = summarise(
            errorsOf(
              byCamera(camera),
              paired.filter((id) => id.endsWith(".r")),
            ),
          );
          const far = summarise(
            errorsOf(
              byCamera(camera),
              paired.filter((id) => id.endsWith(".l")),
            ),
          );
          return [
            CAMERA_LABEL[camera],
            `${fixed(near?.median)} / ${fixed(near?.p90)}`,
            `${fixed(far?.median)} / ${fixed(far?.p90)}`,
          ];
        }),
      );

      lines.push(
        "## Points people could not place, and what the detector does with them",
        "",
        "The annotators marked a point *unavailable* when the nose or the side of the face hides it. Only the landmarks FaceLab shares with MUCT are counted.",
        "",
      );
      table(
        ["Camera", "Reference points marked unavailable", "…that FaceLab returned as detected", "By landmark"],
        cameras.map((camera) => {
          const list = byCamera(camera).filter((result) => result.outcome === "ok");
          const unavailable = list.reduce((sum, result) => sum + result.unavailable.length, 0);
          const reported = list.reduce((sum, result) => sum + result.unavailableReported.length, 0);
          const byLandmark = new Map<string, number>();
          for (const result of list)
            for (const id of result.unavailableReported) byLandmark.set(id, (byLandmark.get(id) ?? 0) + 1);
          return [
            CAMERA_LABEL[camera],
            unavailable,
            `${reported}${unavailable ? ` (${percent(reported / unavailable, 0)})` : ""}`,
            [...byLandmark.entries()].map(([id, count]) => `${id} ${count}`).join(", ") || "—",
          ];
        }),
      );

      lines.push(
        "## Landmarks that must lie on an annotated line",
        "",
        "Distance to the outline of the face (zygion, gonion, mid-jaw) or to the upper edge of the eyebrow (brow peak). Median / 90th percentile. It says the landmark is on the line, not where along it.",
        "",
      );
      table(
        ["Landmark", ...cameras.map((camera) => `Camera ${camera}`)],
        Object.keys(MUCT_OUTLINES).map((id) => [
          id,
          ...cameras.map((camera) => {
            const summary = summarise(
              byCamera(camera)
                .map((result) => result.outline[id])
                .filter((value): value is number => value !== undefined),
            );
            return `${fixed(summary?.median)} / ${fixed(summary?.p90)}`;
          }),
        ]),
      );

      lines.push(
        "## Lighting sets",
        "",
        "The dataset names ten lighting set-ups by letter. *Luma*: mean brightness of the face region (0–255); *uneven*: the brighter half of the face over the darker. Frontal camera, then all cameras.",
        "",
      );
      table(
        [
          "Set",
          "Photographs (frontal)",
          "Luma",
          "Uneven",
          "Median (frontal)",
          "90th pct (frontal)",
          "Median (all cameras)",
          "90th pct (all cameras)",
          "Face found (all cameras)",
        ],
        [...new Set(original.map((result) => result.lighting))].sort().map((lighting) => {
          const front = byCamera("a").filter((result) => result.lighting === lighting);
          const every = original.filter((result) => result.lighting === lighting);
          const lumas = front
            .map((result) => result.luma)
            .filter((luma): luma is { left: number; right: number } => Boolean(luma));
          const a = summarise(errorsOf(front));
          const b = summarise(errorsOf(every));
          return [
            lighting,
            front.length,
            fixed(median(lumas.map((luma) => (luma.left + luma.right) / 2)), 0),
            fixed(
              median(
                lumas.map((luma) => Math.max(luma.left, luma.right) / Math.max(1, Math.min(luma.left, luma.right))),
              ),
              2,
            ),
            fixed(a?.median),
            fixed(a?.p90),
            fixed(b?.median),
            fixed(b?.p90),
            percent(every.length ? every.filter((result) => result.outcome === "ok").length / every.length : null),
          ];
        }),
      );

      const eyeIds = [...GROUPS["eye corners"], ...GROUPS.pupils, ...GROUPS.eyelids];
      lines.push(
        "## Glasses, and women and men",
        "",
        "All five cameras. *Eye region*: corners, pupils and eyelids.",
        "",
      );
      table(
        ["", "Photographs", "Face found", "All landmarks: median", "90th pct", "Eye region: median", "90th pct"],
        (
          [
            ["no glasses", (result: ImageResult) => !result.glasses],
            ["glasses", (result: ImageResult) => result.glasses],
            ["women", (result: ImageResult) => result.sex === "f"],
            ["men", (result: ImageResult) => result.sex === "m"],
          ] as [string, (result: ImageResult) => boolean][]
        ).map(([label, keep]) => {
          const list = original.filter(keep);
          const everything2 = summarise(errorsOf(list));
          const eyes = summarise(errorsOf(list, eyeIds));
          return [
            label,
            list.length,
            percent(list.length ? list.filter((result) => result.outcome === "ok").length / list.length : null),
            fixed(everything2?.median),
            fixed(everything2?.p90),
            fixed(eyes?.median),
            fixed(eyes?.p90),
          ];
        }),
      );

      const worst = [...original]
        .filter((result) => result.mean !== null)
        .sort((a, b) => b.mean! - a.mean!)
        .slice(0, 25);
      lines.push(
        "## The 25 photographs with the largest mean error",
        "",
        worst.map((result) => `${result.name} ${fixed(result.mean)} %`).join("; "),
        "",
      );
      const missed = original.filter((result) => result.outcome !== "ok");
      lines.push(
        "## Photographs in which no face was found",
        "",
        missed.length ? missed.map((result) => `${result.name} (${result.outcome})`).join("; ") : "none",
        "",
      );
    }

    const made = conditions.filter((condition) => condition.id !== "original");
    if (made.length) {
      lines.push(
        "## Conditions made from the photographs",
        "",
        "Each row changes the photograph and nothing else. They are real faces under a made-up degradation — a probe, not a substitute for photographs that are dark, small or covered to begin with. The first row is the same photographs unchanged.",
        "",
      );
      const baselineNames = new Set(
        (results[made.find((condition) => condition.scope === "frontal")?.id ?? ""] ?? []).map((result) => result.name),
      );
      const rows: (string | number)[][] = [];
      if (original.length && baselineNames.size) {
        const list = original.filter((result) => baselineNames.has(result.name));
        rows.push(row("unchanged (the same frontal photographs)", list, errorsOf(list)));
      }
      for (const condition of made) {
        const list = results[condition.id];
        rows.push(
          row(
            `${condition.id} — ${condition.label}${condition.scope === "all" ? " (all cameras)" : ""}`,
            list,
            errorsOf(list),
          ),
        );
      }
      table(HEADER, rows);

      const covering = made.filter((condition) => condition.id.startsWith("cover-"));
      if (covering.length) {
        lines.push(
          "### Covered and uncovered landmarks",
          "",
          "A landmark counts as covered when its reference point lies under the rectangle. Median / 90th percentile.",
          "",
        );
        table(
          [
            "Condition",
            "Face found",
            "Covered landmarks",
            "Uncovered landmarks",
            "The same landmarks, photograph unchanged: covered set",
            "uncovered set",
          ],
          covering.map((condition) => {
            const list = results[condition.id];
            const covered = summarise(errorsOf(list, LANDMARKS, (result, id) => result.covered.includes(id)));
            const uncovered = summarise(errorsOf(list, LANDMARKS, (result, id) => !result.covered.includes(id)));
            const coveredOf = new Map(list.map((result) => [result.name, new Set(result.covered)]));
            const same = original.filter((result) => coveredOf.has(result.name));
            const before = summarise(errorsOf(same, LANDMARKS, (result, id) => coveredOf.get(result.name)!.has(id)));
            const beforeOpen = summarise(
              errorsOf(same, LANDMARKS, (result, id) => !coveredOf.get(result.name)!.has(id)),
            );
            const found = list.filter((result) => result.outcome === "ok").length;
            return [
              condition.id,
              `${found} / ${list.length}`,
              `${fixed(covered?.median)} / ${fixed(covered?.p90)}`,
              `${fixed(uncovered?.median)} / ${fixed(uncovered?.p90)}`,
              `${fixed(before?.median)} / ${fixed(before?.p90)}`,
              `${fixed(beforeOpen?.median)} / ${fixed(beforeOpen?.p90)}`,
            ];
          }),
        );
      }
    }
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
      JSON.stringify({
        generatedAt: new Date().toISOString(),
        settings: { ...settings, folder: undefined },
        libraryVersion,
        conditions: conditions.map(({ id, label, scope, synthetic }) => ({ id, label, scope, synthetic })),
        results,
      }),
    );
    console.log(`MUCT evaluation written to ${path.join(OUT, "report.md")}`);
    expect(pageErrors).toEqual([]);
  });
});

if (!available) {
  describe("detection against hand-placed landmarks: MUCT", () => {
    it.skip(
      settings.folder
        ? `skipped: ${csvFile} or ${imageFolder} does not exist`
        : "skipped: set FACELAB_MUCT_DIR to the unpacked MUCT database (see docs/research/real-photo-evaluation.md)",
      () => undefined,
    );
  });
}

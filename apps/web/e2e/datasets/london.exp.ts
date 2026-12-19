/**
 * Features of the London Set faces next to their attractiveness ratings: the input of the calibration
 * (roadmap stage 1, `services/ml`).
 *
 *   pnpm eval:london
 *
 * The folder is the download of https://figshare.com/articles/5047666 (CC-BY 4.0, DeBruine & Jones),
 * unpacked once: `london_faces_info.csv`, `london_faces_ratings.csv` and `neutral_front.zip` (the other
 * zips are not used). It is looked for in `datasets/london` in the repository root (git ignores
 * `datasets/`), or where `FACELAB_LONDON_DIR` points — set in `.env.local`, see `.env.example`. The zip
 * is unpacked to `e2e/.cache/london` (ignored by git); loose photographs in the folder work as well.
 * The face id is the first group of digits in a photograph's file name; `FACELAB_LONDON_PATTERN`
 * replaces that with a regular expression whose first group is the face id.
 *
 * Each photograph goes through the detector exactly as the app does it (`e2e/support/detector`, the
 * app's `mapMeshToLandmarks`), then through `computeAnalysis` with the PSL profile. What is written, to
 * `e2e/.artifacts/london/features.csv`: per face the mean rating, and everything the engine produced —
 * the overall score, every pillar and region, every metric's value and score. No picture and nothing
 * else of the dataset is written, and none of it goes into the repository: only the fitted calibration
 * does (`services/ml`).
 *
 * A missing folder or file is an error with the reason, never a silent skip.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { unzipSync } from "fflate";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser, Page } from "puppeteer-core";
import { computeAnalysis } from "@facelab/domain/analysis/compute";
import { emptyAnalysis } from "@facelab/domain/analysis/types";
import { BUILT_IN_PROFILES, cloneProfile } from "@facelab/domain/scoring/profiles";
import { mapMeshToLandmarks, poseFromMatrix } from "@/lib/detection";
import { meshBox } from "@/lib/detectionQuality";
import { computeFaceCropBox, fuseMirroredPoints, shouldCropRefine, unprojectCropMesh, type FaceCropBox } from "@/lib/detectionRefine";
import { ARTIFACTS_DIR, CACHE_DIR, E2E_ROOT, REPO_ROOT } from "../support/env";
import { loadHarnessEnv, REPO_ROOT_DIR } from "../support/dotenv";
import { launchBrowser, resolveChrome, type ChromeChoice } from "../support/browser";
import { ensureModel } from "../support/fixtures";
import { serveStatic, type StaticServer } from "../support/static-server";
import { csvCell, diagnoseMismatch, londonFolder, parseInfo, parseRatings, pickPhotographs } from "./london";
import { computeLondonDiagnostics, formatLondonSummaryMarkdown } from "./londonDiagnostics";

loadHarnessEnv();
const folder = londonFolder(process.env.FACELAB_LONDON_DIR, REPO_ROOT_DIR);
const delegate = (process.env.FACELAB_EVAL_DELEGATE ?? "CPU") as "CPU" | "GPU";
const limit = Number(process.env.FACELAB_EVAL_LIMIT ?? 0);
const OUT = path.join(ARTIFACTS_DIR, "london");

/**
 * The directory the photographs are served from: `neutral_front.zip` unpacked once into the cache, or
 * the folder itself when it holds loose photographs. Only `.jpg`/`.jpeg` entries are written, flat,
 * under their own base name — nothing in a zip can choose where it lands.
 */
const photographsDirectory = (dir: string, files: string[]): string => {
  const zip = files.find((file) => path.basename(file).toLowerCase() === "neutral_front.zip");
  if (!zip) return dir;
  const target = path.join(CACHE_DIR, "london", "neutral_front");
  const marker = path.join(target, ".unpacked");
  if (!existsSync(marker)) {
    mkdirSync(target, { recursive: true });
    const entries = unzipSync(new Uint8Array(readFileSync(path.join(dir, zip))), {
      filter: (entry) => /\.jpe?g$/i.test(entry.name) && !/__MACOSX/.test(entry.name),
    });
    for (const [name, bytes] of Object.entries(entries)) {
      const base = name.split(/[\\/]/).pop()!;
      if (base && !base.startsWith(".")) writeFileSync(path.join(target, base), bytes);
    }
    writeFileSync(marker, new Date().toISOString());
  }
  return target;
};

const walk = (dir: string, base = dir): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(path.join(dir, entry.name), base) : [path.relative(base, path.join(dir, entry.name))],
  );

interface Detection {
  error?: string;
  width: number;
  height: number;
  faces: number;
  landmarks: number[] | null;
  matrix: number[] | null;
}
interface DetectorWindow {
  detector: {
    create(delegate: string): Promise<{ ok: boolean; error?: string }>;
    detect(
      url: string,
      options?: { transform?: { crop?: { sx: number; sy: number; sw: number; sh: number }; mirror?: boolean } },
    ): Promise<Detection>;
    close(): string | null;
  };
}

let chrome: ChromeChoice;
let browser: Browser;
let server: StaticServer;

describe("London Set: engine features next to ratings", () => {
  let photoDir = "";
  let allFiles: string[] = [];
  beforeAll(async () => {
    if (!existsSync(path.join(folder, "london_faces_ratings.csv")))
      throw new Error(
        `London Set not found: ${path.join(folder, "london_faces_ratings.csv")} does not exist.\nPut london_faces_info.csv, london_faces_ratings.csv and neutral_front.zip from the download in ${folder}, or set FACELAB_LONDON_DIR in .env.local (see .env.example).`,
      );
    console.log(`London Set folder: ${folder}`);
    allFiles = walk(folder);
    photoDir = photographsDirectory(folder, allFiles);
    chrome = await resolveChrome();
    const model = await ensureModel();
    browser = await launchBrowser(chrome);
    server = await serveStatic({
      "/lib/": path.join(REPO_ROOT, "node_modules", "@mediapipe", "tasks-vision"),
      "/model/face_landmarker.task": model,
      "/images/": photoDir,
      "/": path.join(E2E_ROOT, "support", "detector"),
    });
    mkdirSync(OUT, { recursive: true });
  });

  afterAll(async () => {
    await browser?.close().catch(() => undefined);
    await server?.close();
  });

  it("writes one row per face", async () => {
    const files = allFiles;
    const csvIn = (name: string) => {
      const found = files.find((file) => path.basename(file).toLowerCase() === name);
      if (!found) throw new Error(`${name} not found below ${folder}`);
      return readFileSync(path.join(folder!, found!), "utf8");
    };
    const ratingsText = csvIn("london_faces_ratings.csv");
    const infoText = csvIn("london_faces_info.csv");
    const ratings = new Map(parseRatings(ratingsText).map((row) => [row.face, row]));
    const info = new Map(parseInfo(infoText).map((row) => [row.face, row]));
    const pattern = process.env.FACELAB_LONDON_PATTERN
      ? new RegExp(process.env.FACELAB_LONDON_PATTERN, "i")
      : undefined;
    const photoFiles = photoDir === folder ? files : walk(photoDir);
    const photographs = pickPhotographs(photoFiles, pattern);
    const faces = [...photographs.keys()].filter((face) => ratings.has(face)).slice(0, limit > 0 ? limit : undefined);
    console.log(
      `${faces.length} faces with a photograph and ratings (of ${photographs.size} photographs, ${ratings.size} rated)`,
    );
    if (faces.length === 0)
      throw new Error(
        `No photograph could be joined to a rating.\n${diagnoseMismatch(
          ratingsText,
          infoText,
          photoFiles.filter((file) => /\.jpe?g$/i.test(file)),
        )}\nSend this to the maintainer, or set FACELAB_LONDON_PATTERN in .env.local.`,
      );

    const page: Page = await browser.newPage();
    await page.goto(`${server.url}/detect.html`);
    await page.waitForFunction("window.__detectorReady === true", { timeout: 60_000 });
    const created = await page.evaluate(
      (d: string) => (window as unknown as DetectorWindow).detector.create(d),
      delegate,
    );
    expect(created.ok, created.error).toBe(true);

    const header: string[] = [];
    const rows: (string | number | null)[][] = [];
    let skipped = 0;
    let cropRefined = 0;
    let mirrorFused = 0;
    const toMesh = (flat: number[]) => {
      const out: { x: number; y: number; z: number }[] = [];
      for (let i = 0; i < flat.length; i += 3) out.push({ x: flat[i]!, y: flat[i + 1]!, z: flat[i + 2]! });
      return out;
    };
    for (const face of faces) {
      const rating = ratings.get(face)!;
      const person = info.get(face);
      const imageUrl = `${server.url}/images/${photographs.get(face)!.split(path.sep).map(encodeURIComponent).join("/")}`;
      const detection = await page.evaluate(
        (url: string) => (window as unknown as DetectorWindow).detector.detect(url),
        imageUrl,
      );
      if (detection.error || !detection.landmarks) {
        skipped++;
        console.log(`${face}: ${detection.error ?? "no face"}`);
        continue;
      }
      const mesh = toMesh(detection.landmarks);
      let activeMesh = mesh;
      let activeMatrix = detection.matrix;
      let activeCropBox: FaceCropBox | null = null;

      // Pass 2 — crop-refine when the face covers a small share of the frame.
      if (shouldCropRefine(mesh, detection.width, detection.height)) {
        const cropBox = computeFaceCropBox(mesh, detection.width, detection.height);
        if (cropBox) {
          const cropDetection = await page.evaluate(
            (arg: { url: string; crop: { sx: number; sy: number; sw: number; sh: number } }) =>
              (window as unknown as DetectorWindow).detector.detect(arg.url, { transform: { crop: arg.crop } }),
            { url: imageUrl, crop: { sx: cropBox.sx, sy: cropBox.sy, sw: cropBox.sw, sh: cropBox.sh } },
          );
          if (!cropDetection.error && cropDetection.landmarks) {
            const cropMesh = toMesh(cropDetection.landmarks);
            const initialBox = meshBox(mesh);
            const cropNormBox = meshBox(cropMesh);
            const unprojected = unprojectCropMesh(cropMesh, cropBox);
            const unprojectedBox = meshBox(unprojected);
            const plausible =
              cropMesh.length >= 400 &&
              cropNormBox.area >= 0.04 &&
              unprojectedBox.area >= initialBox.area * 0.45 &&
              unprojectedBox.area <= initialBox.area * 2.5;
            if (plausible) {
              activeMesh = unprojected;
              activeCropBox = cropBox;
              if (cropDetection.matrix) activeMatrix = cropDetection.matrix;
              cropRefined++;
            }
          }
        }
      }

      const mapped = mapMeshToLandmarks(activeMesh, detection.width, detection.height, "front");
      let points = mapped.points;
      const pose = activeMatrix ? poseFromMatrix(activeMatrix) : null;

      // Pass 3 — horizontal-flip TTA for near-frontal portraits.
      if (pose && Math.abs(pose.yaw) <= 18) {
        const mirroredDetection = await page.evaluate(
          (arg: { url: string; crop?: { sx: number; sy: number; sw: number; sh: number } }) =>
            (window as unknown as DetectorWindow).detector.detect(arg.url, {
              transform: { ...(arg.crop ? { crop: arg.crop } : {}), mirror: true },
            }),
          {
            url: imageUrl,
            ...(activeCropBox
              ? { crop: { sx: activeCropBox.sx, sy: activeCropBox.sy, sw: activeCropBox.sw, sh: activeCropBox.sh } }
              : {}),
          },
        );
        if (!mirroredDetection.error && mirroredDetection.landmarks) {
          const rawMirroredMesh = toMesh(mirroredDetection.landmarks);
          if (rawMirroredMesh.length >= 400) {
            const mirroredFullMesh = activeCropBox
              ? unprojectCropMesh(rawMirroredMesh, {
                  ...activeCropBox,
                  normX: 1 - activeCropBox.normX - activeCropBox.normW,
                })
              : rawMirroredMesh;
            const mirroredMapped = mapMeshToLandmarks(mirroredFullMesh, detection.width, detection.height, "front");
            points = fuseMirroredPoints(points, mirroredMapped.points, detection.width);
            mirrorFused++;
          }
        }
      }

      const analysis = emptyAnalysis(`london-${face}`, cloneProfile(BUILT_IN_PROFILES.find((p) => p.id === "psl")!));
      analysis.settings.targetSex = person?.sex ?? null;
      analysis.settings.referenceSex = person?.sex ?? null;
      analysis.landmarkSets = { front: { view: "front", points, customDefs: [] } };
      analysis.images = [
        {
          id: "front",
          blobId: "front",
          role: "front",
          width: detection.width,
          height: detection.height,
          mimeType: "image/jpeg",
          sizeBytes: 0,
          addedAt: 0,
          transform: { rotation: 0 },
        },
      ];
      const computed = computeAnalysis(analysis);
      const report = computed.scores;
      const columns: [string, string | number | null][] = [
        ["face", face],
        ["sex", person?.sex ?? null],
        ["age", person?.age ?? null],
        ["rating_mean", rating.mean],
        ["rating_sd", rating.sd],
        ["raters", rating.raters],
        ["yaw", pose?.yaw ?? null],
        ["pitch", pose?.pitch ?? null],
        ["engine_overall", report.raw],
        ["layer_pillars", report.layerScores.pillars],
        ["layer_regions", report.layerScores.regions],
        ["coverage", report.coverage],
        ...report.pillars.map((p): [string, number | null] => [`pillar.${p.id}`, p.score]),
        ...report.regions.map((r): [string, number | null] => [`region.${r.id}`, r.score]),
        ...computed.scoringResults.flatMap((r): [string, number | null][] => [
          [`value.${r.metricId}`, r.value],
          [`score.${r.metricId}`, r.score],
        ]),
      ];
      if (header.length === 0) header.push(...columns.map(([name]) => name));
      else expect(columns.map(([name]) => name)).toEqual(header);
      rows.push(columns.map(([, value]) => value));
    }
    await page.evaluate(() => (window as unknown as DetectorWindow).detector.close());
    await page.close();

    writeFileSync(
      path.join(OUT, "features.csv"),
      [header, ...rows].map((row) => row.map((cell) => csvCell(cell as string | number | null)).join(",")).join("\n") +
        "\n",
    );

    const diagnostics = computeLondonDiagnostics(header, rows);
    const summary = formatLondonSummaryMarkdown(diagnostics, {
      faces: rows.length,
      skipped,
      delegate,
      cropRefined,
      mirrorFused,
    });
    writeFileSync(path.join(OUT, "summary.md"), summary);
    console.log(summary.trimEnd());
    expect(rows.length).toBeGreaterThan(0);
  });
});

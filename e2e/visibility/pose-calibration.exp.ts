/**
 * Experiment: how far are the head angles FaceLab reads from the detector from the rotation the
 * harness applied to the head?
 *
 *   npm run exp:visibility                                             # together with the mesh visibility experiment
 *   npm run exp:visibility -- e2e/visibility/pose-calibration.exp.ts   # this one alone: about two minutes the first
 *                                                                      # time, one minute once the pictures are cached
 *
 * Not a test suite and not part of the product: nothing under `src/` is changed or decided by it.
 * No pose logic is added to the app and no threshold is moved.
 *
 * The protocol — the readings, what counts as the truth for each, the poses, the measures, the
 * ranges, the tolerance of the record — was written down and committed before the first run:
 * `docs/research/pose-calibration.md`, "Protocol". The numbering P1…P12 below is the numbering there.
 *
 * Method, in the order of the code.
 *   1. The head scan is rendered at every pose of the protocol (P5), by the renderer of the suite.
 *   2. The project's build of MediaPipe runs on every picture, and on the pictures of the yaw sweep
 *      a second time, flipped left to right (P8). The matrix and the mesh are kept.
 *   3. The arithmetic is checked against the scene: the rotation it assumes for a pose must be the
 *      one the renderer applies.
 *   4. Readings (P3) are computed by the app's own functions. Truths (P4): the yaw applied; the
 *      applied rotation in the app's angle order, starting from the frontal reading; and for the
 *      eye line the two spots of the scan under the frontal pupils, followed into every picture.
 *   5. Everything else — ranges, sides, extremes, the fitted table and its residuals, the tables of
 *      the report — is computed from the rows by `e2e/support/pose-calibration.ts`.
 *   6. The rows are compared with the committed record (P11), or written to it.
 *
 * What it cannot show: one head, bald, eyes closed, rendered, one lens, one light. A figure
 * measured here is a figure on this scan. And a good pose estimate is not evidence that a landmark
 * is visible (P12).
 *
 * Output: e2e/.artifacts/pose-calibration/<delegate>/{report.md,results.json}. Numbers only.
 *
 * Switches: FACELAB_VIS_DELEGATE (CPU, the app's default and the run of record, or GPU);
 * FACELAB_POSE_RECORD=write replaces the record (e2e/visibility/pose-calibration.record.json) with
 * this run and refreshes the tables that docs/research/pose-calibration.md quotes from it — review the diff
 * before committing, and re-read the prose: the unit tests name the figures it states.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser, Page } from "puppeteer-core";
import { rollFromLandmarks, yawFromLandmarks } from "../../src/domain/analysis/quality";
import type { LandmarkSet } from "../../src/domain/landmarks/types";
import { mapMeshToLandmarks, poseFromMatrix } from "../../src/lib/detection";
import { launchBrowser, resolveChrome, type ChromeChoice } from "../support/browser";
import { ARTIFACTS_DIR, E2E_ROOT, MODEL, RENDER, RENDER_REVISION, REPO_ROOT, env } from "../support/env";
import { ensureModel, openRenderer, renderOptions, renderPoses, type RenderedImage } from "../support/fixtures";
import {
  DRIFT_STRICT_UP_TO,
  DRIFT_TOLERANCE,
  READINGS,
  analyse,
  driftFrom,
  fillTables,
  fixed,
  followedAngles,
  formatTables,
  harnessRotation,
  markdownTable,
  multiply,
  poseKey,
  protocolPoses,
  quantile,
  rotationOfMatrix,
  transpose,
  type Angles,
  type PoseRow,
  type Readings,
  type RecordFile,
  type Rotation,
} from "../support/pose-calibration";
import { serveStatic, type StaticServer } from "../support/static-server";

const settings = {
  delegate: (process.env.FACELAB_VIS_DELEGATE ?? "CPU") as "CPU" | "GPU",
  writeRecord: process.env.FACELAB_POSE_RECORD === "write",
};

const OUT = path.join(ARTIFACTS_DIR, "pose-calibration", settings.delegate.toLowerCase());
const RECORD_FILE = path.join(E2E_ROOT, "visibility", "pose-calibration.record.json");
/** The documentation quotes the tables of the record; writing the record refreshes them there. */
const DOCUMENT_FILE = path.join(REPO_ROOT, "docs", "research", "pose-calibration.md");
const FRONT: Angles = { yaw: 0, pitch: 0, roll: 0 };
/** Mesh vertices of the two outer canthi, as in the mesh visibility experiment. */
const CANTHI = [33, 263] as const;
/** Digits kept in the record. The analysis is made from the rounded rows, so the record reproduces it exactly. */
const READING_DIGITS = 4;
const MATRIX_DIGITS = 6;

interface Detection {
  width: number;
  height: number;
  faces: number;
  landmarks: number[] | null;
  matrix: number[] | null;
  milliseconds?: number;
  error?: string;
}
interface Spot {
  point: [number, number, number];
  normal: [number, number, number];
  facing: number;
}
type DetectorWindow = {
  detector: {
    create(delegate: string): Promise<{ ok: boolean; error?: string }>;
    detect(url: string, options?: { transform?: { mirror?: boolean } }): Promise<Detection>;
    close(): string | null;
  };
};
type RendererWindow = {
  scanPointsAt(options: object, pixels: [number, number][]): (Spot | null)[];
  scanVisibilityAt(options: object, spots: (Spot | null)[]): ({ x: number; y: number } | null)[];
  sceneRotations(options: object): { head: number[]; scan: number[]; camera: number[] };
};

const round = (value: number, digits: number): number => Number(value.toFixed(digits));
const roundOrNull = (value: number | null, digits: number): number | null =>
  value === null ? null : round(value, digits);
const degrees = (value: number): number => (value * 180) / Math.PI;
const largestDifference = (a: Rotation, b: Rotation): number =>
  Math.max(...a.map((value, index) => Math.abs(value - b[index])));

/** A landmark set of two or more points, enough for the app's functions that read an angle from positions. */
const setOf = (points: LandmarkSet["points"]): LandmarkSet => ({ view: "front", points, customDefs: [] });
const at = (x: number, y: number): LandmarkSet["points"][string] => ({ x, y, confidence: 1, source: "detected" });

/** P3: the six readings of one detection, each by the app's own function where there is one. */
const readingsOf = (
  detection: Detection,
): {
  face: boolean;
  matrix: number[] | null;
  readings: Readings;
  pupils: { left: [number, number]; right: [number, number] } | null;
} => {
  const empty = Object.fromEntries(READINGS.map((reading) => [reading, null])) as Readings;
  if (!(detection.faces > 0) || !detection.landmarks)
    return { face: false, matrix: null, readings: empty, pupils: null };
  const mesh: { x: number; y: number; z: number }[] = [];
  for (let index = 0; index < detection.landmarks.length; index += 3)
    mesh.push({ x: detection.landmarks[index], y: detection.landmarks[index + 1], z: detection.landmarks[index + 2] });
  // The view only sets confidences; the positions are the same under every role (see mapMeshToLandmarks).
  const set = setOf(mapMeshToLandmarks(mesh, detection.width, detection.height, "front").points);
  const pose = detection.matrix ? poseFromMatrix(detection.matrix) : null;
  const [right, left] = [mesh[CANTHI[0]], mesh[CANTHI[1]]];
  // z "uses roughly the same scale as x" (MediaPipe): both are fractions of the width here, so the ratio needs no scaling.
  const canthal = left && right ? degrees(Math.atan2(left.z - right.z, left.x - right.x)) : null;
  const pupilLeft = set.points["pupil.l"];
  const pupilRight = set.points["pupil.r"];
  return {
    face: true,
    matrix: detection.matrix ? detection.matrix.map((value) => round(value, MATRIX_DIGITS)) : null,
    readings: {
      "yaw.matrix": roundOrNull(pose ? pose.yaw : null, READING_DIGITS),
      "yaw.canthal": roundOrNull(canthal, READING_DIGITS),
      "yaw.fissure": roundOrNull(yawFromLandmarks(set), READING_DIGITS),
      "pitch.matrix": roundOrNull(pose ? pose.pitch : null, READING_DIGITS),
      "roll.eyeLine": roundOrNull(rollFromLandmarks(set), READING_DIGITS),
      "roll.matrix": roundOrNull(pose ? pose.roll : null, READING_DIGITS),
    },
    pupils: pupilLeft && pupilRight ? { left: [pupilLeft.x, pupilLeft.y], right: [pupilRight.x, pupilRight.y] } : null,
  };
};

let chrome: ChromeChoice;
let browser: Browser;
let server: StaticServer;
let images: Record<string, RenderedImage>;

describe("pose readings against the rotation the harness applied", () => {
  beforeAll(async () => {
    chrome = await resolveChrome();
    const model = await ensureModel();
    browser = await launchBrowser(chrome);
    images = await renderPoses(
      browser,
      Object.fromEntries(
        protocolPoses().map((pose) => [poseKey(pose), { yaw: pose.yaw, pitch: pose.pitch, roll: pose.roll }]),
      ),
    );
    server = await serveStatic({
      "/lib/": path.join(REPO_ROOT, "node_modules", "@mediapipe", "tasks-vision"),
      "/model/face_landmarker.task": model,
      "/images/": path.dirname(images[poseKey(FRONT)].file),
      "/": path.join(E2E_ROOT, "support", "detector"),
    });
    mkdirSync(OUT, { recursive: true });
  });

  afterAll(async () => {
    await browser?.close().catch(() => undefined);
    await server?.close();
  });

  it("reports the error of every pose reading per range, both sides and at the extremes", async () => {
    const libraryVersion = (
      JSON.parse(
        readFileSync(path.join(REPO_ROOT, "node_modules", "@mediapipe", "tasks-vision", "package.json"), "utf8"),
      ) as { version: string }
    ).version;
    const poses = protocolPoses();
    const imageUrl = (key: string): string => `${server.url}/images/${path.basename(images[key].file)}`;

    // ---- 2. the detector on every picture, and on the yaw sweep flipped ------------------------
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

    const detect = (key: string, mirror: boolean): Promise<Detection> =>
      page.evaluate(
        (url: string, flip: boolean) =>
          (window as unknown as DetectorWindow).detector.detect(url, flip ? { transform: { mirror: true } } : {}),
        imageUrl(key),
        mirror,
      );
    const detections = new Map<string, ReturnType<typeof readingsOf>>();
    const flipped = new Map<string, ReturnType<typeof readingsOf>>();
    const milliseconds: number[] = [];
    for (const pose of poses) {
      const key = poseKey(pose);
      const detection = await detect(key, false);
      expect(detection.error, `${key}: ${detection.error}`).toBeUndefined();
      if (detection.milliseconds !== undefined) milliseconds.push(detection.milliseconds);
      detections.set(key, readingsOf(detection));
      if (pose.sweeps.includes("A")) {
        const mirrored = await detect(key, true);
        expect(mirrored.error, `${key} flipped: ${mirrored.error}`).toBeUndefined();
        flipped.set(key, readingsOf(mirrored));
      }
    }
    const closed = await page.evaluate(() => (window as unknown as DetectorWindow).detector.close());
    await page.close();

    const front = detections.get(poseKey(FRONT))!;
    expect(front.face, "the frontal picture must give a face: every truth but the applied yaw is anchored on it").toBe(
      true,
    );
    const frontReading = rotationOfMatrix(front.matrix);
    expect(frontReading, "the frontal detection must carry a matrix").not.toBeNull();
    expect(front.pupils, "the frontal detection must carry both pupils").not.toBeNull();

    // ---- 3. the scene: is the rotation the arithmetic assumes the one that is drawn? -----------
    const renderer = await openRenderer(browser);
    const eyeLineTruth = new Map<string, number>();
    const check = { head: 0, relative: 0, camera: 0, roundTrip: 0 };
    try {
      const rendererPage = renderer.page;
      const rotationsAt = (pose: Angles) =>
        rendererPage.evaluate(
          (options: object) => (window as unknown as RendererWindow).sceneRotations(options),
          renderOptions(pose),
        );
      const frontScene = await rotationsAt(FRONT);
      const spots = await rendererPage.evaluate(
        (options: object, pixels: [number, number][]) =>
          (window as unknown as RendererWindow).scanPointsAt(options, pixels),
        renderOptions(FRONT),
        [front.pupils!.left, front.pupils!.right],
      );
      expect(
        spots.every((spot) => spot !== null),
        "both frontal pupils must lie on the scan",
      ).toBe(true);

      for (const pose of poses) {
        const scene = await rotationsAt(pose);
        const assumed = harnessRotation(pose, RENDER.pitch);
        check.head = Math.max(check.head, largestDifference(scene.head, assumed));
        check.camera = Math.max(check.camera, largestDifference(scene.camera, [1, 0, 0, 0, 1, 0, 0, 0, 1]));
        // What the truths use is the rotation from the frontal picture to this one — taken from the scan as drawn.
        check.relative = Math.max(
          check.relative,
          largestDifference(
            multiply(scene.scan, transpose(frontScene.scan)),
            multiply(assumed, transpose(harnessRotation(FRONT, RENDER.pitch))),
          ),
        );

        const views = await rendererPage.evaluate(
          (options: object, list: (Spot | null)[]) =>
            (window as unknown as RendererWindow).scanVisibilityAt(options, list),
          renderOptions(pose),
          spots,
        );
        const [left, right] = views;
        expect(left && right, `${poseKey(pose)}: the pupil spots must project into the picture plane`).toBeTruthy();
        const truth = rollFromLandmarks(setOf({ "pupil.l": at(left!.x, left!.y), "pupil.r": at(right!.x, right!.y) }));
        expect(truth, `${poseKey(pose)}: eye-line truth`).not.toBeNull();
        eyeLineTruth.set(poseKey(pose), truth!);
        if (poseKey(pose) === poseKey(FRONT)) {
          check.roundTrip = Math.max(
            Math.hypot(left!.x - front.pupils!.left[0], left!.y - front.pupils!.left[1]),
            Math.hypot(right!.x - front.pupils!.right[0], right!.y - front.pupils!.right[1]),
          );
        }
      }
    } finally {
      await renderer.close();
    }
    // The run cannot measure anything if these fail: the truth would describe another scene.
    expect(check.head, "the head's rotation in the scene is the one the arithmetic assumes").toBeLessThan(1e-9);
    expect(
      check.relative,
      "the rotation from the frontal picture, as drawn, is the one the arithmetic assumes",
    ).toBeLessThan(1e-9);
    expect(check.camera, "the camera is not rotated").toBeLessThan(1e-9);
    expect(
      check.roundTrip,
      "traced from the frontal picture, the pupil spots land on the pixels they came from",
    ).toBeLessThan(0.05);

    // ---- 4. rows -------------------------------------------------------------------------------
    const rows: PoseRow[] = poses.map((pose) => {
      const key = poseKey(pose);
      const detection = detections.get(key)!;
      const followed = followedAngles(pose, FRONT, frontReading!.rotation, RENDER.pitch);
      const mirrored = flipped.get(key);
      return {
        yaw: pose.yaw,
        pitch: pose.pitch,
        roll: pose.roll,
        sweeps: pose.sweeps,
        face: detection.face,
        matrix: detection.matrix,
        readings: detection.readings,
        truth: {
          "yaw.applied": pose.yaw,
          "yaw.followed": round(followed.yaw, READING_DIGITS),
          "pitch.followed": round(followed.pitch, READING_DIGITS),
          "roll.followed": round(followed.roll, READING_DIGITS),
          "roll.eyeLine": round(eyeLineTruth.get(key)!, READING_DIGITS),
        },
        ...(mirrored ? { flipped: { face: mirrored.face, matrix: mirrored.matrix, readings: mirrored.readings } } : {}),
      };
    });

    // ---- 5. analysis and tables ----------------------------------------------------------------
    const analysis = analyse(rows);
    const tables = formatTables(rows, analysis);

    // ---- 6. the record -------------------------------------------------------------------------
    const fresh: RecordFile = {
      libraryVersion,
      model: MODEL.sha256,
      delegate: settings.delegate,
      renderRevision: RENDER_REVISION,
      basePitch: RENDER.pitch,
      recordedAt: new Date().toISOString(),
      rows,
    };
    if (settings.writeRecord) {
      const { rows: recordRows, ...head } = fresh;
      // One picture per line: a change in a later run is then a line in the diff.
      writeFileSync(
        RECORD_FILE,
        `{\n${Object.entries(head)
          .map(([key, value]) => ` ${JSON.stringify(key)}: ${JSON.stringify(value)},`)
          .join("\n")}\n "rows": [\n${recordRows.map((row) => `  ${JSON.stringify(row)}`).join(",\n")}\n ]\n}\n`,
      );
      // The tables the documentation quotes are the tables of the record. Its prose is not touched:
      // `tests/pose-calibration.test.ts` names the figures the prose states and fails where they moved.
      if (existsSync(DOCUMENT_FILE))
        writeFileSync(DOCUMENT_FILE, fillTables(readFileSync(DOCUMENT_FILE, "utf8"), tables));
    }
    const record = existsSync(RECORD_FILE) ? (JSON.parse(readFileSync(RECORD_FILE, "utf8")) as RecordFile) : null;
    const drift = record ? driftFrom(record.rows, rows) : null;
    // P11 names the library version, the delegate and the render revision. The model file belongs to the same list: it is what the library runs.
    const sameSetting =
      record !== null &&
      record.libraryVersion === libraryVersion &&
      record.model === MODEL.sha256 &&
      record.delegate === settings.delegate &&
      record.renderRevision === RENDER_REVISION;

    // ---- report --------------------------------------------------------------------------------
    const lines: string[] = [];
    const section = (title: string, ...body: string[]) => lines.push(`## ${title}`, "", ...body, "");
    lines.push(
      "# Pose calibration: the readings against the rotation the harness applied",
      "",
      `Generated ${new Date().toISOString()} by \`npm run exp:visibility\`. One rendered head scan; the protocol is in \`docs/research/pose-calibration.md\` and was fixed before the first run.`,
      "",
      "*Error* = reading − truth, in degrees. A pose without a face has no reading: it is counted in its own column and never scored as an error.",
      "",
    );
    section(
      "Setting",
      markdownTable(
        ["", ""],
        [
          ["@mediapipe/tasks-vision", libraryVersion],
          ["delegate", settings.delegate],
          ["model", `${MODEL.name} sha256 ${MODEL.sha256.slice(0, 12)}…`],
          ["browser", `${await browser.version()} (${chrome.source}), GPU mode ${env.gpu}`],
          ["machine", `${os.cpus()[0]?.model ?? "unknown"}, ${os.platform()} ${os.arch()}, node ${process.version}`],
          [
            "pictures",
            `${RENDER.size} × ${RENDER.size} px, render revision ${RENDER_REVISION}; every picture carries ${RENDER.pitch}° of pitch`,
          ],
          [
            "poses",
            `${analysis.pictures} pictures, ${analysis.detections} detections; a face in ${analysis.withFace} of the ${analysis.pictures} pictures`,
          ],
          ["detection time, median", `${fixed(quantile(milliseconds, 0.5), 0)} ms`],
        ],
      ),
    );
    section(
      "Checks on the method",
      markdownTable(
        ["Check", "Result"],
        [
          [
            "head rotation in the scene against the arithmetic, largest difference of an entry",
            check.head.toExponential(1),
          ],
          ["rotation from the frontal picture, as drawn, against the arithmetic", check.relative.toExponential(1)],
          ["camera rotation against none", check.camera.toExponential(1)],
          ["pupil spots traced back into the frontal picture", `${fixed(check.roundTrip, 3)} px`],
          [
            "length of the matrix columns over every detection with a face",
            analysis.scale
              ? `${analysis.scale.min.toFixed(6)} … ${analysis.scale.max.toFixed(6)}; largest cosine between two columns ${analysis.scale.skew.toExponential(1)}`
              : "—",
          ],
          [
            "yaw in the app's angle order against the yaw applied, frontal reading taken off: largest difference over the yaw sweep",
            analysis.orderShare ? `${fixed(analysis.orderShare.max, 2)}° at ${analysis.orderShare.at}` : "—",
          ],
        ],
      ),
    );
    section(
      "What each reading says on the frontal picture",
      tables.frontal,
      "",
      "Signs — what each reading says for +10° and −10° of its own angle:",
      "",
      tables.signs,
    );
    section("Every reading on its own sweep, both sides together", tables.summary);
    section("Yaw: the curve every 5°", tables.curve);
    for (const reading of ["yaw.matrix", "yaw.canthal", "yaw.fissure"])
      section(`Yaw sweep: \`${reading}\` against the yaw applied`, tables[reading]);
    section(
      "Yaw sweep: `yaw.matrix` against the same rotation in the app's angle order",
      tables["yaw.matrix, app order"],
    );
    section("Both directions", tables.sides);
    section(
      "Extremes: where the face is lost",
      tables.limits,
      "",
      tables["without a face elsewhere"],
      "",
      "The three outermost poses with a face on each side:",
      "",
      tables.outermost,
    );
    section("Extremes: does a yaw reading rise with the turn?", tables.steps);
    section("Extremes: the five largest errors of every reading", tables.largest);
    section("Extremes: readings on a clamp of `poseFromMatrix`", tables.clamped);
    section("Pitch and roll readings over the yaw sweep", tables["tilt over yaw"]);
    section(
      "Pitch sweep: `pitch.matrix`",
      tables.pitch,
      "",
      "The other readings over the pitch sweep:",
      "",
      tables["other readings, sweep B"],
    );
    section("Roll sweep: `roll.eyeLine`", tables["roll.eyeLine"]);
    section(
      "Roll sweep: `roll.matrix`",
      tables["roll.matrix"],
      "",
      "The other readings over the roll sweep:",
      "",
      tables["other readings, sweep C"],
    );
    section(
      "Extremes: the ends of the pitch and of the roll sweep",
      "Each cell: the reading, and in brackets what it is held against.",
      "",
      tables.ends,
    );
    section("Roll, extreme", tables["roll, extreme"]);
    section("Combined poses", tables.combined);
    section(
      "A fitted table, tested on poses it was not fitted to",
      tables.knots,
      "",
      "Residual = table(reading) − yaw applied. Other turns of the yaw sweep, inside ±60°:",
      "",
      tables["residuals, held out"],
      "",
      tables["residuals, held out, by side"],
      "",
      "Beyond the outermost knots, the last segment continued:",
      "",
      tables["residuals, beyond"],
      "",
      "With pitch or roll added:",
      "",
      tables["residuals, combined"],
      "",
      "The half-width a range around the table's answer would have needed to hold the true turn at every tested pose:",
      "",
      tables["half-width"],
    );
    section(
      "Not in the protocol: the app's limits against the sweeps",
      'Added after the first run had been seen (`docs/research/pose-calibration.md`, "After the first run"). No limit is changed or proposed: the table only reads the limits the app has today against the readings of this one head.',
      "",
      tables["app limits"],
    );
    if (drift && record) {
      section(
        "Against the record",
        `Record: library ${record.libraryVersion}, model ${String(record.model).slice(0, 12)}…, ${record.delegate}, render revision ${record.renderRevision}, written ${record.recordedAt}. ${sameSetting ? `Same setting: every reading at a pose whose yaw is within ±${DRIFT_STRICT_UP_TO}° is held to ${DRIFT_TOLERANCE}°.` : "Another setting: reported, not enforced."}`,
        "",
        markdownTable(
          [
            "Reading",
            `Largest difference where the yaw applied is within ±${DRIFT_STRICT_UP_TO}°`,
            "Largest difference, every pose",
          ],
          READINGS.map((reading) => [
            `\`${reading}\``,
            drift.strict[reading] === null ? "—" : `${fixed(drift.strict[reading], 4)}°`,
            drift.all[reading] === null ? "—" : `${fixed(drift.all[reading], 4)}°`,
          ]),
        ),
        "",
        `Pictures at which one run found a face and the other did not: ${drift.faceDiffers.length ? drift.faceDiffers.map((entry) => `${entry.pose}${entry.strict ? " (held)" : ""}`).join("; ") : "none"}.`,
        `Readings beyond the tolerance among the poses that are held: ${
          drift.beyond.length
            ? `${drift.beyond.length}. The ten largest: ${[...drift.beyond]
                .sort((a, b) => Math.abs(b.fresh - b.recorded) - Math.abs(a.fresh - a.recorded))
                .slice(0, 10)
                .map(
                  (entry) =>
                    `${entry.pose} \`${entry.reading}\` ${fixed(entry.recorded, 2)}° → ${fixed(entry.fresh, 2)}°`,
                )
                .join("; ")}`
            : "none"
        }.`,
      );
    } else {
      section("Against the record", "No record exists yet. `FACELAB_POSE_RECORD=write` writes one.");
    }
    if (pageErrors.length || closed)
      section("Page errors", ...pageErrors.map((error) => `- ${error}`), ...(closed ? [`- close: ${closed}`] : []));

    writeFileSync(path.join(OUT, "report.md"), lines.join("\n"));
    writeFileSync(
      path.join(OUT, "results.json"),
      JSON.stringify(
        { generatedAt: new Date().toISOString(), settings, libraryVersion, check, rows, analysis, drift, tables },
        null,
        1,
      ),
    );

    const matrix = analysis.yaw.filter(
      (row) => row.reading === "yaw.matrix" && row.side === "both" && row.range !== "all",
    );
    console.log(
      `pose calibration, ${settings.delegate}, ${analysis.withFace} of ${analysis.pictures} pictures with a face; face lost beyond ${analysis.limits.negative.lastWithFace}° / ${analysis.limits.positive.lastWithFace}°; ` +
        `yaw.matrix median |error| by range: ${matrix.map((row) => `${row.range} ${fixed(row.medianAbsolute)}°`).join(", ")}. ` +
        `${drift ? `Against the record: largest difference at |yaw| ≤ ${DRIFT_STRICT_UP_TO}° ${fixed(Math.max(...READINGS.map((reading) => drift.strict[reading] ?? 0)), 4)}°${sameSetting ? "" : " (another setting, not enforced)"}. ` : "No record. "}` +
        `Report: ${path.join(OUT, "report.md")}`,
    );

    // An experiment has no pass mark for its result. It fails when it could not measure — and when,
    // in the setting of the record, it no longer reproduces the record.
    expect(pageErrors).toEqual([]);
    expect(analysis.withFace).toBeGreaterThan(0);
    if (drift && sameSetting) {
      expect(drift.beyond, `readings differ from the record by more than ${DRIFT_TOLERANCE}°`).toEqual([]);
      expect(
        drift.faceDiffers.filter((entry) => entry.strict),
        "a face found in one run and not in the other",
      ).toEqual([]);
    }
  });
});

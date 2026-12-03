/**
 * Import and detection on rendered images of one 3D head scan.
 *
 * What this proves: the pipeline runs end to end in a real browser with the real model — files are
 * staged, roles assigned, the detector loads, landmarks are written, failures are reported as such.
 * What it does not prove: that landmarks are accurate on photographs. See `e2e/real`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keepEvidenceOnFailure, openSession, type Session, type Tab } from "../support/context";
import { E2E_ROOT, POSES } from "../support/env";
import { applicationErrors } from "../support/network";
import { DRIFT_TOLERANCE, type RecordFile } from "../support/pose-calibration";
import {
  coreCompleteness,
  createAnalysis,
  detect,
  detectionState,
  landmarks,
  openEditor,
  stageImages,
  storedAnalysis,
  waitForDetection,
  waitForLandmarks,
  waitForSaved,
} from "../support/app";

describe("import and detection (synthetic renders)", () => {
  let session: Session;
  let tab: Tab;
  let id: string;

  beforeAll(async () => {
    session = await openSession();
    tab = await session.newTab();
  });
  afterAll(() => session?.close());
  keepEvidenceOnFailure(() => tab);

  it("files three images selected at once under three different roles", async () => {
    const { front, profile, threeQuarter } = session.renders;
    const staged = await stageImages(tab.page, session.baseUrl, [front.file, profile.file, threeQuarter.file]);
    // Roles follow the order of selection — front, side, three-quarter — because nothing has been
    // measured yet. They used to be front → three-quarter, side → front, three-quarter → side.
    expect(staged.map((image) => image.role)).toEqual(["front", "side", "threeQuarter"]);
  });

  it("detects the frontal view on arrival and places every core landmark", async () => {
    id = await createAnalysis(tab.page);
    expect(await waitForDetection(tab.page, 0)).toBe("ok");
    await waitForLandmarks(tab.page, 30);
    const core = await coreCompleteness(tab.page);
    expect(core.placed).toBe(core.total);
    expect(core.total).toBeGreaterThan(0);
    const points = await landmarks(tab.page);
    // Every point lies inside the 1024 × 1024 render.
    for (const point of points) {
      expect(point.x).toBeGreaterThanOrEqual(0);
      expect(point.x).toBeLessThanOrEqual(1024);
      expect(point.y).toBeGreaterThanOrEqual(0);
      expect(point.y).toBeLessThanOrEqual(1024);
    }
    // Anatomical order on an upright frontal face: brow above nose tip above chin; right eye left of left eye in the image.
    const at = (name: string) => points.find((point) => point.id === name)!;
    expect(at("glabella").y).toBeLessThan(at("pronasale").y);
    expect(at("pronasale").y).toBeLessThan(at("menton").y);
    expect(at("exocanthion.r").x).toBeLessThan(at("exocanthion.l").x);
    await waitForSaved(tab.page);
  });

  it("logs no error while detecting: runtime notices keep the level the runtime gave them", () => {
    expect(applicationErrors(tab.console)).toEqual([]);
    const notice = tab.console.find((entry) => entry.text.includes("XNNPACK delegate"));
    // TensorFlow Lite announces the delegate on the first inference; it must not arrive as an error.
    if (notice) expect(notice.level).not.toBe("error");
  });

  it("reuses the loaded detector for a second run on the same page", async () => {
    const modelRequests = tab.network.of("model").length;
    expect(await detect(tab.page)).toBe("ok");
    expect(tab.network.of("model").length).toBe(modelRequests);
    expect((await detectionState(tab.page)).runs).toBe(2);
    await waitForSaved(tab.page);
  });

  it("detects a three-quarter view", async () => {
    await openEditor(tab.page, session.baseUrl, id, "threeQuarter");
    expect(await detect(tab.page)).toBe("ok");
    await waitForLandmarks(tab.page, 30);
    await waitForSaved(tab.page);
  });

  it("answers 'no face' for a true profile and places nothing", async () => {
    await openEditor(tab.page, session.baseUrl, id, "side");
    // The model does not find a face turned 90°. That is a result, not a failure of the pipeline.
    expect(await detect(tab.page)).toBe("no-face");
    expect(await landmarks(tab.page)).toEqual([]);
    expect(applicationErrors(tab.console)).toEqual([]);
  });

  it("stores, for the frontal and the three-quarter picture, the pose of the calibration record", async () => {
    // docs/research/pose-calibration.md, P11. The calibration measures the harness's own detector page; this
    // ties it to the app: the same pictures, through the app's import, preparation and detection,
    // must give the pose the record holds for them — yaw and pitch from the matrix, roll from the
    // line through the pupils, which is what `detectLandmarks` stores.
    const record = JSON.parse(
      readFileSync(path.join(E2E_ROOT, "visibility", "pose-calibration.record.json"), "utf8"),
    ) as RecordFile;
    const recorded = (yaw: number) => record.rows.find((row) => row.yaw === yaw && row.pitch === 0 && row.roll === 0)!;
    const stored = (await storedAnalysis(tab.page, id))!;
    for (const [view, yaw] of [
      ["front", POSES.front.yaw],
      ["threeQuarter", POSES.threeQuarter.yaw],
    ] as const) {
      const pose = stored.pose[view];
      const row = recorded(yaw);
      expect(pose, `${view}: a pose is stored`).not.toBeNull();
      expect(row.face, `${view}: the record has a face at yaw ${yaw}°`).toBe(true);
      expect(
        Math.abs(pose!.yaw - (row.readings["yaw.matrix"] as number)),
        `${view}: yaw ${pose!.yaw}° against ${row.readings["yaw.matrix"]}°`,
      ).toBeLessThanOrEqual(DRIFT_TOLERANCE);
      expect(
        Math.abs(pose!.pitch - (row.readings["pitch.matrix"] as number)),
        `${view}: pitch ${pose!.pitch}° against ${row.readings["pitch.matrix"]}°`,
      ).toBeLessThanOrEqual(DRIFT_TOLERANCE);
      expect(
        Math.abs(pose!.roll - (row.readings["roll.eyeLine"] as number)),
        `${view}: roll ${pose!.roll}° against ${row.readings["roll.eyeLine"]}°`,
      ).toBeLessThanOrEqual(DRIFT_TOLERANCE);
    }
    // The roll that is stored is the eye line's, not the matrix's: at 40° the two are 15° apart and count in opposite directions.
    const turned = recorded(POSES.threeQuarter.yaw);
    expect(Math.abs(stored.pose.threeQuarter!.roll - (turned.readings["roll.matrix"] as number))).toBeGreaterThan(10);
    // No pose where no face was found.
    expect(stored.pose.side ?? null).toBeNull();
  });

  it("never contacts the model CDN while the local model is served", () => {
    expect(tab.network.of("model").length).toBeGreaterThan(0);
    expect(tab.network.of("model-cdn")).toEqual([]);
  });
});

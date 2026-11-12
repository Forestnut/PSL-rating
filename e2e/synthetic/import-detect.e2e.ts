/**
 * Import and detection on rendered images of one 3D head scan.
 *
 * What this proves: the pipeline runs end to end in a real browser with the real model — files are
 * staged, roles assigned, the detector loads, landmarks are written, failures are reported as such.
 * What it does not prove: that landmarks are accurate on photographs. See `e2e/real`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keepEvidenceOnFailure, openSession, type Session, type Tab } from "../support/context";
import { applicationErrors } from "../support/network";
import { coreCompleteness, createAnalysis, detect, detectionState, landmarks, openEditor, stageImages, waitForDetection, waitForLandmarks, waitForSaved } from "../support/app";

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

  it("never contacts the model CDN while the local model is served", () => {
    expect(tab.network.of("model").length).toBeGreaterThan(0);
    expect(tab.network.of("model-cdn")).toEqual([]);
  });
});

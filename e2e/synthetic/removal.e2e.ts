/**
 * A landmark a person removed stays removed.
 *
 * The defect (reported 2026-11-22): the editor deleted the point and nothing else, so the next
 * Detect — which fills what is missing — put the removed detector point straight back.
 *
 * This spec goes through what a person can do with a removed landmark, in the production build:
 * remove it and press Detect; reload and press Detect; leave the analysis and come back; undo and
 * redo; put it back; place it by hand; allow detection again; and carry the analysis to an emptied
 * browser profile in a backup. The rules themselves are unit-tested in
 * `tests/landmark-removal.test.ts`.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keepEvidenceOnFailure, openSession, type Session, type Tab } from "../support/context";
import { applicationErrors } from "../support/network";
import {
  allowDetectionFor,
  createAnalysis,
  deleteAllLocalData,
  detect,
  dragLandmark,
  exportBackup,
  history,
  importBackup,
  landmarkRowState,
  landmarks,
  openEditor,
  placeRemovedByHand,
  putBackLandmark,
  redo,
  removeLandmark,
  sleep,
  stageImages,
  storedAnalysis,
  undo,
  waitForDetection,
  waitForLandmarks,
  waitForPhotographShown,
  waitForSaved,
  type LandmarkOnScreen,
} from "../support/app";

type Stored = Pick<LandmarkOnScreen, "x" | "y" | "source">;

/** A detector point the person removes first; it is the one followed through reloads and the backup. */
const REMOVED = "pronasale";
/** A second detector point, for undo and redo. */
const UNDONE = "glabella";
/** A point the person corrects, then removes, then puts back. */
const CORRECTED = "menton";
/** A core landmark the person removes and then places by hand. */
const PLACED_AGAIN = "subnasale";

describe("a removed landmark stays removed (synthetic render)", () => {
  let session: Session;
  let tab: Tab;
  let id: string;
  /** Detector output of the first run. */
  let first: Record<string, Stored>;

  const read = async (): Promise<Record<string, Stored>> =>
    Object.fromEntries(
      (await landmarks(tab.page)).map((point) => [point.id, { x: point.x, y: point.y, source: point.source }]),
    );
  const said = () => tab.page.evaluate(() => document.body.innerText);
  const storedRemovals = async () => (await storedAnalysis(tab.page, id))?.removed.front ?? {};

  beforeAll(async () => {
    session = await openSession();
    tab = await session.newTab();
    await stageImages(tab.page, session.baseUrl, [session.renders.front.file]);
    id = await createAnalysis(tab.page);
    expect(await waitForDetection(tab.page, 0)).toBe("ok");
    await waitForLandmarks(tab.page, 30);
    await waitForSaved(tab.page);
    first = await read();
  });
  afterAll(() => session?.close());
  keepEvidenceOnFailure(() => tab);

  it("starts with every one of these landmarks placed by the detector and nothing removed", async () => {
    for (const pointId of [REMOVED, UNDONE, CORRECTED, PLACED_AGAIN]) {
      expect(first[pointId]?.source, pointId).toBe("detected");
      expect(await landmarkRowState(tab.page, pointId), pointId).toBe("placed");
    }
    expect(await storedRemovals()).toEqual({});
  });

  it("shows a removed landmark as removed — not as one nobody placed — and stores the removal with what the point was", async () => {
    await removeLandmark(tab.page, REMOVED);
    expect(await landmarkRowState(tab.page, REMOVED)).toBe("removed");
    // A landmark that simply has no point reads differently.
    expect(await landmarkRowState(tab.page, "trichion").catch(() => "absent")).not.toBe("removed");
    expect(await said()).toMatch(/Detect will not put it back/);
    await waitForSaved(tab.page);
    const stored = await storedAnalysis(tab.page, id);
    expect(stored?.landmarks.front[REMOVED]).toBeUndefined();
    expect(stored?.removed.front).toEqual({ [REMOVED]: "detected" });
  });

  it("is not put back by Detect — and the person is told it was left out on purpose", async () => {
    expect(await detect(tab.page)).toBe("ok");
    expect(await said()).toMatch(/1 you removed was left out/);
    const after = await read();
    expect(after[REMOVED]).toBeUndefined();
    expect(await landmarkRowState(tab.page, REMOVED)).toBe("removed");
    // Everything else is the detector's, where the first run put it.
    for (const [pointId, point] of Object.entries(after)) {
      expect(point.source, pointId).toBe("detected");
      expect(Math.hypot(point.x - first[pointId].x, point.y - first[pointId].y), pointId).toBeLessThan(0.01);
    }
    expect(Object.keys(after).length).toBe(Object.keys(first).length - 1);
  });

  it("stays removed after a reload and another Detect", async () => {
    await waitForSaved(tab.page);
    await tab.page.reload({ waitUntil: "domcontentloaded" });
    await waitForLandmarks(tab.page, 30);
    expect(await landmarkRowState(tab.page, REMOVED)).toBe("removed");
    expect((await read())[REMOVED]).toBeUndefined();

    expect(await detect(tab.page)).toBe("ok");
    expect((await read())[REMOVED]).toBeUndefined();
    await waitForSaved(tab.page);
    expect(await storedRemovals()).toEqual({ [REMOVED]: "detected" });
  });

  it("stays removed when the analysis is left and opened again", async () => {
    await tab.page.goto(`${session.baseUrl}/`, { waitUntil: "domcontentloaded" });
    await sleep(500);
    await openEditor(tab.page, session.baseUrl, id, "front");
    await waitForPhotographShown(tab.page);
    await waitForLandmarks(tab.page, 30);
    expect(await landmarkRowState(tab.page, REMOVED)).toBe("removed");
    expect(await detect(tab.page)).toBe("ok");
    expect((await read())[REMOVED]).toBeUndefined();
  });

  it("comes back with Undo as the detector's point, and Redo removes it again", async () => {
    await removeLandmark(tab.page, UNDONE);
    expect(await landmarkRowState(tab.page, UNDONE)).toBe("removed");

    await undo(tab.page);
    await sleep(300);
    expect((await read())[UNDONE]).toEqual(first[UNDONE]);
    expect(await landmarkRowState(tab.page, UNDONE)).toBe("placed");
    await waitForSaved(tab.page);
    // The record went with the undo: only the first removal is stored.
    expect(await storedRemovals()).toEqual({ [REMOVED]: "detected" });

    await redo(tab.page);
    await sleep(300);
    expect((await read())[UNDONE]).toBeUndefined();
    expect(await landmarkRowState(tab.page, UNDONE)).toBe("removed");

    // Removed by Redo is removed all the same: Detect leaves both out.
    expect(await detect(tab.page)).toBe("ok");
    expect(await said()).toMatch(/2 you removed were left out/);
    const after = await read();
    expect(after[UNDONE]).toBeUndefined();
    expect(after[REMOVED]).toBeUndefined();
  });

  it("undoing the Detect that followed does not bring a removed landmark back either", async () => {
    expect((await history(tab.page)).canUndo).toBe(true);
    await undo(tab.page); // the run
    await sleep(300);
    expect((await read())[UNDONE]).toBeUndefined();
    await undo(tab.page); // the removal
    await sleep(300);
    expect((await read())[UNDONE]).toEqual(first[UNDONE]);
    await redo(tab.page);
    await sleep(300);
    expect((await read())[UNDONE]).toBeUndefined();
  });

  it("keeps a corrected point removed as well, and 'Put back' returns it exactly as it was corrected", async () => {
    const dragged = await dragLandmark(tab.page, CORRECTED, 23, 17);
    const corrected = { x: dragged.after.x, y: dragged.after.y, source: "adjusted" };
    expect((await read())[CORRECTED]).toEqual(corrected);

    await removeLandmark(tab.page, CORRECTED);
    await waitForSaved(tab.page);
    expect((await storedRemovals())[CORRECTED]).toBe("adjusted");
    expect(await detect(tab.page)).toBe("ok");
    expect((await read())[CORRECTED]).toBeUndefined();

    await putBackLandmark(tab.page, CORRECTED);
    expect((await read())[CORRECTED]).toEqual(corrected);
    expect(await landmarkRowState(tab.page, CORRECTED)).toBe("placed");

    // Back as a person's correction: the next run keeps it where it is.
    expect(await detect(tab.page)).toBe("ok");
    expect((await read())[CORRECTED]).toEqual(corrected);
    await waitForSaved(tab.page);
    expect((await storedRemovals())[CORRECTED]).toBeUndefined();
  });

  it("ends the removal when the landmark is placed by hand, and keeps the hand-placed point through Detect", async () => {
    await removeLandmark(tab.page, PLACED_AGAIN);
    expect(await landmarkRowState(tab.page, PLACED_AGAIN)).toBe("removed");
    const target = { x: first[PLACED_AGAIN].x + 19, y: first[PLACED_AGAIN].y - 11 };
    const placed = await placeRemovedByHand(tab.page, PLACED_AGAIN, target);
    expect(Math.hypot(placed.x - target.x, placed.y - target.y)).toBeLessThan(1.5);
    expect(await landmarkRowState(tab.page, PLACED_AGAIN)).toBe("placed");
    // Placing one landmark is about that landmark: the others the person removed stay removed.
    expect(await landmarkRowState(tab.page, REMOVED)).toBe("removed");
    expect(await landmarkRowState(tab.page, UNDONE)).toBe("removed");

    expect(await detect(tab.page)).toBe("ok");
    const after = (await read())[PLACED_AGAIN];
    expect(after.source).toBe("manual");
    expect(Math.hypot(after.x - target.x, after.y - target.y)).toBeLessThan(1.5);
    await waitForSaved(tab.page);
    expect((await storedRemovals())[PLACED_AGAIN]).toBeUndefined();
  });

  it("travels in a backup: exported, the browser emptied, imported — still removed, and Detect still leaves it out", async () => {
    await waitForSaved(tab.page);
    const before = await storedAnalysis(tab.page, id);
    expect(before?.removed.front[REMOVED]).toBe("detected");

    const backup = await exportBackup(tab.page, session.baseUrl);
    const parsed = JSON.parse(backup) as {
      analyses: { id: string; landmarkSets: { front?: { removed?: Record<string, { point: { source: string } }> } } }[];
    };
    expect(
      parsed.analyses.find((analysis) => analysis.id === id)?.landmarkSets.front?.removed?.[REMOVED]?.point.source,
    ).toBe("detected");
    const file = path.join(mkdtempSync(path.join(os.tmpdir(), "facelab-backup-")), "backup.json");
    writeFileSync(file, backup);

    await deleteAllLocalData(tab.page, session.baseUrl);
    expect(await storedAnalysis(tab.page, id)).toBeNull();

    await importBackup(tab.page, session.baseUrl, file);
    const restored = await storedAnalysis(tab.page, id);
    expect(restored?.removed.front).toEqual(before?.removed.front);
    expect(restored?.landmarks.front[REMOVED]).toBeUndefined();

    await openEditor(tab.page, session.baseUrl, id, "front");
    await waitForPhotographShown(tab.page);
    await waitForLandmarks(tab.page, 30);
    expect(await landmarkRowState(tab.page, REMOVED)).toBe("removed");
    expect(await detect(tab.page)).toBe("ok");
    expect((await read())[REMOVED]).toBeUndefined();
  });

  it("is placed by the detector again once the person allows detection for it", async () => {
    await allowDetectionFor(tab.page, REMOVED);
    expect(await landmarkRowState(tab.page, REMOVED)).toBe("absent");
    expect(await detect(tab.page)).toBe("ok");
    const after = (await read())[REMOVED];
    expect(after.source).toBe("detected");
    expect(Math.hypot(after.x - first[REMOVED].x, after.y - first[REMOVED].y)).toBeLessThan(0.01);
    expect(await landmarkRowState(tab.page, REMOVED)).toBe("placed");
    await waitForSaved(tab.page);
    expect((await storedRemovals())[REMOVED]).toBeUndefined();
  });

  it("raised no application error on the way", () => {
    expect(applicationErrors(tab.console)).toEqual([]);
  });
});

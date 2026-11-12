/** Editing a landmark with the pointer: movement, provenance, undo and redo, layout. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keepEvidenceOnFailure, openSession, type Session, type Tab } from "../support/context";
import { applicationErrors } from "../support/network";
import { canvasScale, createAnalysis, dragLandmark, landmark, photograph, redo, selectedLandmark, sleep, stageImages, undo, waitForDetection, waitForLandmarks, waitForSaved } from "../support/app";

describe("landmark editor (synthetic render)", () => {
  let session: Session;
  let tab: Tab;
  let start: { x: number; y: number };
  let moved: { x: number; y: number };

  beforeAll(async () => {
    session = await openSession();
    tab = await session.newTab();
    await stageImages(tab.page, session.baseUrl, [session.renders.front.file]);
    await createAnalysis(tab.page);
    expect(await waitForDetection(tab.page, 0)).toBe("ok");
    await waitForLandmarks(tab.page, 30);
    await waitForSaved(tab.page);
  });
  afterAll(() => session?.close());
  keepEvidenceOnFailure(() => tab);

  it("shows the whole photograph inside the window", async () => {
    const box = await photograph(tab.page);
    // The canvas used to grow as tall as the landmark list, which pushed the image below the fold.
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.bottom).toBeLessThanOrEqual(box.windowHeight);
    expect(box.bottom - box.top).toBeGreaterThan(300);
  });

  it("moves a landmark by the distance the pointer travelled, in image pixels", async () => {
    const scale = await canvasScale(tab.page);
    const { before, after } = await dragLandmark(tab.page, "menton", 30, 40);
    start = { x: before.x, y: before.y };
    moved = { x: after.x, y: after.y };
    // The editor commits the last position it drew, which can trail the pointer by a frame, and
    // snapping may pull the point by a few screen pixels. Four screen pixels cover both.
    const tolerance = 4 / scale;
    expect(Math.abs(after.x - before.x - 30 / scale)).toBeLessThan(tolerance);
    expect(Math.abs(after.y - before.y - 40 / scale)).toBeLessThan(tolerance);
  });

  it("marks the moved point as adjusted by a person", async () => {
    const selected = await selectedLandmark(tab.page);
    expect(selected?.id).toBe("menton");
    expect(selected?.source).toBe("adjusted");
  });

  it("undoes the move in one step, restoring position and provenance", async () => {
    await undo(tab.page);
    await sleep(300);
    const point = await landmark(tab.page, "menton");
    expect({ x: point.x, y: point.y }).toEqual(start);
    expect((await selectedLandmark(tab.page))?.source).toBe("detected");
  });

  it("redoes it", async () => {
    await redo(tab.page);
    await sleep(300);
    const point = await landmark(tab.page, "menton");
    expect({ x: point.x, y: point.y }).toEqual(moved);
    expect(applicationErrors(tab.console)).toEqual([]);
  });
});

/** Editing a landmark with the pointer: movement, provenance, undo and redo, layout. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keepEvidenceOnFailure, openSession, type Session, type Tab } from "../support/context";
import { applicationErrors } from "../support/network";
import {
  canvasScale,
  chooseTool,
  clickPhotograph,
  createAnalysis,
  dragLandmark,
  dragPhotograph,
  landmark,
  landmarks,
  photograph,
  redo,
  selectedLandmark,
  sleep,
  stageImages,
  testIdAt,
  undo,
  waitForDetection,
  waitForLandmarks,
  waitForSaved,
} from "../support/app";

/** Image pixels on the plain background of the render, far from every marker. */
const BACKGROUND = { x: 60, y: 60 };
/** Image pixels left of the picture: on the canvas, beside the photograph. */
const BESIDE = { x: -40, y: 500 };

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

  // The three tests below start at the overlay rather than at a marker. Until 2026-11-12 the overlay
  // let every pointer event through, so none of this reached the editor (see also `redetect.e2e.ts`,
  // which places a missing landmark and adds a custom one the same way).

  it("clears the selection when the photograph itself is clicked", async () => {
    expect((await selectedLandmark(tab.page))?.id).toBe("menton");
    expect(await testIdAt(tab.page, BACKGROUND), "the overlay is what a click on the photograph meets").toBe(
      "image-overlay",
    );
    await clickPhotograph(tab.page, BACKGROUND);
    await tab.page.waitForFunction(() => !document.querySelector('[data-testid="selected-landmark"]'), {
      timeout: 10_000,
    });
  });

  it("pans the picture when its background is dragged, and moves no landmark", async () => {
    const before = await landmarks(tab.page);
    await dragPhotograph(tab.page, BACKGROUND, 48, 30);
    await sleep(200);
    const after = await landmarks(tab.page);
    expect(after.map(({ id, x, y }) => ({ id, x, y }))).toEqual(before.map(({ id, x, y }) => ({ id, x, y })));
    const shift = (id: string) => {
      const from = before.find((point) => point.id === id)!;
      const to = after.find((point) => point.id === id)!;
      return { dx: to.screenX - from.screenX, dy: to.screenY - from.screenY };
    };
    // The picture follows the pointer; every marker moves with it by the same amount.
    for (const id of ["menton", "nasion"]) {
      expect(Math.abs(shift(id).dx - 48), id).toBeLessThan(1);
      expect(Math.abs(shift(id).dy - 30), id).toBeLessThan(1);
    }

    await tab.page.click('button[aria-label^="Reset view"]');
    await sleep(200);
    const reset = await landmark(tab.page, "menton");
    const start = before.find((point) => point.id === "menton")!;
    expect(Math.hypot(reset.screenX - start.screenX, reset.screenY - start.screenY)).toBeLessThan(0.5);
  });

  it("acts on a click on the photograph with the add tool, and on none beside it", async () => {
    await chooseTool(tab.page, "add");
    expect(await testIdAt(tab.page, BESIDE), "beside the photograph is still the overlay").toBe("image-overlay");
    await clickPhotograph(tab.page, BESIDE);
    await sleep(400);
    expect(
      await tab.page.$('input[placeholder="Landmark name"]'),
      "no landmark can be created outside the picture",
    ).toBeNull();

    await clickPhotograph(tab.page, BACKGROUND);
    await tab.page.waitForSelector('input[placeholder="Landmark name"]', { timeout: 10_000 });
    await tab.page.keyboard.press("Escape");
    await tab.page.waitForFunction(() => !document.querySelector('input[placeholder="Landmark name"]'), {
      timeout: 10_000,
    });
    expect((await landmarks(tab.page)).filter((point) => point.source === "custom")).toEqual([]);
    expect(applicationErrors(tab.console)).toEqual([]);
  });
});

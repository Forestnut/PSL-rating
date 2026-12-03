/**
 * Detect, run again on a view that already has landmarks — and the delegate it runs on.
 *
 * Until 2026-11-12 a repeated Detect overwrote every landmark the detector has a position for:
 * a point a person had corrected or placed by hand was moved back and relabelled `detected`, and a
 * hand-placed point the detector has no position for was deleted. Now only the detector's own
 * points are replaced. This spec does what a person does — drag, delete, place, add — and then
 * presses Detect again: once in the same session, once after a reload, once on the GPU.
 *
 * Since 2026-11-22 a landmark a person removed stays removed through a run; this spec used to assert
 * that the run "brings back the one that was removed", which was the defect. The whole cycle of a
 * removal has its own spec, `removal.e2e.ts`; here one removed point stays away and a second one,
 * for which detection was allowed again, comes back — so the run still visibly changes the set.
 *
 * The delegate: CPU unless the GPU was picked in Settings, and the one that produced a set is
 * recorded with it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keepEvidenceOnFailure, openSession, type Session, type Tab } from "../support/context";
import { applicationErrors } from "../support/network";
import {
  addCustomLandmark,
  allowDetectionFor,
  chooseDelegate,
  clickAtOnce,
  createAnalysis,
  delegateSetting,
  detect,
  detectionInfo,
  detectionState,
  dragLandmark,
  history,
  landmarks,
  openEditor,
  placeMissingLandmarks,
  recordedDelegate,
  redo,
  removeLandmark,
  sleep,
  stageImages,
  switchView,
  undo,
  waitForDetection,
  waitForLandmarks,
  waitForOpenAnalysis,
  waitForSaved,
  type LandmarkOnScreen,
} from "../support/app";

type Stored = Pick<LandmarkOnScreen, "x" | "y" | "source">;

const CORRECTED = "menton";
const PLACED_BY_HAND = "subnasale";
/** A detector point a person removes before the repeated run: it must stay away. */
const REMOVED = "glabella";
/** A detector point that is removed and then released for detection: the run brings it back, so the run visibly changes the set. */
const RELEASED = "brow.peak.r";

describe("repeated detection (synthetic render)", () => {
  let session: Session;
  let tab: Tab;
  let id: string;
  /** Detector output of the very first run. */
  let first: Record<string, Stored>;
  /** The points that are a person's work, as they were before the repeated run. */
  let mine: Record<string, Stored>;
  let customId: string;
  /** The whole set right before the repeated run. */
  let beforeRun: Record<string, Stored>;
  let afterRun: Record<string, Stored>;

  const read = async (): Promise<Record<string, Stored>> =>
    Object.fromEntries(
      (await landmarks(tab.page)).map((point) => [point.id, { x: point.x, y: point.y, source: point.source }]),
    );

  const expectMineUntouched = (set: Record<string, Stored>, when: string) => {
    for (const [pointId, point] of Object.entries(mine)) expect(set[pointId], `${pointId} ${when}`).toEqual(point);
  };

  const expectTheRestDetected = (set: Record<string, Stored>, when: string) => {
    const others = Object.entries(set).filter(([pointId]) => !(pointId in mine));
    expect(others.length, when).toBeGreaterThanOrEqual(30);
    expect(
      others.filter(([, point]) => point.source !== "detected").map(([pointId]) => pointId),
      when,
    ).toEqual([]);
  };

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

  it("starts from detector output only, produced on the CPU without anything being chosen", async () => {
    expect(Object.values(first).filter((point) => point.source !== "detected")).toEqual([]);
    expect(await recordedDelegate(tab.page)).toBe("CPU");
    const info = await detectionInfo(tab.page);
    expect(info.delegate).toBe("CPU");
    expect(info.requestedDelegate).toBe("CPU");
    expect(info.text).toContain("CPU delegate");
  });

  it("lets a person correct a point, place one by hand, add one of their own and remove two", async () => {
    // Corrected: dragged away from where the detector put it.
    const dragged = await dragLandmark(tab.page, CORRECTED, 26, 19);
    expect({ x: dragged.after.x, y: dragged.after.y }).not.toEqual({ x: first[CORRECTED].x, y: first[CORRECTED].y });

    // Placed by hand: removed, then put back through "Place missing" — deliberately not where the detector had it.
    await removeLandmark(tab.page, PLACED_BY_HAND);
    const placed = await placeMissingLandmarks(tab.page, (pointId, index) =>
      pointId === PLACED_BY_HAND
        ? { x: first[PLACED_BY_HAND].x + 17, y: first[PLACED_BY_HAND].y - 13 }
        : { x: 180 + index * 45, y: 140 },
    );
    expect(placed.map((point) => point.id)).toContain(PLACED_BY_HAND);
    // The point is stored where the photograph was clicked.
    const byHand = placed.find((point) => point.id === PLACED_BY_HAND)!;
    expect(
      Math.hypot(byHand.x - (first[PLACED_BY_HAND].x + 17), byHand.y - (first[PLACED_BY_HAND].y - 13)),
    ).toBeLessThan(1.5);

    // The user's own landmark, on the background, well away from every marker.
    const custom = await addCustomLandmark(tab.page, "redetect probe", { x: 120, y: 900 });
    customId = custom.id;
    expect(Math.hypot(custom.x - 120, custom.y - 900)).toBeLessThan(1.5);

    // Two detector points removed. One stays removed; for the other, detection is allowed again, so
    // the next run has something to bring back.
    await removeLandmark(tab.page, REMOVED);
    await removeLandmark(tab.page, RELEASED);
    await allowDetectionFor(tab.page, RELEASED);
    await waitForSaved(tab.page);

    beforeRun = await read();
    expect(beforeRun[CORRECTED].source).toBe("adjusted");
    expect(beforeRun[customId].source).toBe("custom");
    for (const point of placed) expect(beforeRun[point.id].source, point.id).toBe("manual");
    expect(
      Math.hypot(
        beforeRun[PLACED_BY_HAND].x - first[PLACED_BY_HAND].x,
        beforeRun[PLACED_BY_HAND].y - first[PLACED_BY_HAND].y,
      ),
    ).toBeGreaterThan(10);
    expect(beforeRun[REMOVED]).toBeUndefined();
    expect(beforeRun[RELEASED]).toBeUndefined();

    mine = Object.fromEntries(Object.entries(beforeRun).filter(([, point]) => point.source !== "detected"));
    expect(Object.keys(mine).sort()).toEqual(
      [...new Set([CORRECTED, customId, ...placed.map((point) => point.id)])].sort(),
    );
  });

  it("keeps all of them — position and provenance — when Detect is pressed again", async () => {
    expect(await detect(tab.page)).toBe("ok");
    // The person is told what happened to their points.
    const said = await tab.page.evaluate(() => document.body.innerText);
    expect(said).toMatch(/\d+ of yours kept/);
    // …and that the landmark they removed was left out on purpose, not missed.
    expect(said).toMatch(/1 you removed was left out/);
    afterRun = await read();
    expectMineUntouched(afterRun, "after the repeated run");
    expectTheRestDetected(afterRun, "after the repeated run");
  });

  it("replaces the detector's own points, leaves out the one a person removed, and brings back the one detection was allowed for", async () => {
    expect(afterRun[REMOVED]).toBeUndefined();
    expect(afterRun[RELEASED]?.source).toBe("detected");
    // The CPU delegate repeats itself: the same image gives the same points as the first run.
    for (const [pointId, point] of Object.entries(afterRun)) {
      if (pointId in mine) continue;
      expect(Math.hypot(point.x - first[pointId].x, point.y - first[pointId].y), pointId).toBeLessThan(0.01);
    }
    expect(await recordedDelegate(tab.page)).toBe("CPU");
  });

  it("undoes the run in one step, back to exactly the set before it", async () => {
    expect((await history(tab.page)).canUndo).toBe(true);
    await undo(tab.page);
    await sleep(300);
    expect(await read()).toEqual(beforeRun);
    expect((await history(tab.page)).canRedo).toBe(true);
  });

  it("redoes it", async () => {
    await redo(tab.page);
    await sleep(300);
    expect(await read()).toEqual(afterRun);
  });

  it("keeps them after a reload and another Detect", async () => {
    await waitForSaved(tab.page);
    await tab.page.reload({ waitUntil: "domcontentloaded" });
    await waitForLandmarks(tab.page, 30);
    // What storage holds, before anything runs: provenance survived the round trip.
    expect(await read()).toEqual(afterRun);
    expect((await history(tab.page)).canUndo).toBe(false);

    expect(await detect(tab.page)).toBe("ok");
    const again = await read();
    expectMineUntouched(again, "after reload and Detect");
    expectTheRestDetected(again, "after reload and Detect");
    expect(again[REMOVED], "the removed landmark after reload and Detect").toBeUndefined();
    expect((await history(tab.page)).canUndo).toBe(true);
    await waitForSaved(tab.page);
  });

  it("offers the CPU as the delegate until another one is chosen", async () => {
    expect(await delegateSetting(tab.page, session.baseUrl)).toBe("CPU");
  });

  it("uses the GPU when it was chosen in Settings, records it, and still keeps the person's points", async () => {
    await chooseDelegate(tab.page, session.baseUrl, "GPU");
    await openEditor(tab.page, session.baseUrl, id, "front");
    await waitForLandmarks(tab.page, 30);
    expect(await recordedDelegate(tab.page), "the stored set still says how it was produced").toBe("CPU");

    expect(await detect(tab.page)).toBe("ok");
    expect(await recordedDelegate(tab.page)).toBe("GPU");
    const info = await detectionInfo(tab.page);
    expect(info.delegate).toBe("GPU");
    expect(info.requestedDelegate).toBe("GPU");
    expect(info.text).toContain("GPU delegate");

    const onGpu = await read();
    expectMineUntouched(onGpu, "after a GPU run");
    expectTheRestDetected(onGpu, "after a GPU run");
    await waitForSaved(tab.page);
  });

  it("reads a stored GPU from the time it was the default as no choice at all", async () => {
    // What every installation has in storage that changed any preference before 2026-11-12.
    await tab.page.goto(`${session.baseUrl}/settings`, { waitUntil: "domcontentloaded" });
    await tab.page.evaluate(() => {
      const stored = JSON.parse(localStorage.getItem("facelab.settings.v2") ?? "{}");
      stored.detection = { modelUrls: [], delegate: "GPU", autoRunOnOpen: false };
      localStorage.setItem("facelab.settings.v2", JSON.stringify(stored));
    });
    expect(await delegateSetting(tab.page, session.baseUrl)).toBe("CPU");

    await openEditor(tab.page, session.baseUrl, id, "front");
    await waitForLandmarks(tab.page, 30);
    expect(await recordedDelegate(tab.page), "the GPU run of the previous test is what storage holds").toBe("GPU");
    expect(await detect(tab.page)).toBe("ok");
    expect(await recordedDelegate(tab.page)).toBe("CPU");
    expectMineUntouched(await read(), "after going back to the CPU");
    expect(applicationErrors(tab.console)).toEqual([]);
  });
});

/**
 * A run takes seconds, and a person does not wait. Two things can change before the result arrives:
 * the view on screen, and the analysis that is open. The result belongs to the photograph the run
 * was started on and to nothing else.
 */
describe("a detection that outlives what it was started on (synthetic renders)", () => {
  let session: Session;
  let tab: Tab;
  /** Two images: the frontal render as the front view, the 40° render filed as the side view. */
  let first: string;
  /** Another head pose, so its landmarks cannot be mistaken for the first analysis's. */
  let second: string;
  let secondBefore: Record<string, Stored>;

  const read = async (): Promise<Record<string, Stored>> =>
    Object.fromEntries(
      (await landmarks(tab.page)).map((point) => [point.id, { x: point.x, y: point.y, source: point.source }]),
    );

  beforeAll(async () => {
    session = await openSession();
    tab = await session.newTab();
    const { front, threeQuarter, turn25 } = session.renders;

    await stageImages(tab.page, session.baseUrl, [front.file, threeQuarter.file]);
    first = await createAnalysis(tab.page);
    expect(await waitForDetection(tab.page, 0)).toBe("ok");
    await waitForLandmarks(tab.page, 30);
    await waitForSaved(tab.page);

    await stageImages(tab.page, session.baseUrl, [turn25.file]);
    second = await createAnalysis(tab.page);
    expect(await waitForDetection(tab.page, 0)).toBe("ok");
    await waitForLandmarks(tab.page, 30);
    await waitForSaved(tab.page);
    secondBefore = await read();
  });
  afterAll(() => session?.close());
  keepEvidenceOnFailure(() => tab);

  it("lands in the view it was started on, and files no undo step under the view on screen", async () => {
    await openEditor(tab.page, session.baseUrl, first, "front");
    await waitForLandmarks(tab.page, 30);
    const dragged = await dragLandmark(tab.page, "menton", 22, 15);
    const { runs } = await detectionState(tab.page);

    // Detect on the front view, and the side view opened before the run has done anything.
    await clickAtOnce(tab.page, [{ button: "Detect" }, { button: "Side" }]);
    await tab.page.waitForSelector('[data-testid="landmark-editor"][data-view="side"]', { timeout: 10_000 });
    expect(await waitForDetection(tab.page, runs)).toBe("ok");

    // The side view never had landmarks and still has none. An undo step filed here would hold the
    // *front* set, and Ctrl+Z would write it into the side view.
    expect(await landmarks(tab.page)).toEqual([]);
    expect((await history(tab.page)).canUndo).toBe(false);
    await undo(tab.page);
    await sleep(300);
    expect(await landmarks(tab.page)).toEqual([]);

    // The result is where it belongs, merged with the correction made before the run.
    await switchView(tab.page, "front");
    await waitForLandmarks(tab.page, 30);
    const frontView = await read();
    expect(frontView.menton).toEqual({ x: dragged.after.x, y: dragged.after.y, source: "adjusted" });
    expect(Object.values(frontView).filter((point) => point.source === "detected").length).toBeGreaterThanOrEqual(30);
    await waitForSaved(tab.page);
  });

  it("is discarded when another analysis was opened meanwhile — and says so", async () => {
    await openEditor(tab.page, session.baseUrl, first, "front"); // a new page load: the detector is not loaded yet
    await waitForLandmarks(tab.page, 30);
    const firstBefore = await read();

    // The model is held back, so the run started below is still loading it while the other analysis opens.
    const release = tab.network.holdModel();
    const modelRequests = tab.network.of("model").length;
    await tab.page.click('button[aria-haspopup="listbox"]');
    await tab.page.waitForSelector(`[data-analysis-id="${second}"]`, { timeout: 10_000 });
    await clickAtOnce(tab.page, [{ button: "Detect" }, { selector: `[data-analysis-id="${second}"]` }]);

    await tab.page.waitForFunction((path) => location.pathname === path, { timeout: 60_000 }, `/analysis/${second}`);
    await waitForOpenAnalysis(tab.page, second); // the other analysis is the open one now
    while (tab.network.of("model").length === modelRequests) await sleep(50); // the run is waiting for the model
    release();

    await tab.page.waitForFunction(() => document.body.innerText.includes("Detection result discarded"), {
      timeout: 120_000,
    });

    // Neither analysis changed: not the one that is open, not the one the run was started on.
    await openEditor(tab.page, session.baseUrl, second, "front");
    await waitForLandmarks(tab.page, 30);
    expect(await read()).toEqual(secondBefore);
    await openEditor(tab.page, session.baseUrl, first, "front");
    await waitForLandmarks(tab.page, 30);
    expect(await read()).toEqual(firstBefore);
    expect(applicationErrors(tab.console)).toEqual([]);
  });
});

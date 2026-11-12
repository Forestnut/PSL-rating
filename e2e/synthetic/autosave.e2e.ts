/**
 * The last change survives the page.
 *
 * Before the save queue, an edit followed at once by a reload, a navigation or a closed tab was lost
 * every time: the write waited 450 ms and nothing ran when the page was hidden.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keepEvidenceOnFailure, openSession, type Session, type Tab } from "../support/context";
import { createAnalysis, dragLandmark, journalKeys, landmark, landmarks, openEditor, sleep, stageImages, waitForDetection, waitForLandmarks, waitForSaved } from "../support/app";

const ROUNDS = 3;

describe("autosave (synthetic render)", () => {
  let session: Session;
  let tab: Tab;
  let id: string;

  const reopen = async (target: Tab) => {
    await openEditor(target.page, session.baseUrl, id, "front");
    await waitForLandmarks(target.page, 30);
  };

  beforeAll(async () => {
    session = await openSession();
    tab = await session.newTab();
    await stageImages(tab.page, session.baseUrl, [session.renders.front.file]);
    id = await createAnalysis(tab.page);
    expect(await waitForDetection(tab.page, 0)).toBe("ok");
    await waitForLandmarks(tab.page, 30);
    await waitForSaved(tab.page);
  });
  afterAll(() => session?.close());
  keepEvidenceOnFailure(() => tab);

  it("keeps an edit when the page is reloaded at once", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const { before, after } = await dragLandmark(tab.page, "menton", round % 2 ? -14 : 14, 9);
      expect({ x: after.x, y: after.y }, "the drag itself must have been applied").not.toEqual({ x: before.x, y: before.y });
      await tab.page.reload({ waitUntil: "domcontentloaded" }); // no pause: the quiet period has not passed
      await waitForLandmarks(tab.page, 30);
      const stored = await landmark(tab.page, "menton");
      expect({ x: stored.x, y: stored.y }, `round ${round + 1}`).toEqual({ x: after.x, y: after.y });
    }
  });

  it("keeps an edit when the tab navigates to another address at once", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const { after } = await dragLandmark(tab.page, "pronasale", 11, round % 2 ? -8 : 8);
      await tab.page.goto(`${session.baseUrl}/settings`, { waitUntil: "domcontentloaded" });
      await reopen(tab);
      const stored = await landmark(tab.page, "pronasale");
      expect({ x: stored.x, y: stored.y }, `round ${round + 1}`).toEqual({ x: after.x, y: after.y });
    }
  });

  it("keeps an edit when the tab is closed at once", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const { after } = await dragLandmark(tab.page, "glabella", round % 2 ? -10 : 10, 7);
      await tab.page.close();
      tab = await session.newTab();
      await reopen(tab);
      const stored = await landmark(tab.page, "glabella");
      expect({ x: stored.x, y: stored.y }, `round ${round + 1}`).toEqual({ x: after.x, y: after.y });
    }
  });

  it("leaves no journal entry behind once the store has the change", async () => {
    await sleep(500);
    expect(await journalKeys(tab.page)).toEqual([]);
  });

  it("keeps automatic detection when the page is left right after it", async () => {
    // The first observation of the defect: detection finished, the test navigated on, the landmarks were gone.
    await stageImages(tab.page, session.baseUrl, [session.renders.front.file]);
    const fresh = await createAnalysis(tab.page);
    expect(await waitForDetection(tab.page, 0)).toBe("ok");
    await tab.page.goto(`${session.baseUrl}/settings`, { waitUntil: "domcontentloaded" });
    await openEditor(tab.page, session.baseUrl, fresh, "front");
    await waitForLandmarks(tab.page, 30);
    expect((await landmarks(tab.page)).length).toBeGreaterThanOrEqual(30);
  });
});

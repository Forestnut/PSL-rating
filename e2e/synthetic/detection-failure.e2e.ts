/** When detection cannot run, the app says so, keeps what is there, and recovers when it can. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keepEvidenceOnFailure, openSession, type Session, type Tab } from "../support/context";
import { applicationErrors } from "../support/network";
import {
  createAnalysis,
  detect,
  landmarks,
  openEditor,
  stageImages,
  waitForDetection,
  waitForLandmarks,
  waitForSaved,
} from "../support/app";

describe("detection failures (synthetic render)", () => {
  let session: Session;
  let tab: Tab;
  let id: string;
  let placed: number;

  beforeAll(async () => {
    session = await openSession();
    tab = await session.newTab();
    await stageImages(tab.page, session.baseUrl, [session.renders.front.file]);
    id = await createAnalysis(tab.page);
    expect(await waitForDetection(tab.page, 0)).toBe("ok");
    await waitForLandmarks(tab.page, 30);
    await waitForSaved(tab.page);
    placed = (await landmarks(tab.page)).length;
  });
  afterAll(() => session?.close());
  keepEvidenceOnFailure(() => tab);

  it("reports 'unavailable' when the model is missing locally and the CDN is unreachable", async () => {
    tab.network.model = "missing"; // a fresh checkout: public/models/ is empty
    tab.network.foreign = "offline";
    await openEditor(tab.page, session.baseUrl, id, "front");
    await waitForLandmarks(tab.page, placed);
    expect(await detect(tab.page)).toBe("unavailable");
  });

  it("keeps the landmarks that were already placed", async () => {
    expect((await landmarks(tab.page)).length).toBe(placed);
  });

  it("explains what to do and offers the manual path", async () => {
    await tab.page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[role="tab"], button')]
        .find((element) => element.textContent?.trim() === "Quality")
        ?.click(),
    );
    await tab.page.waitForFunction(() => document.body.innerText.includes("Detection is not available"), {
      timeout: 30_000,
    });
    const text = await tab.page.evaluate(() => document.body.innerText);
    expect(text).toContain("public/models/");
    expect(text).toContain("Copy diagnostics");
    expect(text).toContain("Place missing");
  });

  it("tried the CDN only after the local model was missing, and logged no error of its own", () => {
    expect(tab.network.of("model-cdn").length).toBeGreaterThan(0);
    // The browser reports the refused requests itself; the application adds nothing at error level.
    expect(applicationErrors(tab.console)).toEqual([]);
  });

  it("detects again once the model is back", async () => {
    tab.network.model = "available";
    await openEditor(tab.page, session.baseUrl, id, "front"); // a new page load; probe results are not carried over
    await waitForLandmarks(tab.page, placed);
    expect(await detect(tab.page)).toBe("ok");
  });
});

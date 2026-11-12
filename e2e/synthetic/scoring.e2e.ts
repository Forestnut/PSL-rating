/** The Scoring page lists each missing input once, and the overview says how much it leaves out. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keepEvidenceOnFailure, openSession, type Session, type Tab } from "../support/context";
import { applicationErrors } from "../support/network";
import { createAnalysis, detect, missingInputs, openEditor, stageImages, waitForDetection, waitForLandmarks, waitForSaved } from "../support/app";

describe("scoring pages (synthetic renders)", () => {
  let session: Session;
  let tab: Tab;
  let id: string;

  beforeAll(async () => {
    session = await openSession();
    tab = await session.newTab();
    await stageImages(tab.page, session.baseUrl, [session.renders.front.file, session.renders.threeQuarter.file]);
    id = await createAnalysis(tab.page);
    expect(await waitForDetection(tab.page, 0)).toBe("ok");
    await waitForLandmarks(tab.page, 30);
    // The second staged image took the next free role, "side"; it is a three-quarter render, which the detector can read.
    await openEditor(tab.page, session.baseUrl, id, "side");
    expect(await detect(tab.page)).toBe("ok");
    await waitForSaved(tab.page);
  });
  afterAll(() => session?.close());
  keepEvidenceOnFailure(() => tab);

  it("lists every missing input exactly once", async () => {
    const { announced, keys } = await missingInputs(tab.page, session.baseUrl, id);
    expect(keys.length).toBeGreaterThan(0);
    expect(new Set(keys).size).toBe(keys.length); // an input used by a pillar and a region used to appear twice
    expect(announced).toBe(keys.length); // and the list used to stop at 25 rows
    for (const key of keys) expect(key).toMatch(/^(metric|feature):.+/);
  });

  it("says on the overview how many inputs it does not list", async () => {
    const { keys } = await missingInputs(tab.page, session.baseUrl, id);
    await tab.page.goto(`${session.baseUrl}/analysis/${id}`, { waitUntil: "domcontentloaded" });
    await tab.page.waitForFunction(() => /inputs missing/.test(document.body.innerText), { timeout: 60_000 });
    const text = await tab.page.evaluate(() => {
      const details = [...document.querySelectorAll("details")].find((element) => /inputs missing/.test(element.textContent ?? ""));
      details?.querySelector("summary")?.click();
      return details?.textContent ?? "";
    });
    expect(text).toContain(`${keys.length} inputs missing`);
    if (keys.length > 10) expect(text).toContain(`+${keys.length - 10} more`);
  });

  it("renders both pages without an error", () => {
    expect(applicationErrors(tab.console)).toEqual([]);
  });
});

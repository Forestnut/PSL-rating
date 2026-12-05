/** Every page route answers and renders without an error; an unknown address shows the not-found page. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keepEvidenceOnFailure, openSession, type Session, type Tab } from "../support/context";
import { applicationErrors } from "../support/network";
import { createAnalysis, sleep, stageImages, waitForDetection, waitForSaved } from "../support/app";

const WORKSPACE_ROUTES = ["/", "/new", "/library", "/history", "/compare", "/facegpt", "/profiles", "/settings"];
const ANALYSIS_SECTIONS = [
  "",
  "/summary",
  "/editor",
  "?tab=side",
  "?tab=dimorphism",
  // The old per-pillar pages now redirect to the matching Results tab; keep the links alive.
  "/harmony",
  "/angularity",
  "/dimorphism",
  "/features",
  "/scoring",
  "/report",
  "/ai",
];

describe("routes (synthetic render)", () => {
  let session: Session;
  let tab: Tab;
  let id: string;

  beforeAll(async () => {
    session = await openSession();
    tab = await session.newTab();
    await stageImages(tab.page, session.baseUrl, [session.renders.front.file]);
    id = await createAnalysis(tab.page);
    expect(await waitForDetection(tab.page, 0)).toBe("ok");
    await waitForSaved(tab.page);
  });
  afterAll(() => session?.close());
  keepEvidenceOnFailure(() => tab);

  const visit = async (route: string) => {
    const before = tab.console.length;
    const response = await tab.page.goto(`${session.baseUrl}${route}`, { waitUntil: "domcontentloaded" });
    // Give the client a moment to hydrate, read storage and render the route's content.
    await tab.page.waitForFunction(() => document.body.innerText.trim().length > 40, { timeout: 60_000 });
    await sleep(600);
    // 304 is the same page served from the browser's cache: the suite has been there before.
    const status = response?.status() ?? 0;
    return { status: status === 304 ? 200 : status, errors: applicationErrors(tab.console.slice(before)) };
  };

  it.each(WORKSPACE_ROUTES)("%s answers 200 and renders cleanly", async (route) => {
    expect(await visit(route)).toEqual({ status: 200, errors: [] });
  });

  it.each(ANALYSIS_SECTIONS)("/analysis/[id]%s answers 200 and renders cleanly", async (section) => {
    expect(await visit(`/analysis/${id}${section}`)).toEqual({ status: 200, errors: [] });
    expect(await tab.page.evaluate(() => document.body.innerText)).not.toContain("Analysis not found");
  });

  it("shows the not-found page for an unknown address", async () => {
    // The app is a single page served from one file, so the server answers 200 for every address and
    // the router says "not found".
    await tab.page.goto(`${session.baseUrl}/no-such-page`, { waitUntil: "domcontentloaded" });
    await tab.page.waitForSelector('[data-testid="not-found"]', { timeout: 60_000 });
  });

  it("says 'not found' for an analysis that does not exist, instead of rendering an empty one", async () => {
    await tab.page.goto(`${session.baseUrl}/analysis/does-not-exist/scoring`, { waitUntil: "domcontentloaded" });
    await tab.page.waitForFunction(() => document.body.innerText.includes("Analysis not found"), { timeout: 60_000 });
  });

  it("Settings says what the automatic snapshot rule does, and the switch still sets the same setting", async () => {
    // The label used to read "Freeze a snapshot each time you save"; the rule takes at most one in
    // ten minutes (`tests/first-snapshot.test.ts`). Only the words changed: this holds the words,
    // and that the control under them is the one it was.
    const LABEL = "Freeze a snapshot when changes are saved — at most one every 10 minutes";
    const control = `button[role="switch"][aria-label="${LABEL}"]`;
    await tab.page.goto(`${session.baseUrl}/settings`, { waitUntil: "domcontentloaded" });
    await tab.page.waitForSelector('[data-settings-tab="defaults"]', { timeout: 60_000 });
    // The tab buttons are in the server-rendered markup before React listens to them.
    for (let attempt = 0; attempt < 40 && !(await tab.page.$(control)); attempt += 1) {
      await tab.page.$eval('[data-settings-tab="defaults"]', (button) => (button as HTMLElement).click());
      await sleep(250);
    }
    const stored = () =>
      tab.page.evaluate(
        () =>
          (
            JSON.parse(localStorage.getItem("facelab.settings.v2") ?? "{}") as {
              analysis?: { autoSnapshotOnSave?: boolean };
            }
          ).analysis?.autoSnapshotOnSave,
      );
    const shown = () => tab.page.$eval(control, (button) => button.getAttribute("aria-checked"));

    expect(await tab.page.$$eval(control, (buttons) => buttons.length), "one switch carries the label").toBe(1);
    expect(await tab.page.evaluate(() => document.body.innerText)).not.toContain("each time you save");
    // A fresh browser has nothing stored: what is shown is the default, on, as before.
    expect(await shown()).toBe("true");

    await tab.page.click(control);
    await tab.page.waitForFunction(
      (selector) => document.querySelector(selector)?.getAttribute("aria-checked") === "false",
      { timeout: 10_000 },
      control,
    );
    expect(await stored()).toBe(false);

    await tab.page.click(control);
    await tab.page.waitForFunction(
      (selector) => document.querySelector(selector)?.getAttribute("aria-checked") === "true",
      { timeout: 10_000 },
      control,
    );
    expect(await stored()).toBe(true);
  });

  // The AI routes moved to apps/api (NestJS) and are tested there (apps/api/test).
});

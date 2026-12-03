/**
 * Which hosts the app talks to.
 *
 * FaceLab's rule is that nothing leaves the device unless the user asks for it
 * (`PROJECT_GUIDELINES.md` §8.2). This spec fails on any request to a host other than the app's own,
 * so a dependency upgrade cannot add one unnoticed.
 *
 * Why it watches for more than a minute: `@mediapipe/tasks-vision` 1.x reports usage metrics to
 * Google about 60 s after a detector was created and again when it is closed
 * (`docs/research/mediapipe-benchmark.md`). The project is pinned to 0.10.35, which has no such logger. If
 * this spec starts failing after a version change, that is the reason — do not relax it, re-run
 * `npm run bench:mediapipe` and decide again.
 *
 * No request leaves the machine during the run: the harness refuses every third-party request.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { REPO_ROOT } from "../support/env";
import { keepEvidenceOnFailure, openSession, type Session, type Tab } from "../support/context";
import { createAnalysis, sleep, stageImages, waitForDetection, waitForSaved } from "../support/app";

const installed = (
  JSON.parse(readFileSync(path.join(REPO_ROOT, "node_modules/@mediapipe/tasks-vision/package.json"), "utf8")) as {
    version: string;
  }
).version;
/** The 1.x logger reports every 60 s; allow for a slow machine. */
const WATCH_MS = 80_000;

const describeRequests = (tab: Tab, kind: "telemetry" | "other" | "model-cdn"): string[] =>
  tab.network.of(kind).map((request) => `${request.method} ${request.url}`);

describe("third-party requests (synthetic render)", () => {
  let session: Session;
  let tab: Tab;
  let detectorCreatedAt = 0;

  beforeAll(async () => {
    session = await openSession();
    tab = await session.newTab();
    await stageImages(tab.page, session.baseUrl, [session.renders.front.file]);
    await createAnalysis(tab.page);
    expect(await waitForDetection(tab.page, 0)).toBe("ok");
    detectorCreatedAt = Date.now();
    await waitForSaved(tab.page);
  });
  afterAll(() => session?.close());
  keepEvidenceOnFailure(() => tab);

  it("contacts no other host while importing and detecting", () => {
    expect(describeRequests(tab, "other")).toEqual([]);
    expect(describeRequests(tab, "model-cdn")).toEqual([]);
    expect(describeRequests(tab, "telemetry")).toEqual([]);
  });

  it(`@mediapipe/tasks-vision ${installed} sends no usage metrics while a detector stays loaded`, async () => {
    // Keep the page — and with it the detector — alive, as a person does while editing.
    while (Date.now() - detectorCreatedAt < WATCH_MS && tab.network.of("telemetry").length === 0) await sleep(1000);
    expect(describeRequests(tab, "telemetry")).toEqual([]);
  });

  it("sends nothing when the page, and with it the detector, goes away", async () => {
    // The 1.x logger also reports on close; leaving the editor releases the page's detector.
    await tab.page.goto(`${session.baseUrl}/settings`, { waitUntil: "networkidle0" });
    await sleep(2000);
    expect(describeRequests(tab, "telemetry")).toEqual([]);
    expect(describeRequests(tab, "other")).toEqual([]);
    expect(describeRequests(tab, "model-cdn")).toEqual([]);
  });
});

/**
 * Which hosts the app talks to.
 *
 * FaceLab's rule is that nothing leaves the device unless the user asks for it. This spec fails on any
 * request to a host it does not know, so a dependency upgrade cannot add one unnoticed.
 *
 * One exception is known and recorded here instead of being hidden: `@mediapipe/tasks-vision` 1.x
 * reports usage metrics to Google about a minute after a detector was created (see
 * `docs/mediapipe-benchmark.md`). The expectation follows the installed version: with a release that
 * has no logger, the same test asserts that nothing is sent.
 *
 * No request leaves the machine during the run: the harness refuses every third-party request.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { REPO_ROOT } from "../support/env";
import { keepEvidenceOnFailure, openSession, type Session, type Tab } from "../support/context";
import { TELEMETRY_HOST } from "../support/network";
import { createAnalysis, sleep, stageImages, waitForDetection, waitForSaved } from "../support/app";

const installed = (JSON.parse(readFileSync(path.join(REPO_ROOT, "node_modules/@mediapipe/tasks-vision/package.json"), "utf8")) as { version: string }).version;
/** The usage logger arrived with 1.0.0. */
const reportsUsage = Number(installed.split(".")[0]) >= 1;
/** The logger reports every 60 s; allow for a slow machine. */
const WATCH_MS = 80_000;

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
    expect(tab.network.of("other").map((request) => request.url)).toEqual([]);
    expect(tab.network.of("model-cdn").map((request) => request.url)).toEqual([]);
  });

  it(
    reportsUsage
      ? `known exception: @mediapipe/tasks-vision ${installed} contacts ${TELEMETRY_HOST} about a minute after detection`
      : `@mediapipe/tasks-vision ${installed} sends no usage metrics while a detector is loaded`,
    async () => {
      // Keep the page — and with it the detector — alive, as a person does while editing.
      while (Date.now() - detectorCreatedAt < WATCH_MS && (!reportsUsage || tab.network.of("telemetry").length === 0)) await sleep(1000);
      const reports = tab.network.of("telemetry");
      if (!reportsUsage) {
        expect(reports.map((request) => `${request.method} ${request.url}`)).toEqual([]);
        return;
      }
      expect(reports.length).toBeGreaterThan(0);
      for (const request of reports) {
        expect(request.url).toBe(`https://${TELEMETRY_HOST}/v1/log`);
        // With the browser's normal security only the CORS preflight is visible here, because the
        // harness refuses it. Should a report get through, it is a few hundred bytes of counters —
        // nowhere near the size of an image or a landmark set.
        expect(["OPTIONS", "POST"]).toContain(request.method);
        expect(request.body?.length ?? 0).toBeLessThan(2048);
      }
    }
  );

  it("still knows every host it contacted", () => {
    expect(tab.network.of("other").map((request) => request.url)).toEqual([]);
  });
});

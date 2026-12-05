/**
 * The Scoring page lists each missing input once, the overview says how much it leaves out, and a
 * score that rests on part of the model says so — with what would supply the rest.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keepEvidenceOnFailure, openSession, type Session, type Tab } from "../support/context";
import { applicationErrors } from "../support/network";
import {
  clickButton,
  createAnalysis,
  detect,
  historyCoverage,
  missingInputs,
  openEditor,
  pageWidth,
  scoringSummary,
  stageImages,
  storeSnapshotsAsOlderEngine,
  waitForDetection,
  waitForLandmarks,
  waitForSaved,
} from "../support/app";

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
    await tab.page.goto(`${session.baseUrl}/analysis/${id}/summary`, { waitUntil: "domcontentloaded" });
    await tab.page.waitForFunction(() => /inputs missing/.test(document.body.innerText), { timeout: 60_000 });
    const text = await tab.page.evaluate(() => {
      const details = [...document.querySelectorAll("details")].find((element) =>
        /inputs missing/.test(element.textContent ?? ""),
      );
      details?.querySelector("summary")?.click();
      return details?.textContent ?? "";
    });
    expect(text).toContain(`${keys.length} inputs missing`);
    if (keys.length > 10) expect(text).toContain(`+${keys.length - 10} more`);
  });

  it("gives two coverage figures that agree when every photograph has landmarks", async () => {
    const summary = await scoringSummary(tab.page, session.baseUrl, id);
    expect(summary.model).toBeGreaterThan(0);
    expect(summary.model).toBeLessThan(1); // no feature is rated
    expect(summary.photo).toBe(summary.model); // nothing waits for a photograph
    expect(summary.missingByState["no-view"] ?? 0).toBe(0);
    expect(summary.actions.some((action) => /^Add a/.test(action))).toBe(false);
    expect(summary.actions).toContain("Rate the features: 32 features are not rated.");
  });

  describe("with a front photograph only", () => {
    let frontOnly: string;

    beforeAll(async () => {
      await stageImages(tab.page, session.baseUrl, [session.renders.front.file]);
      frontOnly = await createAnalysis(tab.page);
      expect(await waitForDetection(tab.page, 0)).toBe("ok");
      await waitForLandmarks(tab.page, 30);
      await waitForSaved(tab.page);
    });

    it("shows the score as partial and says what it rests on", async () => {
      const summary = await scoringSummary(tab.page, session.baseUrl, frontOnly);
      expect(summary.partialNotice).toContain("Partial model");
      expect(summary.partialNotice).toMatch(/This score comes from \d+% of the scoring model\./);
      expect(summary.dialPartial).toBe(true);
      expect(summary.dialText).toMatch(/^partial · \d+% of the model$/);
      // The score itself is on the dial, unchanged by the label, and the label is read out with it.
      expect(summary.headline).toMatch(/: \d+(\.\d+)? — partial, from \d+% of the model$/);
    });

    it("tells a missing photograph from missing landmarks and from unrated features", async () => {
      const summary = await scoringSummary(tab.page, session.baseUrl, frontOnly);
      // Thirty metrics can only be measured on a side photograph. They used to be in no pillar; nine
      // of them were listed as "Missing landmarks" because a region named them.
      expect(summary.missingByState["no-view"]).toBe(30);
      expect(summary.missingByState["unrated"]).toBe(32);
      expect(summary.actions[0]).toBe("Add a side photograph: 30 inputs need one.");
      expect(summary.actions).toContain("Rate the features: 32 features are not rated.");
      // The pillar shows what it is waiting for instead of being empty.
      expect(summary.pillars.find((pillar) => pillar.id === "harmony.side")).toEqual({
        id: "harmony.side",
        present: 0,
        asked: 19,
        coverage: 0,
      });
      const angularity = summary.pillars.find((pillar) => pillar.id === "angularity")!;
      expect(angularity.asked).toBe(13);
      expect(angularity.present).toBeLessThanOrEqual(7); // its six side metrics cannot be among them
      expect(angularity.coverage).toBeLessThan(1); // it used to read 100 %
    });

    it("counts the side metrics in model coverage and leaves them out of photo coverage", async () => {
      const summary = await scoringSummary(tab.page, session.baseUrl, frontOnly);
      expect(summary.model).toBeGreaterThan(0.3);
      expect(summary.model).toBeLessThan(0.8);
      expect(summary.photo).toBeGreaterThan(summary.model);
      expect(summary.photo).toBeLessThanOrEqual(1);
    });

    it("carries the caveat to the overview and the printed report", async () => {
      for (const route of ["/summary", "/report"]) {
        await tab.page.goto(`${session.baseUrl}/analysis/${frontOnly}${route}`, { waitUntil: "domcontentloaded" });
        await tab.page.waitForSelector('[data-testid="coverage-note"]', { timeout: 60_000 });
        const note = await tab.page.$eval('[data-testid="coverage-note"]', (element) => element.textContent ?? "");
        expect(note, route || "overview").toMatch(
          /^Partial model: \d+% of it was evaluated — 30 inputs need a side photograph/,
        );
        expect(
          await tab.page.$eval('[data-testid="score-coverage"]', (element) => (element as HTMLElement).dataset.partial),
        ).toBe("true");
      }
    });

    it("says on the overview how many metrics wait for the side photograph", async () => {
      await tab.page.goto(`${session.baseUrl}/analysis/${frontOnly}/summary`, { waitUntil: "domcontentloaded" });
      await tab.page.waitForSelector('[data-testid="side-view-waiting"]', { timeout: 60_000 });
      // The notice used to read "0 side-view metrics cannot be evaluated".
      expect(await tab.page.$eval('[data-testid="side-view-waiting"]', (element) => element.textContent)).toBe(
        "30 side-view metrics cannot be evaluated.",
      );
    });

    it("fits a phone screen, with the reason of every missing input readable", async () => {
      await tab.page.setViewport({ width: 390, height: 844 });
      try {
        await scoringSummary(tab.page, session.baseUrl, frontOnly);
        // 422 px before this step (the header controls could not wrap), 631 px with the longer rows.
        expect(await pageWidth(tab.page)).toEqual({ page: 390, screen: 390 });
        const rows = await tab.page.$$eval('[data-testid="missing-inputs"] [data-input]', (elements) => {
          const panel = document.querySelector('[data-testid="missing-inputs"]')!.getBoundingClientRect();
          return elements.map((row) => {
            const reason = row.querySelector<HTMLElement>("[data-reason]")!;
            const box = reason.getBoundingClientRect();
            return {
              inside: box.left >= panel.left && box.right <= panel.right + 0.5,
              cut: reason.scrollWidth > reason.clientWidth,
              text: reason.textContent?.trim() ?? "",
            };
          });
        });
        expect(rows).toHaveLength(62);
        expect(rows.filter((row) => !row.inside || row.cut)).toEqual([]);
        expect(rows.filter((row) => row.text === "Needs a side photograph")).toHaveLength(30);
        expect(rows.filter((row) => row.text === "Not rated")).toHaveLength(32);
        // A pillar keeps its name: the controls wrap under it.
        const names = await tab.page.$$eval("[data-pillar] button span", (labels) =>
          labels.map((label) => ({ text: label.textContent ?? "", cut: label.scrollWidth > label.clientWidth })),
        );
        expect(names.filter((name) => name.cut)).toEqual([]);
      } finally {
        await tab.page.setViewport({ width: 1280, height: 900 });
      }
    });

    it("marks a coverage figure that an older engine counted differently", async () => {
      await tab.page.goto(`${session.baseUrl}/analysis/${frontOnly}/scoring`, { waitUntil: "domcontentloaded" });
      await tab.page.waitForSelector('[data-testid="model-coverage"]', { timeout: 60_000 });
      await clickButton(tab.page, "Snapshot");
      await waitForSaved(tab.page);
      const fresh = await historyCoverage(tab.page, session.baseUrl);
      expect(fresh.rows.length).toBeGreaterThan(1);
      expect(fresh.rows.every((row) => row.count === "model")).toBe(true);
      expect(fresh.note).toBeNull(); // one way of counting: nothing to tell apart

      // The snapshots of this analysis become "written by 0.5.1"; the other analysis keeps its own.
      const aged = await storeSnapshotsAsOlderEngine(tab.page, frontOnly);
      expect(aged).toBeGreaterThan(0);
      const mixed = await historyCoverage(tab.page, session.baseUrl);
      const mine = mixed.rows.filter((row) => row.analysis === frontOnly);
      expect(mine).toHaveLength(aged);
      expect(mine.every((row) => row.count === "legacy" && /\(older count\)$/.test(row.text))).toBe(true);
      const others = mixed.rows.filter((row) => row.analysis !== frontOnly);
      expect(others.length).toBeGreaterThan(0);
      expect(others.every((row) => row.count === "model" && !/older count/.test(row.text))).toBe(true);
      expect(mixed.note).toContain("Coverage is counted differently since engine 0.5.2");
      expect(mixed.note).toContain("The scores are unaffected");

      // A snapshot taken now is counted the present way, next to the older ones of the same analysis.
      await tab.page.goto(`${session.baseUrl}/analysis/${frontOnly}/scoring`, { waitUntil: "domcontentloaded" });
      await tab.page.waitForSelector('[data-testid="model-coverage"]', { timeout: 60_000 });
      await clickButton(tab.page, "Snapshot");
      await waitForSaved(tab.page);
      const after = (await historyCoverage(tab.page, session.baseUrl)).rows.filter((row) => row.analysis === frontOnly);
      expect(after.map((row) => row.count)).toEqual(["model", ...Array.from({ length: aged }, () => "legacy")]);
    });
  });

  it("renders these pages without an error", () => {
    expect(applicationErrors(tab.console)).toEqual([]);
  });
});

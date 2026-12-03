/**
 * Detection measured against hand-placed reference landmarks on real photographs.
 *
 * This is the only suite that says anything about accuracy on photographs. It runs only when
 * `FACELAB_REAL_PHOTOS` names a folder on this machine; the photographs are never part of the
 * repository, and the browser is kept offline for every host but the app itself.
 * Format and privacy notes: `e2e/real/README.md`.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ARTIFACTS_DIR, env } from "../support/env";
import { keepEvidenceOnFailure, openSession, type Session, type Tab } from "../support/context";
import {
  compareLandmarks,
  comparisonToMarkdown,
  parseManifest,
  scaleReference,
  type ReferenceManifest,
} from "../support/landmark-error";
import {
  createAnalysis,
  detect,
  landmarks,
  openEditor,
  photograph,
  stageImages,
  waitForPhotograph,
} from "../support/app";

const folder = env.realPhotos ? path.resolve(env.realPhotos) : null;
const manifestFile = folder ? path.join(folder, "manifest.json") : null;
const manifest: ReferenceManifest | null =
  manifestFile && existsSync(manifestFile) ? parseManifest(JSON.parse(readFileSync(manifestFile, "utf8"))) : null;

const ROLE_LABEL = { front: "Front", side: "Side", threeQuarter: "Three-quarter" } as const;

describe.skipIf(!manifest)("detection against reference landmarks (real photographs)", () => {
  let session: Session;
  let tab: Tab;
  const report: string[] = [];

  beforeAll(async () => {
    session = await openSession();
    tab = await session.newTab();
  });
  afterAll(async () => {
    await session?.close();
    const directory = path.join(ARTIFACTS_DIR, "real-photographs");
    mkdirSync(directory, { recursive: true });
    const header = [
      "# Detection against reference landmarks",
      "",
      `Photographs: ${folder} (not part of the repository)`,
      manifest?.description ? `Reference: ${manifest.description}` : "Reference: no description in the manifest",
      `Run: ${new Date().toISOString()}`,
      "",
    ];
    writeFileSync(path.join(directory, "report.md"), [...header, ...report].join("\n"));
  });
  keepEvidenceOnFailure(() => tab);

  for (const photo of manifest?.photos ?? []) {
    it(`${photo.file} (${photo.view})`, async () => {
      const file = path.join(folder!, photo.file);
      expect(existsSync(file), `${photo.file} is listed in the manifest but not in the folder`).toBe(true);

      await stageImages(tab.page, session.baseUrl, [file]);
      // A single image is filed as "front"; give it the role the manifest states.
      await tab.page.evaluate((label) => {
        const row = document.querySelector('[data-testid="staged-image"]');
        [...(row?.querySelectorAll<HTMLElement>('[role="tab"], button') ?? [])]
          .find((element) => element.textContent?.trim() === label)
          ?.click();
      }, ROLE_LABEL[photo.view]);
      await tab.page.waitForFunction(
        (role) => document.querySelector<HTMLElement>('[data-testid="staged-image"]')?.dataset.role === role,
        { timeout: 30_000 },
        photo.view,
      );
      const id = await createAnalysis(tab.page);

      // Open the view the photograph was filed under (the editor starts on the front view whatever
      // the analysis holds) and run detection explicitly, so the result does not depend on the
      // "detect after import" setting.
      await openEditor(tab.page, session.baseUrl, id, photo.view);
      await waitForPhotograph(tab.page);
      const outcome = await detect(tab.page);
      expect(outcome).toBe(photo.expect ?? "ok");
      if (outcome !== "ok") {
        report.push(comparisonToMarkdown(`${photo.file} (${photo.view})`, outcome, null));
        return;
      }

      const stored = await photograph(tab.page);
      // A uniform scale is assumed; a manifest whose width/height do not match the file would silently skew every error.
      expect(
        Math.abs(stored.width / stored.height - photo.width / photo.height),
        "the manifest's width/height do not match the file",
      ).toBeLessThan(0.01);
      const storedWidth = stored.width;
      const detected = Object.fromEntries(
        (await landmarks(tab.page)).map((point) => [point.id, { x: point.x, y: point.y }]),
      );
      const comparison = compareLandmarks(detected, scaleReference(photo, storedWidth));
      report.push(comparisonToMarkdown(`${photo.file} (${photo.view})`, outcome, comparison));

      expect(comparison.rows.length, "no reference landmark was detected at all").toBeGreaterThan(0);
      if (photo.maxMeanErrorPercent !== undefined && comparison.meanPercent !== null) {
        expect(comparison.meanPercent).toBeLessThanOrEqual(photo.maxMeanErrorPercent);
      }
    });
  }
});

if (!manifest) {
  describe("detection against reference landmarks (real photographs)", () => {
    it.skip(
      folder
        ? `skipped: ${manifestFile} does not exist`
        : "skipped: set FACELAB_REAL_PHOTOS to a folder with photographs and a manifest.json (see e2e/real/README.md)",
      () => undefined,
    );
  });
}

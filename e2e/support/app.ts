/**
 * Page helpers: what a person does in FaceLab, expressed once.
 *
 * Selectors use the `data-*` attributes the app publishes for this purpose (`data-testid`,
 * `data-point-id`, `data-detection`, …) and the visible name of a control where a person would
 * read it ("Detect", "Create analysis"). No class names, no positions in the DOM.
 */
import type { Page } from "puppeteer-core";

export type View = "front" | "side" | "threeQuarter";
export type DetectionState = "idle" | "running" | "ok" | "no-face" | "unavailable" | "failed";

export interface LandmarkOnScreen {
  id: string;
  /** Image pixels, exactly as stored. */
  x: number;
  y: number;
  /** Centre of the marker in viewport pixels. */
  screenX: number;
  screenY: number;
}

const EDITOR = '[data-testid="landmark-editor"]';
/** The SVG laid over the photograph; its viewBox is the stored image in pixels. */
const OVERLAY = `${EDITOR} [data-testid="image-overlay"]`;

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export const clickButton = async (page: Page, name: string): Promise<void> => {
  const clicked = await page.evaluate((label) => {
    const button = [...document.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === label && !candidate.disabled);
    button?.click();
    return Boolean(button);
  }, name);
  if (!clicked) throw new Error(`No enabled button named "${name}" on ${page.url()}`);
};

// ------------------------------------------------------------------------------------- import

export interface StagedImage {
  file: string;
  role: string;
}

/** Opens the import page and selects all files in one go, as a multi-file picker does. */
export const stageImages = async (page: Page, baseUrl: string, files: string[]): Promise<StagedImage[]> => {
  await page.goto(`${baseUrl}/new`, { waitUntil: "domcontentloaded" });
  const input = await page.waitForSelector('input[type="file"]', { timeout: 60_000 });
  // The input exists in the server-rendered markup before React has attached its change handler.
  await page.waitForFunction(() => document.body.innerText.includes("Choose files"), { timeout: 60_000 });
  await sleep(500);
  await input!.uploadFile(...files);
  await page.waitForFunction((count) => document.querySelectorAll('[data-testid="staged-image"]').length === count, { timeout: 60_000 }, files.length);
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-testid="staged-image"]')].map((row) => ({ file: row.dataset.file ?? "", role: row.dataset.role ?? "" }))
  );
};

/** Creates the analysis from the staged images and returns its id; the editor is open afterwards. */
export const createAnalysis = async (page: Page): Promise<string> => {
  await clickButton(page, "Create analysis");
  await page.waitForFunction(() => /\/analysis\/[^/]+\/editor/.test(location.pathname), { timeout: 120_000 });
  await page.waitForSelector(EDITOR, { timeout: 60_000 });
  return page.evaluate(() => location.pathname.split("/")[2]);
};

// ------------------------------------------------------------------------------------- editor

export const openEditor = async (page: Page, baseUrl: string, id: string, view: View): Promise<void> => {
  await page.goto(`${baseUrl}/analysis/${id}/editor?view=${view}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(`${EDITOR}[data-view="${view}"]`, { timeout: 60_000 });
};

/** Waits for the photograph of the current view; the overlay exists once it has been decoded from storage. */
export const waitForPhotograph = (page: Page, timeoutMs = 60_000) => page.waitForSelector(OVERLAY, { timeout: timeoutMs });

/** Size of the stored image in pixels and where the overlay sits in the window. */
export const photograph = (page: Page): Promise<{ width: number; height: number; top: number; bottom: number; windowHeight: number }> =>
  page.$eval(OVERLAY, (svg) => {
    const view = (svg as SVGSVGElement).viewBox.baseVal;
    const box = svg.getBoundingClientRect();
    return { width: view.width, height: view.height, top: box.top, bottom: box.bottom, windowHeight: window.innerHeight };
  });

export const detectionState = (page: Page): Promise<{ state: DetectionState; runs: number }> =>
  page.$eval(EDITOR, (editor) => ({
    state: (editor as HTMLElement).dataset.detection as DetectionState,
    runs: Number((editor as HTMLElement).dataset.detectionRuns ?? 0),
  }));

/** Waits for a detection run to finish. `after` is the run count read before it was started. */
export const waitForDetection = async (page: Page, after: number, timeoutMs = 120_000): Promise<DetectionState> => {
  await page.waitForFunction(
    (selector, previous) => {
      const editor = document.querySelector<HTMLElement>(selector);
      return !!editor && editor.dataset.detection !== "running" && Number(editor.dataset.detectionRuns ?? 0) > previous;
    },
    { timeout: timeoutMs },
    EDITOR,
    after
  );
  return (await detectionState(page)).state;
};

export const detect = async (page: Page): Promise<DetectionState> => {
  const { runs } = await detectionState(page);
  await clickButton(page, "Detect");
  return waitForDetection(page, runs);
};

export const landmarks = (page: Page): Promise<LandmarkOnScreen[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll<SVGGElement>("[data-point-id]")].map((group) => {
      const circles = group.querySelectorAll("circle");
      const box = circles[circles.length - 1].getBoundingClientRect();
      return {
        id: group.dataset.pointId ?? "",
        x: Number(group.dataset.x),
        y: Number(group.dataset.y),
        screenX: box.left + box.width / 2,
        screenY: box.top + box.height / 2,
      };
    })
  );

export const landmark = async (page: Page, id: string): Promise<LandmarkOnScreen> => {
  const found = (await landmarks(page)).find((point) => point.id === id);
  if (!found) throw new Error(`Landmark "${id}" is not on the canvas (${page.url()}).`);
  return found;
};

/** Waits until at least `count` landmarks are drawn. */
export const waitForLandmarks = (page: Page, count = 1, timeoutMs = 60_000) =>
  page.waitForFunction((minimum) => document.querySelectorAll("[data-point-id]").length >= minimum, { timeout: timeoutMs }, count);

/** Screen pixels per image pixel of the editor canvas (the image is letter-boxed inside the SVG). */
export const canvasScale = (page: Page): Promise<number> =>
  page.$eval(OVERLAY, (svg) => {
    const box = svg.getBoundingClientRect();
    const view = (svg as SVGSVGElement).viewBox.baseVal;
    return Math.min(box.width / view.width, box.height / view.height);
  });

/**
 * Drags a landmark by a screen offset, as a hand does: press, several moves a frame apart, release.
 * Returns the position before and the position the editor shows right after.
 */
export const dragLandmark = async (page: Page, id: string, dx: number, dy: number, steps = 6) => {
  const before = await landmark(page, id);
  await page.mouse.move(before.screenX, before.screenY);
  await page.mouse.down();
  for (let step = 1; step <= steps; step += 1) {
    await page.mouse.move(before.screenX + (dx * step) / steps, before.screenY + (dy * step) / steps);
    await sleep(16);
  }
  await page.mouse.up();
  const after = await landmark(page, id);
  return { before, after };
};

export const selectedLandmark = (page: Page): Promise<{ id: string; source: string; confidence: number } | null> =>
  page.evaluate(() => {
    const card = document.querySelector<HTMLElement>('[data-testid="selected-landmark"]');
    return card ? { id: card.dataset.landmarkId ?? "", source: card.dataset.source ?? "", confidence: Number(card.dataset.confidence) } : null;
  });

export const coreCompleteness = (page: Page): Promise<{ placed: number; total: number }> =>
  page.$eval('[data-testid="core-completeness"]', (element) => ({
    placed: Number((element as HTMLElement).dataset.placed),
    total: Number((element as HTMLElement).dataset.total),
  }));

const chord = async (page: Page, keys: string[]) => {
  for (const key of keys) await page.keyboard.down(key as never);
  for (const key of [...keys].reverse()) await page.keyboard.up(key as never);
};
export const undo = (page: Page) => chord(page, ["Control", "KeyZ"]);
export const redo = (page: Page) => chord(page, ["Control", "Shift", "KeyZ"]);

// --------------------------------------------------------------------------------------- save

export type SaveState = "idle" | "saving" | "saved" | "error";

export const saveState = (page: Page): Promise<SaveState> =>
  page.$eval('[data-testid="save-status"]', (element) => (element as HTMLElement).dataset.state as SaveState);

export const waitForSaved = (page: Page, timeoutMs = 30_000) =>
  page.waitForFunction(() => document.querySelector<HTMLElement>('[data-testid="save-status"]')?.dataset.state === "saved", { timeout: timeoutMs });

/** Keys of the unsaved-change journal that are present in this page's localStorage. */
export const journalKeys = (page: Page): Promise<string[]> =>
  page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("facelab.unsaved.")));

// ------------------------------------------------------------------------------------ scoring

export const missingInputs = async (page: Page, baseUrl: string, id: string): Promise<{ announced: number; keys: string[] }> => {
  await page.goto(`${baseUrl}/analysis/${id}/scoring`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="missing-inputs"]', { timeout: 60_000 });
  return page.$eval('[data-testid="missing-inputs"]', (panel) => ({
    announced: Number((panel as HTMLElement).dataset.count),
    keys: [...panel.querySelectorAll<HTMLElement>("[data-input]")].map((row) => row.dataset.input ?? ""),
  }));
};

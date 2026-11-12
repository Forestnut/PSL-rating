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
  /** Where the position came from: `detected`, `adjusted`, `manual`, `custom`, `template`. */
  source: string;
  confidence: number;
}

export type EditTool = "select" | "add" | "delete";
export type Delegate = "CPU" | "GPU";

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

/**
 * Presses several controls in one task, so nothing — no response, no timer, no render — can happen
 * between the presses. A control is a button named by its text, or anything matched by a selector.
 */
export const clickAtOnce = async (page: Page, targets: ({ button: string } | { selector: string })[]): Promise<void> => {
  const missing = await page.evaluate((list) => {
    const found = list.map((target) =>
      "button" in target
        ? ([...document.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === target.button && !candidate.disabled) ?? null)
        : document.querySelector<HTMLElement>(target.selector)
    );
    const absent = list.filter((_, index) => !found[index]);
    if (absent.length === 0) for (const element of found) element!.click();
    return absent;
  }, targets);
  if (missing.length > 0) throw new Error(`Not on the page (${page.url()}): ${JSON.stringify(missing)}`);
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

/** Switches the view with the buttons above the canvas, as a person does. */
export const switchView = async (page: Page, view: View): Promise<void> => {
  await clickButton(page, { front: "Front", side: "Side", threeQuarter: "Three" }[view]);
  await page.waitForSelector(`${EDITOR}[data-view="${view}"]`, { timeout: 10_000 });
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
        source: group.dataset.source ?? "",
        confidence: Number(group.dataset.confidence),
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

// ------------------------------------------------------------------- tools, placing, removing

const TOOL_KEY: Record<EditTool, string> = { select: "KeyV", add: "KeyA", delete: "KeyX" };

/** Picks an editing tool with its hotkey and waits until the editor reports it. */
export const chooseTool = async (page: Page, tool: EditTool): Promise<void> => {
  await page.keyboard.press(TOOL_KEY[tool] as never);
  await page.waitForFunction((selector, wanted) => document.querySelector<HTMLElement>(selector)?.dataset.tool === wanted, { timeout: 10_000 }, EDITOR, tool);
};

/** Where a position given in image pixels is in the window, through the overlay's own transform. */
export const imageToScreen = (page: Page, point: { x: number; y: number }): Promise<{ x: number; y: number }> =>
  page.$eval(
    OVERLAY,
    (svg, target) => {
      const overlay = svg as SVGSVGElement;
      const matrix = overlay.getScreenCTM();
      if (!matrix) throw new Error("The overlay has no screen transform yet.");
      const origin = overlay.createSVGPoint();
      origin.x = target.x;
      origin.y = target.y;
      const mapped = origin.matrixTransform(matrix);
      return { x: mapped.x, y: mapped.y };
    },
    point
  );

/** A click on the photograph itself, at a position given in image pixels. Returns where it landed on screen. */
export const clickPhotograph = async (page: Page, point: { x: number; y: number }): Promise<{ x: number; y: number }> => {
  const at = await imageToScreen(page, point);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await sleep(32);
  await page.mouse.up();
  return at;
};

/** Presses on the photograph at a position given in image pixels and drags by a screen offset, as a hand does. */
export const dragPhotograph = async (page: Page, from: { x: number; y: number }, dx: number, dy: number, steps = 6): Promise<void> => {
  const start = await imageToScreen(page, from);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (let step = 1; step <= steps; step += 1) {
    await page.mouse.move(start.x + (dx * step) / steps, start.y + (dy * step) / steps);
    await sleep(16);
  }
  await page.mouse.up();
};

/** The `data-testid` of whatever is in front at a position given in image pixels (`null` when it has none). */
export const testIdAt = async (page: Page, point: { x: number; y: number }): Promise<string | null> => {
  const at = await imageToScreen(page, point);
  return page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.getAttribute("data-testid") ?? null, at);
};

/** Removes a landmark with the delete tool, then goes back to the select tool. */
export const removeLandmark = async (page: Page, id: string): Promise<void> => {
  await chooseTool(page, "delete");
  const point = await landmark(page, id);
  await page.mouse.click(point.screenX, point.screenY);
  await page.waitForFunction((pointId) => !document.querySelector(`[data-point-id="${pointId}"]`), { timeout: 10_000 }, id);
  await chooseTool(page, "select");
};

/** The landmark guided placement is asking for, or `null` when it is not running. */
export const guidedPlacement = (page: Page): Promise<{ id: string; remaining: number } | null> =>
  page.evaluate(() => {
    const banner = document.querySelector<HTMLElement>('[data-testid="guided-placement"]');
    return banner ? { id: banner.dataset.landmarkId ?? "", remaining: Number(banner.dataset.remaining) } : null;
  });

/**
 * "Place missing": clicks the photograph once for every core landmark the editor asks for and
 * returns what was placed where. `positionFor` receives the landmark id and the number of points
 * placed so far, and returns image pixels.
 */
export const placeMissingLandmarks = async (
  page: Page,
  positionFor: (id: string, index: number) => { x: number; y: number }
): Promise<{ id: string; x: number; y: number }[]> => {
  await clickButton(page, "Place missing");
  await page.waitForSelector('[data-testid="guided-placement"]', { timeout: 10_000 });
  const placed: { id: string; x: number; y: number }[] = [];
  for (let guard = 0; guard < 80; guard += 1) {
    const asking = await guidedPlacement(page);
    if (!asking) break;
    const target = positionFor(asking.id, placed.length);
    await clickPhotograph(page, target);
    await page.waitForFunction((pointId) => !!document.querySelector(`[data-point-id="${pointId}"]`), { timeout: 10_000 }, asking.id);
    const point = await landmark(page, asking.id);
    placed.push({ id: asking.id, x: point.x, y: point.y });
    await page.waitForFunction(
      (pointId) => document.querySelector<HTMLElement>('[data-testid="guided-placement"]')?.dataset.landmarkId !== pointId,
      { timeout: 10_000 },
      asking.id
    );
  }
  await chooseTool(page, "select");
  return placed;
};

/** Adds a landmark of the user's own with the add tool; returns its id and stored position. */
export const addCustomLandmark = async (page: Page, name: string, at: { x: number; y: number }): Promise<{ id: string; x: number; y: number }> => {
  const before = new Set((await landmarks(page)).map((point) => point.id));
  await chooseTool(page, "add");
  await clickPhotograph(page, at);
  const input = await page.waitForSelector('input[placeholder="Landmark name"]', { timeout: 10_000 });
  await input!.type(name);
  await clickButton(page, "Add landmark");
  await page.waitForFunction((count) => document.querySelectorAll("[data-point-id]").length > count, { timeout: 10_000 }, before.size);
  const added = (await landmarks(page)).find((point) => !before.has(point.id));
  if (!added) throw new Error(`The custom landmark "${name}" did not appear on the canvas.`);
  await chooseTool(page, "select");
  return { id: added.id, x: added.x, y: added.y };
};

/** Whether the editor has a step to undo or to redo. */
export const history = (page: Page): Promise<{ canUndo: boolean; canRedo: boolean }> =>
  page.$eval(EDITOR, (editor) => ({
    canUndo: (editor as HTMLElement).dataset.canUndo === "true",
    canRedo: (editor as HTMLElement).dataset.canRedo === "true",
  }));

// ---------------------------------------------------------------------------------- delegate

/** The delegate recorded with the landmark set of the view on screen ("" when none is recorded). */
export const recordedDelegate = (page: Page): Promise<string> => page.$eval(EDITOR, (editor) => (editor as HTMLElement).dataset.detectionDelegate ?? "");

/** What the Quality tab says about the detection of this view. Opens the tab. */
export const detectionInfo = async (page: Page): Promise<{ text: string; delegate: string; requestedDelegate: string }> => {
  await clickButton(page, "Quality");
  const info = await page.waitForSelector('[data-testid="detection-info"]', { timeout: 10_000 });
  const read = await info!.evaluate((element) => ({
    text: element.textContent ?? "",
    delegate: (element as HTMLElement).dataset.delegate ?? "",
    requestedDelegate: (element as HTMLElement).dataset.requestedDelegate ?? "",
  }));
  await clickButton(page, "Landmarks");
  return read;
};

/** The delegate selected in Settings → Detection. Opens the settings page. */
export const delegateSetting = async (page: Page, baseUrl: string): Promise<string> => {
  await page.goto(`${baseUrl}/settings`, { waitUntil: "domcontentloaded" });
  // The tab buttons exist in the server-rendered markup before React listens to them.
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some((button) => button.textContent?.trim() === "Detection"), { timeout: 60_000 });
  let select = await page.$('[data-testid="detection-delegate"]');
  for (let attempt = 0; attempt < 40 && !select; attempt += 1) {
    await clickButton(page, "Detection");
    await sleep(250);
    select = await page.$('[data-testid="detection-delegate"]');
  }
  if (!select) throw new Error("Settings → Detection did not open.");
  // The page renders the default first and the stored value after it has read storage.
  await sleep(500);
  return select.evaluate((element) => (element as HTMLSelectElement).value);
};

/** Picks a delegate in Settings → Detection, as a person does. */
export const chooseDelegate = async (page: Page, baseUrl: string, delegate: Delegate): Promise<void> => {
  await delegateSetting(page, baseUrl);
  await page.select('[data-testid="detection-delegate"]', delegate);
  await page.waitForFunction(
    (wanted) => {
      try {
        return JSON.parse(localStorage.getItem("facelab.settings.v2") ?? "{}").detection?.delegate === wanted;
      } catch {
        return false;
      }
    },
    { timeout: 10_000 },
    delegate
  );
};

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

/** The analysis that is open in this tab ("" when none is). */
export const openAnalysisId = (page: Page): Promise<string> =>
  page.$eval('[data-testid="save-status"]', (element) => (element as HTMLElement).dataset.analysisId ?? "");

/** Waits until the given analysis is the open one and has nothing left to save. */
export const waitForOpenAnalysis = (page: Page, id: string, timeoutMs = 60_000) =>
  page.waitForFunction(
    (wanted) => {
      const status = document.querySelector<HTMLElement>('[data-testid="save-status"]');
      return status?.dataset.analysisId === wanted && status.dataset.state === "saved";
    },
    { timeout: timeoutMs },
    id
  );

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

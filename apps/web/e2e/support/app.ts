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
    const button = [...document.querySelectorAll("button")].find(
      (candidate) => candidate.textContent?.trim() === label && !candidate.disabled,
    );
    button?.click();
    return Boolean(button);
  }, name);
  if (!clicked) throw new Error(`No enabled button named "${name}" on ${page.url()}`);
};

/**
 * Presses several controls in one task, so nothing — no response, no timer, no render — can happen
 * between the presses. A control is a button named by its text, or anything matched by a selector.
 */
export const clickAtOnce = async (
  page: Page,
  targets: ({ button: string } | { selector: string })[],
): Promise<void> => {
  const missing = await page.evaluate((list) => {
    const found = list.map((target) =>
      "button" in target
        ? ([...document.querySelectorAll("button")].find(
            (candidate) => candidate.textContent?.trim() === target.button && !candidate.disabled,
          ) ?? null)
        : document.querySelector<HTMLElement>(target.selector),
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
  await page.waitForFunction(
    (count) => document.querySelectorAll('[data-testid="staged-image"]').length === count,
    { timeout: 60_000 },
    files.length,
  );
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-testid="staged-image"]')].map((row) => ({
      file: row.dataset.file ?? "",
      role: row.dataset.role ?? "",
    })),
  );
};

/** Creates the analysis from the staged images and returns its id; the editor is open afterwards. */
export const createAnalysis = async (page: Page): Promise<string> => {
  // The person's sex is asked, never assumed: these specs do not care, so they decline.
  await clickButton(page, "Prefer not to say");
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
export const waitForPhotograph = (page: Page, timeoutMs = 60_000) =>
  page.waitForSelector(OVERLAY, { timeout: timeoutMs });

/** Waits until the photograph itself is on screen: decoded pixels, not only the frame around it. */
export const waitForPhotographShown = (page: Page, timeoutMs = 60_000) =>
  page.waitForFunction(
    (editor) => {
      const image = document.querySelector<HTMLImageElement>(`${editor} img`);
      return Boolean(image && image.complete && image.naturalWidth > 0);
    },
    { timeout: timeoutMs },
    EDITOR,
  );

/** Size of the stored image in pixels and where the overlay sits in the window. */
export const photograph = (
  page: Page,
): Promise<{ width: number; height: number; top: number; bottom: number; windowHeight: number }> =>
  page.$eval(OVERLAY, (svg) => {
    const view = (svg as SVGSVGElement).viewBox.baseVal;
    const box = svg.getBoundingClientRect();
    return {
      width: view.width,
      height: view.height,
      top: box.top,
      bottom: box.bottom,
      windowHeight: window.innerHeight,
    };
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
    after,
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
    }),
  );

export const landmark = async (page: Page, id: string): Promise<LandmarkOnScreen> => {
  const found = (await landmarks(page)).find((point) => point.id === id);
  if (!found) throw new Error(`Landmark "${id}" is not on the canvas (${page.url()}).`);
  return found;
};

/** Waits until at least `count` landmarks are drawn. */
export const waitForLandmarks = (page: Page, count = 1, timeoutMs = 60_000) =>
  page.waitForFunction(
    (minimum) => document.querySelectorAll("[data-point-id]").length >= minimum,
    { timeout: timeoutMs },
    count,
  );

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
    return card
      ? {
          id: card.dataset.landmarkId ?? "",
          source: card.dataset.source ?? "",
          confidence: Number(card.dataset.confidence),
        }
      : null;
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
  await page.waitForFunction(
    (selector, wanted) => document.querySelector<HTMLElement>(selector)?.dataset.tool === wanted,
    { timeout: 10_000 },
    EDITOR,
    tool,
  );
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
    point,
  );

/** A click on the photograph itself, at a position given in image pixels. Returns where it landed on screen. */
export const clickPhotograph = async (
  page: Page,
  point: { x: number; y: number },
): Promise<{ x: number; y: number }> => {
  const at = await imageToScreen(page, point);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await sleep(32);
  await page.mouse.up();
  return at;
};

/** Presses on the photograph at a position given in image pixels and drags by a screen offset, as a hand does. */
export const dragPhotograph = async (
  page: Page,
  from: { x: number; y: number },
  dx: number,
  dy: number,
  steps = 6,
): Promise<void> => {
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
  await page.waitForFunction(
    (pointId) => !document.querySelector(`[data-point-id="${pointId}"]`),
    { timeout: 10_000 },
    id,
  );
  await chooseTool(page, "select");
};

export type LandmarkRowState = "placed" | "removed" | "absent";

/** Shows the Landmarks tab of the editor's side panel (it is the one open by default). */
const showLandmarkList = async (page: Page): Promise<void> => {
  if (await page.$('[data-testid="core-completeness"]')) return;
  await clickButton(page, "Landmarks");
  await page.waitForSelector('[data-testid="core-completeness"]', { timeout: 10_000 });
};

/** What the landmark list says about a catalogue landmark: it has a point, a person removed it, or nobody placed it. */
export const landmarkRowState = async (page: Page, id: string): Promise<LandmarkRowState> => {
  await showLandmarkList(page);
  return page.$eval(
    `[data-testid="landmark-row"][data-landmark-id="${id}"]`,
    (row) => (row as HTMLElement).dataset.state as LandmarkRowState,
  );
};

/** Selects a landmark in the list — the way to reach one that has no marker on the photograph. */
export const selectInLandmarkList = async (page: Page, id: string): Promise<void> => {
  await showLandmarkList(page);
  await page.$eval(`[data-testid="landmark-row"][data-landmark-id="${id}"]`, (row) => (row as HTMLElement).click());
};

/** "Put back" on a removed landmark: the point returns as it was removed. */
export const putBackLandmark = async (page: Page, id: string): Promise<void> => {
  await selectInLandmarkList(page, id);
  await page.waitForSelector(`[data-testid="removed-landmark"][data-landmark-id="${id}"]`, { timeout: 10_000 });
  await page.$eval('[data-testid="restore-landmark"]', (button) => (button as HTMLElement).click());
  await page.waitForFunction(
    (pointId) => !!document.querySelector(`[data-point-id="${pointId}"]`),
    { timeout: 10_000 },
    id,
  );
};

/**
 * "Place by hand" on a removed landmark, then one click on the photograph at `at` (image pixels).
 * Unlike "Place missing" this asks for this landmark only, so other removed landmarks stay removed.
 */
export const placeRemovedByHand = async (
  page: Page,
  id: string,
  at: { x: number; y: number },
): Promise<{ x: number; y: number }> => {
  await selectInLandmarkList(page, id);
  await page.waitForSelector(`[data-testid="removed-landmark"][data-landmark-id="${id}"]`, { timeout: 10_000 });
  await page.$eval('[data-testid="place-landmark"]', (button) => (button as HTMLElement).click());
  await page.waitForSelector(`[data-testid="guided-placement"][data-landmark-id="${id}"]`, { timeout: 10_000 });
  await clickPhotograph(page, at);
  await page.waitForFunction(
    (pointId) => !!document.querySelector(`[data-point-id="${pointId}"]`),
    { timeout: 10_000 },
    id,
  );
  await page.waitForFunction(() => !document.querySelector('[data-testid="guided-placement"]'), { timeout: 10_000 });
  await chooseTool(page, "select");
  const point = await landmark(page, id);
  return { x: point.x, y: point.y };
};

/** "Allow detection" on a removed landmark: nothing returns, but the next Detect may place it. */
export const allowDetectionFor = async (page: Page, id: string): Promise<void> => {
  await selectInLandmarkList(page, id);
  await page.waitForSelector(`[data-testid="removed-landmark"][data-landmark-id="${id}"]`, { timeout: 10_000 });
  await page.$eval('[data-testid="allow-detection"]', (button) => (button as HTMLElement).click());
  await page.waitForFunction(
    (pointId) =>
      document.querySelector<HTMLElement>(`[data-testid="landmark-row"][data-landmark-id="${pointId}"]`)?.dataset
        .state === "absent",
    { timeout: 10_000 },
    id,
  );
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
  positionFor: (id: string, index: number) => { x: number; y: number },
): Promise<{ id: string; x: number; y: number }[]> => {
  await clickButton(page, "Place missing");
  await page.waitForSelector('[data-testid="guided-placement"]', { timeout: 10_000 });
  const placed: { id: string; x: number; y: number }[] = [];
  for (let guard = 0; guard < 80; guard += 1) {
    const asking = await guidedPlacement(page);
    if (!asking) break;
    const target = positionFor(asking.id, placed.length);
    await clickPhotograph(page, target);
    await page.waitForFunction(
      (pointId) => !!document.querySelector(`[data-point-id="${pointId}"]`),
      { timeout: 10_000 },
      asking.id,
    );
    const point = await landmark(page, asking.id);
    placed.push({ id: asking.id, x: point.x, y: point.y });
    await page.waitForFunction(
      (pointId) =>
        document.querySelector<HTMLElement>('[data-testid="guided-placement"]')?.dataset.landmarkId !== pointId,
      { timeout: 10_000 },
      asking.id,
    );
  }
  await chooseTool(page, "select");
  return placed;
};

/** Adds a landmark of the user's own with the add tool; returns its id and stored position. */
export const addCustomLandmark = async (
  page: Page,
  name: string,
  at: { x: number; y: number },
): Promise<{ id: string; x: number; y: number }> => {
  const before = new Set((await landmarks(page)).map((point) => point.id));
  await chooseTool(page, "add");
  await clickPhotograph(page, at);
  const input = await page.waitForSelector('input[placeholder="Landmark name"]', { timeout: 10_000 });
  await input!.type(name);
  await clickButton(page, "Add landmark");
  await page.waitForFunction(
    (count) => document.querySelectorAll("[data-point-id]").length > count,
    { timeout: 10_000 },
    before.size,
  );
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
export const recordedDelegate = (page: Page): Promise<string> =>
  page.$eval(EDITOR, (editor) => (editor as HTMLElement).dataset.detectionDelegate ?? "");

/** What the Quality tab says about the detection of this view. Opens the tab. */
export const detectionInfo = async (
  page: Page,
): Promise<{ text: string; delegate: string; requestedDelegate: string }> => {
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
  await page.waitForFunction(
    () => [...document.querySelectorAll("button")].some((button) => button.textContent?.trim() === "Advanced"),
    { timeout: 60_000 },
  );
  let select = await page.$('[data-testid="detection-delegate"]');
  for (let attempt = 0; attempt < 40 && !select; attempt += 1) {
    await clickButton(page, "Advanced");
    await sleep(150);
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
    delegate,
  );
};

/** Settings → Privacy & data: export, import, delete. Opens the settings page. */
export const openSettingsData = async (page: Page, baseUrl: string): Promise<void> => {
  await page.goto(`${baseUrl}/settings`, { waitUntil: "domcontentloaded" });
  // The tab buttons exist in the server-rendered markup before React listens to them.
  await page.waitForFunction(
    () => [...document.querySelectorAll("button")].some((button) => button.textContent?.trim() === "Privacy & data"),
    { timeout: 60_000 },
  );
  const open = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("button")].some((button) => button.textContent?.trim() === "Export everything"),
    );
  for (let attempt = 0; attempt < 40 && !(await open()); attempt += 1) {
    await clickButton(page, "Privacy & data");
    await sleep(250);
  }
  if (!(await open())) throw new Error("Settings → Privacy & data did not open.");
};

/**
 * "Export everything", as a person presses it. Returns the text of the file the app hands to the
 * browser for download — caught where the app creates the download, so no file leaves the page.
 */
export const exportBackup = async (page: Page, baseUrl: string): Promise<string> => {
  await openSettingsData(page, baseUrl);
  await page.evaluate(() => {
    const bag = window as unknown as { __exports?: string[]; __exportHook?: boolean };
    bag.__exports = [];
    if (bag.__exportHook) return;
    bag.__exportHook = true;
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (object: Blob | MediaSource) => {
      if (object instanceof Blob) void object.text().then((text) => bag.__exports?.push(text));
      return create(object);
    };
  });
  await clickButton(page, "Export everything");
  await page.waitForFunction(() => ((window as unknown as { __exports?: string[] }).__exports?.length ?? 0) > 0, {
    timeout: 30_000,
  });
  return page.evaluate(() => (window as unknown as { __exports: string[] }).__exports[0]);
};

/** "Delete all local data", confirmed. */
export const deleteAllLocalData = async (page: Page, baseUrl: string): Promise<void> => {
  await openSettingsData(page, baseUrl);
  await clickButton(page, "Delete all local data");
  await page.waitForFunction(
    () => [...document.querySelectorAll("button")].some((button) => button.textContent?.trim() === "Delete everything"),
    { timeout: 10_000 },
  );
  await clickButton(page, "Delete everything");
  await page.waitForFunction(() => document.body.innerText.includes("Local data deleted"), { timeout: 30_000 });
};

/** "Import backup" with the default policy (keep what is here, add what is not), confirmed. */
export const importBackup = async (page: Page, baseUrl: string, file: string): Promise<void> => {
  await openSettingsData(page, baseUrl);
  const input = await page.$('input[type="file"][accept="application/json"]');
  if (!input) throw new Error("Settings → Privacy & data has no file input for a backup.");
  await (input as unknown as { uploadFile(path: string): Promise<void> }).uploadFile(file);
  await page.waitForFunction(
    () => [...document.querySelectorAll("button")].some((button) => button.textContent?.trim() === "Import"),
    { timeout: 30_000 },
  );
  await clickButton(page, "Import");
  await page.waitForFunction(() => document.body.innerText.includes("Backup imported"), { timeout: 60_000 });
};

const chord = async (page: Page, keys: string[]) => {
  for (const key of keys) await page.keyboard.down(key as never);
  for (const key of [...keys].reverse()) await page.keyboard.up(key as never);
};
export const undo = (page: Page) => chord(page, ["Control", "KeyZ"]);
export const redo = (page: Page) => chord(page, ["Control", "Shift", "KeyZ"]);

// --------------------------------------------------------------------------------------- save

export type SaveState = "idle" | "saving" | "saved" | "error" | "conflict";

export const saveState = (page: Page): Promise<SaveState> =>
  page.$eval('[data-testid="save-status"]', (element) => (element as HTMLElement).dataset.state as SaveState);

export const waitForSaved = (page: Page, timeoutMs = 30_000) =>
  page.waitForFunction(
    () => document.querySelector<HTMLElement>('[data-testid="save-status"]')?.dataset.state === "saved",
    { timeout: timeoutMs },
  );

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
    id,
  );

/** Keys of the unsaved-change journal that are present in this page's localStorage. */
export const journalKeys = (page: Page): Promise<string[]> =>
  page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("facelab.unsaved.")));

export interface JournalEntryOnDisk {
  key: string;
  /** The analysis the entry belongs to. */
  id: string;
  /** The page session that wrote it; absent in the one-slot-per-analysis entries of earlier builds. */
  session: string | null;
  updatedAt: number;
  /** Landmarks of the journaled state, per view: id → position and source. */
  landmarks: Record<string, Record<string, { x: number; y: number; source: string }>>;
}

/**
 * What the unsaved-change journal holds, read straight from `localStorage`: one entry per analysis
 * and page session. Works on any page of the origin, also one that does not run the app.
 */
export const journalEntries = (page: Page): Promise<JournalEntryOnDisk[]> =>
  page.evaluate(() =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith("facelab.unsaved."))
      .sort()
      .map((key) => {
        const entry = JSON.parse(localStorage.getItem(key) ?? "{}") as {
          id?: string;
          session?: string;
          updatedAt?: number;
          analysis?: {
            landmarkSets?: Record<
              string,
              { points?: Record<string, { x: number; y: number; source: string }> } | undefined
            >;
          };
        };
        const landmarks: Record<string, Record<string, { x: number; y: number; source: string }>> = {};
        for (const [view, set] of Object.entries(entry.analysis?.landmarkSets ?? {})) {
          landmarks[view] = Object.fromEntries(
            Object.entries(set?.points ?? {}).map(([id, point]) => [
              id,
              { x: point.x, y: point.y, source: point.source },
            ]),
          );
        }
        return { key, id: entry.id ?? "", session: entry.session ?? null, updatedAt: entry.updatedAt ?? 0, landmarks };
      }),
  );

// ----------------------------------------------------------------------------------- two tabs

/**
 * Waits until this tab has nothing on its way to storage and says where that left it: everything is
 * stored (`saved`), or what remains is a change another tab's version stands against (`conflict`) or
 * a write that failed (`error`).
 */
export const waitForSettled = async (page: Page, timeoutMs = 30_000): Promise<SaveState> => {
  const handle = await page.waitForFunction(
    (): string | false => {
      const state = document.querySelector<HTMLElement>('[data-testid="save-status"]')?.dataset.state;
      return state === "saved" || state === "conflict" || state === "error" ? state : false;
    },
    { timeout: timeoutMs },
  );
  return (await handle.jsonValue()) as SaveState;
};

export type ConflictChoice = "keep-both" | "take-theirs" | "keep-mine";

export interface ConflictOnScreen {
  id: string;
  /** What happened to the stored analysis. */
  kind: "changed" | "deleted";
  /** How the tab found out: a refused write, a look at storage, or a journaled change at start-up. */
  source: "write" | "storage" | "recovery";
  headline: string;
  explanation: string;
  /** The choices offered, in the order of the buttons. */
  choices: { choice: ConflictChoice; label: string; consequence: string }[];
}

const CONFLICT = '[data-testid="save-conflict"]';

/** The save conflicts this tab is showing. */
export const saveConflicts = (page: Page): Promise<ConflictOnScreen[]> =>
  page.evaluate(
    (selector) =>
      [...document.querySelectorAll<HTMLElement>(selector)].map((row) => {
        const line = (name: string) =>
          row.querySelector<HTMLElement>(`[data-testid="${name}"]`)?.textContent?.trim() ?? "";
        return {
          id: row.dataset.analysisId ?? "",
          kind: row.dataset.kind as "changed" | "deleted",
          source: row.dataset.source as "write" | "storage" | "recovery",
          headline: line("save-conflict-headline"),
          explanation: line("save-conflict-detail"),
          choices: [...row.querySelectorAll<HTMLButtonElement>("button[data-choice]")].map((button) => ({
            choice: button.dataset.choice as "keep-both" | "take-theirs" | "keep-mine",
            label: button.textContent?.trim() ?? "",
            consequence: button.title,
          })),
        };
      }),
    CONFLICT,
  );

export const waitForConflict = async (page: Page, id: string, timeoutMs = 30_000): Promise<ConflictOnScreen> => {
  await page.waitForSelector(`${CONFLICT}[data-analysis-id="${id}"]`, { timeout: timeoutMs });
  const found = (await saveConflicts(page)).find((conflict) => conflict.id === id);
  if (!found) throw new Error(`The conflict notice for ${id} went away while it was being read.`);
  return found;
};

export const waitForNoConflict = (page: Page, timeoutMs = 30_000) =>
  page.waitForFunction((selector) => !document.querySelector(selector), { timeout: timeoutMs }, CONFLICT);

/**
 * Presses a choice in the conflict notice, as a person does. A choice that discards a version asks
 * once more; what that question says is returned (`null` when the choice went through at once), and
 * it is answered with yes unless `confirm` is `false` — then "Back" is pressed and nothing changes.
 */
export const settleConflict = async (
  page: Page,
  id: string,
  choice: ConflictChoice,
  options: { confirm?: boolean } = {},
): Promise<{ question: string; button: string } | null> => {
  const row = `${CONFLICT}[data-analysis-id="${id}"]`;
  await page.waitForSelector(`${row} button[data-choice="${choice}"]:not([disabled])`, { timeout: 30_000 });
  await page.click(`${row} button[data-choice="${choice}"]`);
  // Either the row asks once more, or the choice is already being carried out and the row goes away.
  const handle = await page.waitForFunction(
    (selector): string | false => {
      const element = document.querySelector<HTMLElement>(selector);
      if (!element) return "gone";
      return element.querySelector("button[data-confirm]") ? "asked" : false;
    },
    { timeout: 30_000 },
    row,
  );
  if ((await handle.jsonValue()) !== "asked") return null;
  const question = await page.$eval(row, (element) => ({
    question: element.querySelector<HTMLElement>('[data-testid="save-conflict-detail"]')?.textContent?.trim() ?? "",
    button: element.querySelector<HTMLElement>("button[data-confirm]")?.textContent?.trim() ?? "",
  }));
  await page.click(options.confirm === false ? `${row} button[data-cancel]` : `${row} button[data-confirm]`);
  return question;
};

export interface StoredAnalysis {
  id: string;
  name: string;
  updatedAt: number;
  /** How many times the record has been stored, and the id of the write that stored it last. */
  revision: number | null;
  writeId: string | null;
  images: { role: string; blobId: string; blobStored: boolean }[];
  /** Image pixels per view and landmark, exactly as stored. */
  landmarks: Record<string, Record<string, { x: number; y: number; source: string }>>;
  /** Per view: the landmarks a person removed, with the source of the point that was removed. */
  removed: Record<string, Record<string, string>>;
  /** Per view: the head pose stored with the landmark set, or null where the set carries none. */
  pose: Record<string, { yaw: number; pitch: number; roll: number } | null>;
}

/**
 * What is stored, read from IndexedDB directly — not through the app, whose copy in memory is the
 * thing under test. Reads only; the database is the one the app has already created.
 */
export const storedAnalyses = (page: Page): Promise<StoredAnalysis[]> =>
  page.evaluate(async () => {
    if (!(await indexedDB.databases()).some((database) => database.name === "facelab")) return [];
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("facelab");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const tx = db.transaction(["analyses", "images"], "readonly");
      const all = <T>(store: string): Promise<T[]> =>
        new Promise((resolve, reject) => {
          const request = tx.objectStore(store).getAll();
          request.onsuccess = () => resolve(request.result as T[]);
          request.onerror = () => reject(request.error);
        });
      type Point = { x: number; y: number; source?: string };
      type Raw = {
        id: string;
        name: string;
        updatedAt: number;
        revision?: number;
        writeId?: string;
        images?: { role: string; blobId: string }[];
        landmarkSets?: Record<
          string,
          | {
              points?: Record<string, Point>;
              removed?: Record<string, { point?: Point }>;
              pose?: { yaw: number; pitch: number; roll: number };
            }
          | undefined
        >;
      };
      const [analyses, images] = await Promise.all([all<Raw>("analyses"), all<{ id: string }>("images")]);
      const blobs = new Set(images.map((image) => image.id));
      return analyses.map((analysis) => ({
        id: analysis.id,
        name: analysis.name,
        updatedAt: analysis.updatedAt,
        revision: analysis.revision ?? null,
        writeId: analysis.writeId ?? null,
        images: (analysis.images ?? []).map((image) => ({
          role: image.role,
          blobId: image.blobId,
          blobStored: blobs.has(image.blobId),
        })),
        landmarks: Object.fromEntries(
          Object.entries(analysis.landmarkSets ?? {}).map(([view, set]) => [
            view,
            Object.fromEntries(
              Object.entries(set?.points ?? {}).map(([id, point]) => [
                id,
                { x: point.x, y: point.y, source: point.source ?? "" },
              ]),
            ),
          ]),
        ),
        removed: Object.fromEntries(
          Object.entries(analysis.landmarkSets ?? {}).map(([view, set]) => [
            view,
            Object.fromEntries(
              Object.entries(set?.removed ?? {}).map(([id, record]) => [id, record.point?.source ?? ""]),
            ),
          ]),
        ),
        pose: Object.fromEntries(
          Object.entries(analysis.landmarkSets ?? {}).map(([view, set]) => [
            view,
            set?.pose ? { yaw: set.pose.yaw, pitch: set.pose.pitch, roll: set.pose.roll } : null,
          ]),
        ),
      }));
    } finally {
      db.close();
    }
  });

export const storedAnalysis = async (page: Page, id: string): Promise<StoredAnalysis | null> =>
  (await storedAnalyses(page)).find((analysis) => analysis.id === id) ?? null;

/**
 * Keeps a copy of a stored analysis beside the app's database — in a database of the harness's own,
 * so nothing is lost on the way through JSON — to put it back later with `restoreStoredCopy`.
 */
export const keepStoredCopy = (page: Page, id: string): Promise<void> =>
  page.evaluate(async (analysisId) => {
    const open = (name: string, upgrade?: (db: IDBDatabase) => void) =>
      new Promise<IDBDatabase>((resolve, reject) => {
        const request = upgrade ? indexedDB.open(name, 1) : indexedDB.open(name);
        if (upgrade) request.onupgradeneeded = () => upgrade(request.result);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const finished = (tx: IDBTransaction) =>
      new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    const app = await open("facelab");
    const read = app.transaction("analyses", "readonly");
    const found = read.objectStore("analyses").get(analysisId);
    await finished(read);
    app.close();
    if (!found.result) throw new Error(`No stored analysis ${analysisId} to keep a copy of.`);
    const copies = await open("facelab-e2e-copies", (db) => db.createObjectStore("analyses", { keyPath: "id" }));
    const write = copies.transaction("analyses", "readwrite");
    write.objectStore("analyses").put(found.result);
    await finished(write);
    copies.close();
  }, id);

/**
 * Puts the kept copy of an analysis back into the app's store if what is stored now says something
 * else about its landmarks or its measurements, and takes away what the unsaved-change journal holds
 * for it. Returns what differed, or null when nothing did. For a spec that uses one analysis for
 * several groups of tests: a test that failed half-way must not decide the result of the next group.
 * The app has to be loaded again afterwards.
 */
export const restoreStoredCopy = (page: Page, id: string): Promise<string | null> =>
  page.evaluate(async (analysisId) => {
    const open = (name: string) =>
      new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const finished = (tx: IDBTransaction) =>
      new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    type Kept = { landmarkSets?: unknown; measurements?: unknown };
    const copies = await open("facelab-e2e-copies");
    const readCopy = copies.transaction("analyses", "readonly");
    const copy = readCopy.objectStore("analyses").get(analysisId);
    await finished(readCopy);
    copies.close();
    if (!copy.result) throw new Error(`No copy of analysis ${analysisId} was kept.`);
    const app = await open("facelab");
    try {
      const read = app.transaction("analyses", "readonly");
      const now = read.objectStore("analyses").get(analysisId);
      await finished(read);
      const kept = copy.result as Kept;
      const stored = (now.result ?? {}) as Kept;
      const differs = [
        ...(JSON.stringify(stored.landmarkSets) === JSON.stringify(kept.landmarkSets) ? [] : ["landmarks"]),
        ...(JSON.stringify(stored.measurements) === JSON.stringify(kept.measurements) ? [] : ["measurements"]),
      ];
      if (differs.length === 0) return null;
      const write = app.transaction("analyses", "readwrite");
      write.objectStore("analyses").put(copy.result);
      await finished(write);
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith("facelab.unsaved.") && key.includes(analysisId)) localStorage.removeItem(key);
      }
      return differs.join(" and ");
    } finally {
      app.close();
    }
  }, id);

/** A saved conversation as the app stores it (`ChatRecord`). */
export interface StoredChat {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  analysisId: string | null;
  provider: string | null;
  model: string | null;
  messages: { id: string; role: "user" | "assistant" | "system"; content: string; at: number }[];
}

const chatStore = <T>(page: Page, action: "list" | "clear" | StoredChat): Promise<T> =>
  page.evaluate(async (what) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("facelab");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const tx = db.transaction("chats", what === "list" ? "readonly" : "readwrite");
      const store = tx.objectStore("chats");
      const request = what === "list" ? store.getAll() : what === "clear" ? store.clear() : store.put(what);
      return await new Promise<unknown>((resolve, reject) => {
        tx.oncomplete = () => resolve(what === "list" ? request.result : null);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }, action) as Promise<T>;

/**
 * Puts a conversation into the store the way the app would after an answer. A conversation can
 * otherwise only come from a model, and the harness has no model to talk to. The database is the one
 * the app has already created; the page has to be loaded again to list the record.
 */
export const storeChat = (page: Page, chat: StoredChat): Promise<void> => chatStore<void>(page, chat);

/** The conversations in the store, read from IndexedDB directly. */
export const storedChats = (page: Page): Promise<StoredChat[]> => chatStore<StoredChat[]>(page, "list");

/** Empties the store of conversations: what a test that failed half-way left behind is not the next test's subject. */
export const clearStoredChats = (page: Page): Promise<void> => chatStore<void>(page, "clear");

/**
 * Makes pages of this tab behave like an engine without `BroadcastChannel`: the tab hears nothing
 * from other tabs and tells them nothing. Call before the page is loaded; it holds for every page
 * the tab loads afterwards.
 */
export const withoutTabNotices = async (page: Page): Promise<void> => {
  await page.evaluateOnNewDocument(() => {
    delete (window as { BroadcastChannel?: unknown }).BroadcastChannel;
  });
};

/**
 * Lets a test decide when this tab hears from other tabs. A notice between tabs can be late — a
 * frozen tab, a busy one — and the app has to cope with that; holding notices back makes "late"
 * something a test can arrange instead of hoping for.
 *
 * Call before the page is loaded. Afterwards `holdTabNotices` makes incoming notices wait and
 * `releaseTabNotices` delivers them in order. What the tab sends is never held. A reload starts
 * over with nothing held.
 */
export const controlTabNotices = async (page: Page): Promise<void> => {
  await page.evaluateOnNewDocument(() => {
    const Original = window.BroadcastChannel;
    if (typeof Original !== "function") return;
    const control = { hold: false, waiting: [] as (() => void)[] };
    (window as unknown as { __tabNotices: typeof control }).__tabNotices = control;
    type Listener = ((this: BroadcastChannel, event: MessageEvent) => unknown) | null;
    const parent = Object.getOwnPropertyDescriptor(Original.prototype, "onmessage")!;
    window.BroadcastChannel = class extends Original {
      get onmessage(): Listener {
        return parent.get!.call(this) as Listener;
      }
      set onmessage(listener: Listener) {
        parent.set!.call(
          this,
          listener &&
            ((event: MessageEvent) => {
              if (control.hold) control.waiting.push(() => listener.call(this, event));
              else listener.call(this, event);
            }),
        );
      }
    };
  });
};

type NoticeControl = { hold: boolean; waiting: (() => void)[] };

export const holdTabNotices = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const control = (window as unknown as { __tabNotices?: NoticeControl }).__tabNotices;
    if (!control) throw new Error("controlTabNotices was not called before this page loaded.");
    control.hold = true;
  });

/** Delivers what was held back and lets later notices through again. Returns how many were waiting. */
export const releaseTabNotices = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const control = (window as unknown as { __tabNotices?: NoticeControl }).__tabNotices;
    if (!control) throw new Error("controlTabNotices was not called before this page loaded.");
    control.hold = false;
    const waiting = control.waiting.splice(0);
    for (const deliver of waiting) deliver();
    return waiting.length;
  });

/** Waits until a landmark is drawn at the given stored position (image pixels). */
export const waitForLandmarkAt = (page: Page, id: string, at: { x: number; y: number }, timeoutMs = 30_000) =>
  page.waitForFunction(
    (pointId, x, y) => {
      const group = document.querySelector<SVGGElement>(`[data-point-id="${pointId}"]`);
      return Boolean(group) && Number(group!.dataset.x) === x && Number(group!.dataset.y) === y;
    },
    { timeout: timeoutMs },
    id,
    at.x,
    at.y,
  );

/** Deletes an analysis from its overview page, through the dialog a person gets. */
export const deleteAnalysis = async (page: Page, baseUrl: string, id: string): Promise<void> => {
  await page.goto(`${baseUrl}/analysis/${id}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('button[aria-label="Delete analysis"]', { timeout: 60_000 });
  // The button exists before React listens to it; press until the dialog is there.
  await page.waitForFunction(
    () => {
      const confirm = [...document.querySelectorAll("button")].find(
        (button) => button.textContent?.trim() === "Delete permanently",
      );
      if (confirm) return true;
      document.querySelector<HTMLButtonElement>('button[aria-label="Delete analysis"]')?.click();
      return false;
    },
    { timeout: 30_000, polling: 200 },
  );
  await clickButton(page, "Delete permanently");
  await page.waitForFunction(() => location.pathname === "/", { timeout: 30_000 });
};

/** What an analysis route says when it cannot show the analysis; `null` while the analysis is shown. */
export const analysisUnavailable = (page: Page): Promise<string | null> =>
  page.evaluate(
    () => document.querySelector<HTMLElement>('[data-testid="analysis-unavailable"]')?.textContent?.trim() ?? null,
  );

// ------------------------------------------------------------------------------------ scoring

export const missingInputs = async (
  page: Page,
  baseUrl: string,
  id: string,
): Promise<{ announced: number; keys: string[] }> => {
  await page.goto(`${baseUrl}/analysis/${id}/scoring`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="missing-inputs"]', { timeout: 60_000 });
  return page.$eval('[data-testid="missing-inputs"]', (panel) => ({
    announced: Number((panel as HTMLElement).dataset.count),
    keys: [...panel.querySelectorAll<HTMLElement>("[data-input]")].map((row) => row.dataset.input ?? ""),
  }));
};

export interface ScoringSummary {
  /** Model coverage and photo coverage, 0–1, as the page publishes them. */
  model: number;
  photo: number;
  /** The headline as the dial shows it, and whether the dial marks it partial. */
  headline: string;
  dialPartial: boolean;
  dialText: string;
  /** Text of the "Partial model" notice; `null` when there is none. */
  partialNotice: string | null;
  /** What would supply the missing inputs, one sentence per kind of gap. */
  actions: string[];
  /** Missing inputs by state. */
  missingByState: Record<string, number>;
  /** Per pillar: how many of the inputs the profile asks for in it have a score. */
  pillars: { id: string; present: number; asked: number; coverage: number }[];
}

/** What the Scoring page says about how complete the score is. */
export const scoringSummary = async (page: Page, baseUrl: string, id: string): Promise<ScoringSummary> => {
  await page.goto(`${baseUrl}/analysis/${id}/scoring`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="model-coverage"]', { timeout: 60_000 });
  return page.evaluate(() => {
    const one = (selector: string) => document.querySelector<HTMLElement>(selector);
    const dial = one('[data-testid="score-coverage"]');
    const missingByState: Record<string, number> = {};
    for (const row of document.querySelectorAll<HTMLElement>('[data-testid="missing-inputs"] [data-input]')) {
      const state = row.dataset.state ?? "";
      missingByState[state] = (missingByState[state] ?? 0) + 1;
    }
    const pillars = [...document.querySelectorAll<HTMLElement>("[data-pillar]")].map((row) => ({
      id: row.dataset.pillar ?? "",
      present: Number(row.dataset.present),
      asked: Number(row.dataset.asked),
      coverage: Number(row.dataset.coverage),
    }));
    return {
      model: Number(one('[data-testid="model-coverage"]')?.dataset.value),
      photo: Number(one('[data-testid="photo-coverage"]')?.dataset.value),
      headline: one('svg[role="img"][aria-label]')?.getAttribute("aria-label") ?? "",
      dialPartial: dial?.dataset.partial === "true",
      dialText: dial?.textContent?.trim() ?? "",
      partialNotice: one('[data-testid="partial-model"]')?.textContent?.replace(/\s+/g, " ").trim() ?? null,
      actions: [...document.querySelectorAll<HTMLElement>('[data-testid="missing-actions"] [data-action]')].map(
        (item) => item.dataset.action ?? "",
      ),
      missingByState,
      pillars,
    };
  });
};

/**
 * Rewrites the stored snapshots of an analysis the way an engine before 0.5.2 wrote them: one
 * coverage figure, no photo coverage, no states. A stand-in for a library that was filled before the
 * upgrade — the app has no other way to produce one. The record's write stamp is left alone, so the
 * app sees no foreign write. Reload the page afterwards.
 */
export const storeSnapshotsAsOlderEngine = (page: Page, id: string, engineVersion = "0.5.1"): Promise<number> =>
  page.evaluate(
    async (analysisId, version) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("facelab");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const tx = db.transaction(["analyses"], "readwrite");
        const store = tx.objectStore("analyses");
        type Snapshot = { engineVersion: string; scores: Record<string, unknown>; summary: Record<string, unknown> };
        type Stored = { snapshots?: Snapshot[]; snapshot?: Snapshot };
        const record = await new Promise<Stored | undefined>((resolve, reject) => {
          const request = store.get(analysisId);
          request.onsuccess = () => resolve(request.result as Stored | undefined);
          request.onerror = () => reject(request.error);
        });
        if (!record) return 0;
        const age = (snapshot: Snapshot) => {
          snapshot.engineVersion = version;
          for (const field of ["photoCoverage", "partial", "gaps", "notScored"]) delete snapshot.scores[field];
          delete snapshot.summary.photoCoverage;
        };
        for (const snapshot of record.snapshots ?? []) age(snapshot);
        if (record.snapshot) age(record.snapshot);
        store.put(record);
        await new Promise<void>((resolve, reject) => {
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error);
        });
        return record.snapshots?.length ?? 0;
      } finally {
        db.close();
      }
    },
    id,
    engineVersion,
  );

/** How each snapshot row on the History page says its coverage was counted, newest first. */
export const historyCoverage = async (
  page: Page,
  baseUrl: string,
): Promise<{ rows: { analysis: string; count: string; text: string }[]; note: string | null }> => {
  await page.goto(`${baseUrl}/history`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[data-coverage-count]", { timeout: 60_000 });
  return page.evaluate(() => ({
    rows: [...document.querySelectorAll<HTMLElement>("[data-coverage-count]")].map((row) => ({
      analysis: row.dataset.analysis ?? "",
      count: row.dataset.coverageCount ?? "",
      text: row.textContent?.trim() ?? "",
    })),
    note:
      document.querySelector('[data-testid="coverage-versions-note"]')?.textContent?.replace(/\s+/g, " ").trim() ??
      null,
  }));
};

/** Width of the page against the width of the screen: a page wider than the screen scrolls sideways. */
export const pageWidth = (page: Page): Promise<{ page: number; screen: number }> =>
  page.evaluate(() => ({ page: document.documentElement.scrollWidth, screen: document.documentElement.clientWidth }));

// ------------------------------------------------------------------------------------- phones

/** The five phone widths the app is checked at, in CSS pixels. */
export const PHONE_WIDTHS = [320, 360, 375, 390, 430] as const;

/**
 * The height that goes with each width: the screen of a phone that is that wide, in CSS pixels —
 * iPhone SE (1st generation), a small Android phone, iPhone SE (2nd and 3rd generation), iPhone 12
 * to 15, iPhone Pro Max. The two narrowest are also the shortest; a page that counts on a tall screen
 * shows it there.
 */
export const PHONE_HEIGHTS: Record<number, number> = { 320: 568, 360: 640, 375: 667, 390: 844, 430: 932 };

/**
 * A phone: narrow, with a finger for a pointer. `isMobile` makes the browser lay the page out the way
 * a phone does — a page wider than the screen is zoomed out to fit, which `scrollWidth` alone does
 * not show — and `hasTouch` makes `(pointer: coarse)` true.
 */
export const asPhone = (page: Page, width: number, height = PHONE_HEIGHTS[width] ?? 780): Promise<void> =>
  page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: true, hasTouch: true });

export const asDesktop = (page: Page): Promise<void> =>
  page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false });

/**
 * A placeholder that does not fit its field. It is what the field asks for; nothing else on the
 * screen repeats it, and a field cannot be scrolled before something is typed into it. Measured by
 * putting the placeholder in as the value for a moment — the page is not told, so nothing is stored.
 */
export const cutPlaceholders = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const found: string[] = [];
    for (const field of Array.from(
      document.body.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
        "input[placeholder], textarea[placeholder]",
      ),
    )) {
      if (field.getClientRects().length === 0 || !field.checkVisibility() || field.value !== "" || !field.placeholder)
        continue;
      if (field instanceof HTMLInputElement && ["checkbox", "radio", "file", "hidden", "range"].includes(field.type))
        continue;
      // Writing to `value` directly, not through the setter the page listens to: the page's own state stays as it is.
      field.value = field.placeholder;
      const cut =
        field instanceof HTMLTextAreaElement
          ? field.scrollHeight > field.clientHeight + 1
          : field.scrollWidth > field.clientWidth + 1;
      const sizes =
        field instanceof HTMLTextAreaElement
          ? `${field.clientHeight} of ${field.scrollHeight} px high`
          : `${field.clientWidth} of ${field.scrollWidth} px wide`;
      field.value = "";
      if (cut) found.push(`placeholder “${field.placeholder.slice(0, 56)}” shown ${sizes}`);
    }
    return found;
  });

export interface PageFit {
  /** Width of the content against the width of the screen, and what the browser made of it. */
  scrollWidth: number;
  clientWidth: number;
  innerWidth: number;
  /** Height of the screen the page is shown on. */
  innerHeight: number;
  zoom: number;
  coarsePointer: boolean;
  /** Elements that reach past the edge of the screen with nothing clipping or scrolling them. */
  beyond: string[];
  /** Controls a finger cannot hit: under 40 px high, or under 24 px wide. */
  small: string[];
}

/** How the page that is open fits the screen it is shown on. */
export const pageFit = (page: Page): Promise<PageFit> =>
  page.evaluate(() => {
    const root = document.documentElement;
    const screen = root.clientWidth;
    const label = (element: Element) => {
      const classes = (element.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).slice(0, 5).join(".");
      const text = (element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 32);
      return `${element.tagName.toLowerCase()}${classes ? `.${classes}` : ""} “${text}”`;
    };
    const clipped = (element: Element): boolean => {
      for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        if (getComputedStyle(parent).overflowX !== "visible") return true;
      }
      return false;
    };
    const CONTROL =
      'button:not([role="switch"]), select, summary, input:not([type="range"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="hidden"])';
    const out = new Set<Element>();
    const small: string[] = [];
    for (const element of Array.from(document.body.querySelectorAll("*"))) {
      const style = getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden" || !element.checkVisibility()) continue;
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      if ((box.right > screen + 0.5 || box.left < -0.5) && style.position !== "fixed" && !clipped(element))
        out.add(element);
      if (element.matches(CONTROL) && (box.height < 39.5 || box.width < 23.5))
        small.push(`${Math.round(box.width)}×${Math.round(box.height)} ${label(element)}`);
    }
    return {
      scrollWidth: root.scrollWidth,
      clientWidth: screen,
      innerWidth: window.innerWidth,
      zoom: window.visualViewport?.scale ?? 1,
      innerHeight: window.innerHeight,
      coarsePointer: window.matchMedia("(pointer: coarse)").matches,
      beyond: [...out].filter((element) => !element.parentElement || !out.has(element.parentElement)).map(label),
      small,
    };
  });

export interface Reach {
  found: number;
  /** Why an element cannot be read or used; empty when all of them can. */
  problems: string[];
}

/**
 * Whether every element matching `selector` can be read and used on the screen as it is: it has a
 * size, lies within the width of the screen, is drawn (not transparent until something hovers over
 * it — nothing hovers on a touch screen, and a transparent button still takes the tap), its text is
 * not cut off, and — brought into view — a touch at its centre reaches it and not something lying
 * over it.
 */
export const reach = (
  page: Page,
  selector: string,
  { limit = 40, hit = true }: { limit?: number; hit?: boolean } = {},
): Promise<Reach> =>
  page.evaluate(
    (query, most, checkHit) => {
      const screen = document.documentElement.clientWidth;
      const elements = [...document.querySelectorAll<HTMLElement>(query)].filter((element) => {
        const style = getComputedStyle(element);
        // `checkVisibility`: what is inside a closed <details> has a box and is not drawn.
        return (
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          element.getClientRects().length > 0 &&
          element.checkVisibility()
        );
      });
      const problems: string[] = [];
      const name = (element: Element) => {
        const classes = (element.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).slice(0, 4).join(".");
        return `${element.tagName.toLowerCase()}${classes ? `.${classes}` : ""}`;
      };
      const say = (element: Element, what: string) =>
        problems.push(
          `${what}: ${element.tagName.toLowerCase()} “${(element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40) || element.getAttribute("aria-label") || (element as HTMLInputElement).value?.slice(0, 40) || ""}”`,
        );
      for (const element of elements.slice(0, most)) {
        element.scrollIntoView({ block: "center", inline: "nearest" });
        const box = element.getBoundingClientRect();
        if (box.width < 1 || box.height < 1) say(element, "no size");
        else if (box.left < -0.5 || box.right > screen + 0.5)
          say(element, `outside the screen (${Math.round(box.left)}…${Math.round(box.right)} of ${screen})`);
        else {
          const style = getComputedStyle(element);
          // Its own opacity or an ancestor's: either way nothing of it is on the screen.
          let shown = 1;
          for (let node: Element | null = element; node; node = node.parentElement)
            shown *= Number(getComputedStyle(node).opacity);
          if (shown < 0.2) say(element, `not drawn (opacity ${shown.toFixed(2)})`);
          if (style.overflowX !== "visible" && element.scrollWidth > element.clientWidth + 1)
            say(element, "text cut off");
          if (checkHit) {
            const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
            if (!top || !(element === top || element.contains(top) || top.contains(element)))
              say(element, `covered by ${top ? name(top) : "nothing"}`);
          }
        }
      }
      return { found: elements.length, problems };
    },
    selector,
    limit,
    hit,
  );

/**
 * A finger on the screen, through the browser's own touch pipeline: the page receives pointer events
 * of type "touch", and the browser would scroll or zoom the page if the page let it.
 */
export const fingers = async (page: Page) => {
  const client = await page.createCDPSession();
  type At = { x: number; y: number };
  const send = (type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel", points: At[]) =>
    client.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: points.map((point, id) => ({
        x: Math.round(point.x * 10) / 10,
        y: Math.round(point.y * 10) / 10,
        id,
      })),
    });
  const between = (from: At, to: At, part: number): At => ({
    x: from.x + (to.x - from.x) * part,
    y: from.y + (to.y - from.y) * part,
  });
  return {
    tap: async (at: At) => {
      await send("touchStart", [at]);
      await sleep(40);
      await send("touchEnd", []);
      await sleep(120);
    },
    /** One finger from `from` by an offset; `cancel` ends it the way the system does when it takes a gesture away. */
    drag: async (
      from: At,
      dx: number,
      dy: number,
      { steps = 8, cancel = false }: { steps?: number; cancel?: boolean } = {},
    ) => {
      const to = { x: from.x + dx, y: from.y + dy };
      await send("touchStart", [from]);
      for (let step = 1; step <= steps; step += 1) {
        await sleep(16);
        await send("touchMove", [between(from, to, step / steps)]);
      }
      await sleep(30);
      await send(cancel ? "touchCancel" : "touchEnd", []);
      await sleep(120);
    },
    /** Two fingers that start at `a` and `b` and end at `toA` and `toB`. */
    pinch: async (a: At, b: At, toA: At, toB: At, steps = 8) => {
      await send("touchStart", [a]);
      await sleep(16);
      await send("touchStart", [a, b]);
      for (let step = 1; step <= steps; step += 1) {
        await sleep(16);
        await send("touchMove", [between(a, toA, step / steps), between(b, toB, step / steps)]);
      }
      await sleep(30);
      await send("touchEnd", []);
      await sleep(120);
    },
    close: () => client.detach().catch(() => undefined),
  };
};

/** Where the page is scrolled to and how far the browser has zoomed it: both must survive a gesture on the canvas. */
export const pagePosition = (page: Page): Promise<{ x: number; y: number; zoom: number }> =>
  page.evaluate(() => ({ x: window.scrollX, y: window.scrollY, zoom: window.visualViewport?.scale ?? 1 }));

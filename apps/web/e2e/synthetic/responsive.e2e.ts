/**
 * Phones: 320, 360, 375, 390 and 430 px wide, with a finger for a pointer.
 *
 * Before: five pages were wider than the screen (Report and Dimorphism at 320; AI up to 390; Compare
 * up to 360; Profiles up to 390). Metric tables scrolled sideways inside their panel and dropped the
 * reference range, the reliability and the source; chart labels were drawn under 4 px; panel titles
 * were squeezed into a column one word wide; buttons were 24 px high, switches 20, sliders 4. On the
 * editor canvas a finger had the rules of a mouse: it had to hit a 7 px marker, a pan that began on a
 * marker moved the landmark, two fingers did nothing, and a gesture the system took away was
 * committed by the next touch.
 *
 * A page that merely is no wider than the screen proves little, so the width is the first check and
 * not the only one:
 *  - the page is laid out at the width of the screen, nothing reaches past its edge, and the browser
 *    has not zoomed the page out to make it fit (which hides an overflow from `scrollWidth`);
 *  - every control is on the screen, at least 40 px high, and a touch at its centre reaches it;
 *  - no text is cut off with an ellipsis — a phone has no hover to read the rest;
 *  - each view shows what it is for: a metric with its value, reference range, score, reliability
 *    and source; a chart with labels a person can read; a comparison with both sides;
 *  - the things a person does work with a finger: opening the navigation, opening a metric,
 *    importing photographs, and — through the browser's own touch pipeline — tapping, dragging,
 *    pinching and placing on the editor canvas.
 *
 * `isMobile` makes the browser behave like a phone (a page wider than the screen is zoomed out to
 * fit) and `hasTouch` makes `(pointer: coarse)` true; both are asserted, because without them none
 * of this would be testing a phone.
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Page } from "puppeteer-core";
import { LANDMARK_BY_ID } from "@facelab/domain/landmarks/catalog";
import { keepEvidenceOnFailure, openSession, type Session, type Tab } from "../support/context";
import { ARTIFACTS_DIR } from "../support/env";
import {
  PHONE_HEIGHTS,
  PHONE_WIDTHS,
  cutPlaceholders,
  asDesktop,
  asPhone,
  canvasScale,
  clearStoredChats,
  clickButton,
  createAnalysis,
  detect,
  dragLandmark,
  fingers,
  guidedPlacement,
  history,
  keepStoredCopy,
  landmark,
  landmarks,
  openEditor,
  pageFit,
  pagePosition,
  reach,
  restoreStoredCopy,
  saveState,
  selectedLandmark,
  sleep,
  stageImages,
  storeChat,
  storedAnalysis,
  storedChats,
  waitForDetection,
  waitForLandmarks,
  waitForPhotographShown,
  waitForSaved,
  type LandmarkOnScreen,
  type PageFit,
} from "../support/app";

/** Set to a directory name to keep a picture of every page at every width under `e2e/.artifacts/`. */
const SHOTS = process.env.FACELAB_E2E_SHOTS ? path.join(ARTIFACTS_DIR, process.env.FACELAB_E2E_SHOTS) : null;

/** Everything a finger is meant to press. Links inside a sentence are text, not controls. */
const CONTROLS =
  'button, select, summary, textarea, a.tap-link, a.tap-row, input:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="hidden"])';

/** 59 characters: about 350 px at the size of running text and 560 px as the title of a page. */
const LONG_NAME = "Before treatment, front, side and three-quarter, March 2026";

type At = { x: number; y: number };
const distance = (a: At, b: At) => Math.hypot(a.x - b.x, a.y - b.y);
const onScreen = (point: LandmarkOnScreen): At => ({ x: point.screenX, y: point.screenY });

// --------------------------------------------------------------------------- what a page shows

/** Text cut off with an ellipsis: on a phone there is no pointer to hover for the rest. */
const cutText = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [...document.body.querySelectorAll<HTMLElement>("*")]
      .filter((element) => {
        const style = getComputedStyle(element);
        return (
          style.textOverflow === "ellipsis" &&
          style.display !== "none" &&
          element.getClientRects().length > 0 &&
          element.checkVisibility() &&
          element.scrollWidth > element.clientWidth + 1
        );
      })
      .map(
        (element) =>
          `“${(element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 48)}” shown ${element.clientWidth} of ${element.scrollWidth} px`,
      ),
  );

/**
 * A heading squeezed into a column: several words, each on a line of its own, because something
 * beside it took the width. (A title that simply wraps onto a second line is fine.)
 */
const squeezedText = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const found: string[] = [];
    for (const element of Array.from(document.body.querySelectorAll<HTMLElement>("h1, h2, h3, [data-panel-title]"))) {
      if (element.getClientRects().length === 0) continue;
      const words = (element.textContent ?? "").trim().split(/\s+/).filter(Boolean);
      if (words.length < 2) continue;
      const style = getComputedStyle(element);
      const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.3;
      const lines = Math.round(element.getBoundingClientRect().height / lineHeight);
      if (lines >= words.length && lines >= 3)
        found.push(
          `“${words.join(" ").slice(0, 48)}” on ${lines} lines, ${Math.round(element.getBoundingClientRect().width)} px wide`,
        );
    }
    return found;
  });

/**
 * A group of parts — the blocks of a metric table, the rows of a comparison. Each of the first
 * `limit` groups must have every named part, with a size, inside the screen, and not empty.
 */
const parts = (
  page: Page,
  group: string,
  named: string[],
  limit = 12,
): Promise<{ groups: number; problems: string[] }> =>
  page.evaluate(
    (query, wanted, most) => {
      const screen = document.documentElement.clientWidth;
      const problems: string[] = [];
      const groups = [...document.querySelectorAll<HTMLElement>(query)].filter(
        (element) => element.getClientRects().length > 0,
      );
      groups.slice(0, most).forEach((element, index) => {
        const id = Object.values(element.dataset).find((value) => value && value !== "true") ?? `#${index}`;
        for (const part of wanted) {
          const found = element.querySelector<HTMLElement>(`[data-part="${part}"]`);
          if (!found) {
            problems.push(`${id}: no ${part}`);
            continue;
          }
          const box = found.getBoundingClientRect();
          if (box.width < 1 || box.height < 1) problems.push(`${id}: ${part} has no size`);
          else if (box.left < -0.5 || box.right > screen + 0.5)
            problems.push(`${id}: ${part} is outside the screen (${Math.round(box.left)}…${Math.round(box.right)})`);
          else if (!(found.textContent ?? "").trim() && !found.querySelector("svg, div, span"))
            problems.push(`${id}: ${part} is empty`);
          else if (getComputedStyle(found).overflowX !== "visible" && found.scrollWidth > found.clientWidth + 1)
            problems.push(`${id}: ${part} is cut off`);
        }
      });
      return { groups: groups.length, problems };
    },
    group,
    named,
    limit,
  );

/**
 * The drawings matched by `selector`: each inside the screen, every label inside its drawing and
 * drawn at `minimum` px or more. (A chart with a fixed viewBox, scaled down to fit, shrinks its
 * labels with it — the trend chart's were under 4 px at 320.)
 */
const drawings = (
  page: Page,
  selector: string,
  minimum = 8,
): Promise<{ drawn: number; labels: number; problems: string[] }> =>
  page.evaluate(
    (query, smallest) => {
      const screen = document.documentElement.clientWidth;
      const problems: string[] = [];
      let labels = 0;
      const charts = [...document.querySelectorAll<HTMLElement>(query)].filter(
        (element) => element.getClientRects().length > 0,
      );
      for (const chart of charts) {
        const svg = chart.matches("svg") ? (chart as unknown as SVGSVGElement) : chart.querySelector("svg");
        if (!svg) {
          problems.push("nothing is drawn");
          continue;
        }
        const box = svg.getBoundingClientRect();
        if (box.width < 120) problems.push(`the drawing is ${Math.round(box.width)} px wide`);
        if (box.left < -0.5 || box.right > screen + 0.5)
          problems.push(`the drawing is outside the screen (${Math.round(box.left)}…${Math.round(box.right)})`);
        const view = svg.viewBox.baseVal;
        const scale = view && view.width > 0 ? box.width / view.width : 1;
        for (const text of Array.from(svg.querySelectorAll("text"))) {
          if (!(text.textContent ?? "").trim()) continue;
          labels += 1;
          const label = `“${(text.textContent ?? "").trim().slice(0, 24)}”`;
          const size = parseFloat(getComputedStyle(text).fontSize) * scale;
          if (size < smallest) problems.push(`${label} is drawn at ${size.toFixed(1)} px`);
          const at = text.getBoundingClientRect();
          if (at.left < box.left - 1 || at.right > box.right + 1 || at.top < box.top - 1 || at.bottom > box.bottom + 1)
            problems.push(`${label} is cut by the edge of its drawing`);
        }
      }
      return { drawn: charts.length, labels, problems };
    },
    selector,
    minimum,
  );

/** How many elements matching `selector` are shown, with a size, inside the width of the screen. */
const shown = (page: Page, selector: string): Promise<number> =>
  page.evaluate((query) => {
    const screen = document.documentElement.clientWidth;
    return [...document.querySelectorAll<HTMLElement>(query)].filter((element) => {
      const box = element.getBoundingClientRect();
      return (
        element.getClientRects().length > 0 &&
        box.width >= 1 &&
        box.height >= 1 &&
        box.left >= -0.5 &&
        box.right <= screen + 0.5
      );
    }).length;
  }, selector);

/** A switch is drawn 36 × 20; the area that takes the touch is larger. A touch 9 px above or below it must still reach it. */
const switchesOutOfReach = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const problems: string[] = [];
    for (const control of Array.from(document.querySelectorAll<HTMLElement>('button[role="switch"]')).slice(0, 12)) {
      if (control.getClientRects().length === 0) continue;
      control.scrollIntoView({ block: "center" });
      const box = control.getBoundingClientRect();
      const middle = box.left + box.width / 2;
      for (const y of [box.top - 9, box.bottom + 9]) {
        const hit = document.elementFromPoint(middle, y);
        if (hit !== control)
          problems.push(
            `a touch ${y < box.top ? "above" : "below"} the switch “${control.getAttribute("aria-label") ?? control.parentElement?.textContent?.trim().slice(0, 24) ?? ""}” lands on ${hit?.tagName.toLowerCase() ?? "nothing"}`,
          );
      }
    }
    return problems;
  });

/** The page as it is at this moment — after a tab was chosen or a row opened — measured like a page that was just loaded. */
const stateProblems = async (page: Page, width: number, state: string): Promise<string[]> => {
  const fit = await pageFit(page);
  return [
    ...(fit.scrollWidth > width || fit.zoom !== 1 ? [`${fit.scrollWidth} px wide, zoom ${fit.zoom}`] : []),
    ...fit.beyond.map((element) => `past the edge — ${element}`),
    ...fit.small.map((control) => `too small — ${control}`),
    ...(await reach(page, CONTROLS, { limit: 400 })).problems,
    ...(await cutText(page)).map((text) => `cut off — ${text}`),
    ...(await squeezedText(page)).map((text) => `squeezed — ${text}`),
  ].map((problem) => `${state}: ${problem}`);
};

// ------------------------------------------------------------------------------- the editor

const CANVAS = '[data-testid="canvas-surface"]';

const box = (
  page: Page,
  selector: string,
): Promise<{ left: number; top: number; right: number; bottom: number; width: number; height: number } | null> =>
  page.evaluate((query) => {
    const element = document.querySelector(query);
    if (!element || element.getClientRects().length === 0) return null;
    const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
    return { left, top, right, bottom, width, height };
  }, selector);

/** Brings the canvas to the middle of the screen, as a person scrolls to work on it. */
const canvasInView = async (page: Page) => {
  await page.$eval(CANVAS, (element) => element.scrollIntoView({ block: "center" }));
  await sleep(150);
  const found = await box(page, CANVAS);
  if (!found) throw new Error("The editor canvas is not on the page.");
  return found;
};

const zoomShown = (page: Page): Promise<number> =>
  page.$eval('[data-testid="canvas-zoom"]', (element) => Number((element.textContent ?? "").replace("%", "")));

/** Stored positions of every landmark drawn, by id. */
const drawnPositions = async (page: Page): Promise<Record<string, At>> =>
  Object.fromEntries((await landmarks(page)).map((point) => [point.id, { x: point.x, y: point.y }]));

/** The rule the canvas follows for a touch, written out again: the nearest landmark within 22 px, or none. */
const nearestTo = (points: LandmarkOnScreen[], at: At, reachPx = 22): string | null => {
  let best: string | null = null;
  let bestDistance = Infinity;
  for (const point of points) {
    const far = distance(onScreen(point), at);
    if (far <= reachPx && far < bestDistance) {
      best = point.id;
      bestDistance = far;
    }
  }
  return best;
};

/** Presses the centre of an element with a finger, after bringing it into view. */
const tapElement = async (page: Page, finger: Awaited<ReturnType<typeof fingers>>, selector: string): Promise<void> => {
  const at = await page.evaluate((query) => {
    const element = document.querySelector<HTMLElement>(query);
    if (!element) return null;
    element.scrollIntoView({ block: "center" });
    const { left, top, width, height } = element.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
  }, selector);
  if (!at) throw new Error(`Nothing matches ${selector} on ${page.url()}`);
  await sleep(80);
  await finger.tap(at);
};

/**
 * Closes every notification with its own button, as a person does who wants to see what is under it:
 * a notification lies over the lower edge of the screen for five seconds.
 */
const dismissNotifications = async (page: Page, finger: Awaited<ReturnType<typeof fingers>>): Promise<number> => {
  const BUTTON = '[data-testid="toasts"] button[aria-label="Dismiss notification"]';
  let closed = 0;
  for (let round = 0; round < 6; round += 1) {
    const at = await page.evaluate((query) => {
      const button = document.querySelector<HTMLElement>(query);
      if (!button) return null;
      const { left, top, width, height } = button.getBoundingClientRect();
      return { x: left + width / 2, y: top + height / 2, width, height };
    }, BUTTON);
    if (!at) break;
    if (at.width < 40 || at.height < 40)
      throw new Error(
        `The button that closes a notification is ${Math.round(at.width)} × ${Math.round(at.height)} px.`,
      );
    await finger.tap(at);
    await sleep(120);
    closed += 1;
  }
  if (await page.$(BUTTON)) throw new Error("A notification could not be closed with its button.");
  return closed;
};

/** Marks the button with the given text or label so that it can be addressed by a selector. */
const buttonNamed = async (page: Page, name: string): Promise<string> => {
  const marked = await page.evaluate((label) => {
    const button = [...document.querySelectorAll<HTMLElement>("button")].find(
      (candidate) =>
        candidate.getClientRects().length > 0 &&
        (candidate.textContent?.trim() === label || (candidate.getAttribute("aria-label") ?? "").startsWith(label)),
    );
    if (!button) return false;
    document.querySelectorAll("[data-e2e-target]").forEach((element) => element.removeAttribute("data-e2e-target"));
    button.setAttribute("data-e2e-target", "1");
    return true;
  }, name);
  if (!marked) throw new Error(`No button named “${name}” on ${page.url()}`);
  return '[data-e2e-target="1"]';
};

// ---------------------------------------------------------------------------------- the spec

interface RouteReport {
  fit: PageFit;
  controls: string[];
  cut: string[];
  squeezed: string[];
  /** What the view is for — problems found by the checks of that view. */
  purpose: string[];
}

/** Widths between a phone and a desktop, and the first desktop one: where the layout changes (`md` 768, `lg` 1024, `xl` 1280) and half-way to the first. */
const WIDER_WIDTHS = [600, 768, 1024, 1280] as const;

/** Every view of the app: where it is, and what tells that it has its data. `full`: the analysis the views of one analysis are shown for. */
const places = (full: string): { name: string; path: string; ready: string }[] => [
  { name: "dashboard", path: "/", ready: `a[href="/analysis/${full}"]` },
  { name: "new", path: "/new", ready: 'input[type="file"]' },
  { name: "overview", path: `/analysis/${full}/summary`, ready: '[data-testid="radar-chart"] svg' },
  { name: "editor", path: `/analysis/${full}/editor?view=front`, ready: '[data-point-id="menton"]' },
  { name: "report", path: `/analysis/${full}/report`, ready: '[data-testid="report-row-reference"]' },
  { name: "scoring", path: `/analysis/${full}/scoring`, ready: "[data-pillar]" },
  { name: "harmony", path: `/analysis/${full}/harmony`, ready: "[data-metric-block]" },
  { name: "angularity", path: `/analysis/${full}/angularity`, ready: "[data-metric-block]" },
  { name: "dimorphism", path: `/analysis/${full}/dimorphism`, ready: "[data-trait]" },
  { name: "features", path: `/analysis/${full}/features`, ready: '[data-testid="feature-categories"]' },
  { name: "ai", path: `/analysis/${full}/ai`, ready: "main h1" },
  { name: "history", path: "/history", ready: '[data-testid="history-row"]' },
  { name: "compare", path: "/compare", ready: "main select" },
  { name: "profiles", path: "/profiles", ready: 'main input[type="range"]' },
  { name: "library", path: "/library", ready: "main h1" },
  { name: "settings", path: "/settings", ready: "[data-settings-tab]" },
  { name: "facegpt", path: "/facegpt", ready: "main textarea, main input, main button" },
];

describe("every view at 320, 360, 375, 390 and 430 px — and at the widths above a phone (synthetic render)", () => {
  let session: Session;
  let tab: Tab;
  let page: Page;
  /** Three photographs, landmarks on all, one deliberate snapshot. */
  let full: string;
  /** One photograph, one landmark moved, one deliberate snapshot: something for Compare to differ in. */
  let other: string;

  beforeAll(async () => {
    session = await openSession();
    tab = await session.newTab();
    page = tab.page;
    await asDesktop(page);
    const { front, threeQuarter, turn25 } = session.renders;

    await stageImages(page, session.baseUrl, [front.file, threeQuarter.file, turn25.file]);
    full = await createAnalysis(page);
    expect(await waitForDetection(page, 0)).toBe("ok");
    await waitForLandmarks(page, 30);
    for (const view of ["side", "threeQuarter"] as const) {
      await openEditor(page, session.baseUrl, full, view);
      await waitForPhotographShown(page);
      await detect(page);
      await waitForSaved(page);
    }
    const snapshot = async (id: string) => {
      await page.goto(`${session.baseUrl}/analysis/${id}/scoring`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("[data-pillar]", { timeout: 60_000 });
      await sleep(400);
      await clickButton(page, "Snapshot");
      await sleep(600);
    };
    await snapshot(full);
    // A name a person gives, not the one the app proposes: it is longer than any of these screens is wide.
    await page.goto(`${session.baseUrl}/analysis/${full}`, { waitUntil: "domcontentloaded" });
    const name = await page.waitForSelector('[aria-label="Analysis name"]', { timeout: 60_000 });
    await sleep(400);
    await name!.click({ count: 3 });
    await name!.type(LONG_NAME);
    await page.keyboard.press("Enter");
    await waitForSaved(page);
    expect((await storedAnalysis(page, full))!.name).toBe(LONG_NAME);

    await stageImages(page, session.baseUrl, [front.file]);
    other = await createAnalysis(page);
    expect(await waitForDetection(page, 0)).toBe("ok");
    await waitForLandmarks(page, 30);
    await waitForSaved(page);
    await dragLandmark(page, "menton", 0, 14);
    await waitForSaved(page);
    await snapshot(other);
    await waitForSaved(page);
    await keepStoredCopy(page, other);
    if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  }, 600_000);
  afterAll(() => session?.close());
  keepEvidenceOnFailure(() => tab);

  describe.each(PHONE_WIDTHS.map((width) => ({ width })))("$width px wide", ({ width }) => {
    const reports = new Map<string, RouteReport>();

    /**
     * A metric table on a phone: one block per metric, with everything the wide table has in its six
     * columns — and the three of them it drops below 1280 px. The wide table is not shown beside it.
     */
    const metricBlocks = async (atLeast: number): Promise<string[]> => {
      const blocks = await parts(
        page,
        "[data-metric-block]",
        ["name", "score", "value", "reference", "reliability", "source"],
        16,
      );
      const pressed = await reach(page, "[data-metric-block] > button", { limit: 6 });
      return [
        ...(blocks.groups < atLeast ? [`${blocks.groups} metric blocks`] : []),
        ...blocks.problems,
        ...pressed.problems,
        ...((await shown(page, "main table")) > 0 ? ["the wide table is shown as well"] : []),
      ];
    };

    /** The pages, what tells that each has its data, and what each is for. */
    const routes = (): { name: string; path: string; ready: string; purpose?: () => Promise<string[]> }[] => [
      {
        name: "dashboard",
        path: "/",
        ready: `a[href="/analysis/${full}"]`,
        purpose: async () => {
          const problems: string[] = [];
          if ((await shown(page, `a[href="/analysis/${full}"], a[href="/analysis/${other}"]`)) < 2)
            problems.push("both analyses are not listed inside the screen");
          const start = await reach(page, 'main a[href="/new"] button');
          if (start.found === 0) problems.push("no “New analysis” button");
          problems.push(...start.problems);
          return problems;
        },
      },
      {
        name: "new",
        path: "/new",
        ready: 'input[type="file"]',
        purpose: async () => {
          const choose = await reach(page, await buttonNamed(page, "Choose files"));
          return choose.found === 1 ? choose.problems : ["no “Choose files” button"];
        },
      },
      {
        name: "overview",
        path: `/analysis/${full}/summary`,
        ready: '[data-testid="radar-chart"] svg',
        purpose: async () => {
          const problems: string[] = [];
          // The name is the title of the page: all of it is on the screen, in a field wide enough to edit it in.
          const name = await page.$eval('[aria-label="Analysis name"]', (element) => {
            const field = element as HTMLTextAreaElement;
            return {
              value: field.value,
              width: field.getBoundingClientRect().width,
              whole: field.scrollHeight <= field.clientHeight + 1 && field.scrollWidth <= field.clientWidth + 1,
            };
          });
          if (name.value !== LONG_NAME) problems.push(`the name reads “${name.value}”`);
          if (name.width < width * 0.6) problems.push(`the name field is ${Math.round(name.width)} px wide`);
          if (!name.whole) problems.push("the name is not shown whole");
          const radar = await drawings(page, '[data-testid="radar-chart"]');
          if (radar.drawn === 0 || radar.labels < 5) problems.push(`the pillar chart has ${radar.labels} labels`);
          problems.push(...radar.problems.map((problem) => `pillar chart: ${problem}`));
          const trend = await drawings(page, '[data-testid="trend-chart"]');
          problems.push(...trend.problems.map((problem) => `trend chart: ${problem}`));
          const steps = await reach(page, "a.tap-row");
          if (steps.found === 0) problems.push("no next step is offered");
          problems.push(...steps.problems);
          if ((await shown(page, 'main img, main [role="img"], main svg')) === 0)
            problems.push("no photograph is shown");
          return problems;
        },
      },
      {
        name: "editor",
        path: `/analysis/${full}/editor?view=front`,
        ready: '[data-point-id="menton"]',
        purpose: async () => {
          const problems: string[] = [];
          const canvas = await canvasInView(page);
          const photograph = await box(page, '[data-testid="image-overlay"]');
          if (canvas.width < width - 24) problems.push(`the canvas is ${Math.round(canvas.width)} px wide`);
          if (canvas.height < 240) problems.push(`the canvas is ${Math.round(canvas.height)} px high`);
          // The photograph gets the width the screen has; a box of a fixed height showed it smaller.
          if (!photograph || photograph.width < width - 44)
            problems.push(`the photograph is shown ${Math.round(photograph?.width ?? 0)} px wide`);
          // The view controls are under the photograph, not on it.
          const bar = await box(page, '[data-testid="canvas-bar"]');
          if (!bar) problems.push("no view controls");
          else if (bar.top < canvas.bottom - 0.5)
            problems.push(`the view controls lie over the canvas (${Math.round(canvas.bottom - bar.top)} px)`);
          const controls = await reach(page, '[data-testid="canvas-controls"] button');
          if (controls.found !== 4) problems.push(`${controls.found} view controls`);
          problems.push(...controls.problems);
          if ((await shown(page, '[data-testid="canvas-zoom"]')) !== 1) problems.push("the zoom is not shown");
          for (const name of [
            "Select",
            "Add point",
            "Delete point",
            "Detect",
            "Save",
            "Undo",
            "Redo",
            "Landmarks",
            "Measure",
            "Quality",
          ]) {
            const control = await reach(page, await buttonNamed(page, name));
            problems.push(...control.problems.map((problem) => `${name}: ${problem}`));
          }
          const rows = await reach(page, '[data-testid="landmark-row"]', { limit: 8 });
          if (rows.found < 20) problems.push(`${rows.found} landmarks in the list`);
          problems.push(...rows.problems);
          // The other two tabs of the panel under the canvas.
          for (const panel of ["measure", "quality"]) {
            await page.$eval(`[data-panel-tab="${panel}"]`, (button) => (button as HTMLElement).click());
            await page.waitForSelector(`[data-panel-tab="${panel}"][aria-pressed="true"]`, { timeout: 10_000 });
            // With every folded section of the tab opened: what it holds has to fit as well.
            await page.$$eval("main details", (sections) =>
              sections.forEach((section) => ((section as HTMLDetailsElement).open = true)),
            );
            await sleep(250);
            problems.push(...(await stateProblems(page, width, `${panel} tab`)));
          }
          return problems;
        },
      },
      {
        name: "report",
        path: `/analysis/${full}/report`,
        ready: '[data-testid="report-row-reference"]',
        purpose: async () => {
          const problems: string[] = [];
          const cells = await page.evaluate(() => {
            const screen = document.documentElement.clientWidth;
            const rows = [...document.querySelectorAll<HTMLElement>("main table tbody tr")];
            const outside = rows.flatMap((row) =>
              [...row.querySelectorAll<HTMLElement>("td")]
                // Two columns are folded under the name of the metric on a narrow screen; those cells are not drawn.
                .filter((cell) => cell.getClientRects().length > 0)
                .filter((cell) => {
                  const at = cell.getBoundingClientRect();
                  return at.width < 1 || at.left < -0.5 || at.right > screen + 0.5;
                })
                .map(
                  (cell) =>
                    `${row.querySelector("td")?.textContent?.trim().slice(0, 30)}: “${cell.textContent?.trim().slice(0, 20)}”`,
                ),
            );
            const references = [...document.querySelectorAll<HTMLElement>('[data-testid="report-row-reference"]')].map(
              (cell) => (cell.textContent ?? "").trim(),
            );
            const evidence = document.querySelectorAll('[data-testid="report-row-evidence"]').length;
            const scrolls = [...document.querySelectorAll<HTMLElement>("main *")].filter(
              (element) =>
                element.scrollWidth > element.clientWidth + 1 && getComputedStyle(element).overflowX !== "visible",
            ).length;
            return { rows: rows.length, outside, references, evidence, scrolls };
          });
          if (cells.rows < 30) problems.push(`${cells.rows} rows`);
          problems.push(...cells.outside.slice(0, 5).map((cell) => `a cell is outside the screen — ${cell}`));
          if (cells.scrolls > 0) problems.push(`${cells.scrolls} part(s) of the report scroll sideways`);
          if (cells.references.length < 30 || cells.references.some((text) => !text))
            problems.push("a row has no reference range");
          // 0.33999999999999997–0.88 was printed where 0.34–0.88 was declared.
          const noisy = cells.references.filter((text) => /\d\.\d{7,}/.test(text));
          if (noisy.length > 0) problems.push(`reference printed with arithmetic noise: ${noisy[0]}`);
          if (cells.evidence < 30) problems.push(`${cells.evidence} rows say how well their reference is founded`);
          for (const name of ["Print / save PDF", "Markdown", "CSV", "JSON"])
            problems.push(
              ...(await reach(page, await buttonNamed(page, name))).problems.map((problem) => `${name}: ${problem}`),
            );
          return problems;
        },
      },
      {
        name: "scoring",
        path: `/analysis/${full}/scoring`,
        ready: "[data-pillar]",
        purpose: async () => {
          const problems: string[] = [];
          const pillars = await shown(page, "[data-pillar]");
          if (pillars < 5) problems.push(`${pillars} pillars are shown inside the screen`);
          const dial = await drawings(page, "main svg:has(text)", 8);
          if (dial.drawn === 0) problems.push("no score dial");
          problems.push(...dial.problems.map((problem) => `dial: ${problem}`));
          problems.push(...(await reach(page, await buttonNamed(page, "Snapshot"))).problems);
          const inputs = await parts(page, "[data-input]", ["input-name"], 12);
          if (inputs.groups === 0) problems.push("the inputs the score is missing are not listed");
          problems.push(...inputs.problems);
          // What a pillar is made of: opened, each metric has its name in full and its figures beside it.
          await page.$eval("[data-pillar] button", (button) => (button as HTMLElement).click());
          await page.waitForSelector("[data-contribution-row]", { timeout: 10_000 });
          await sleep(250);
          const rows = await parts(
            page,
            "[data-contribution-row]",
            ["name", "weight", "source", "reliability", "score"],
            12,
          );
          if (rows.groups < 4) problems.push(`${rows.groups} contributions in the opened pillar`);
          problems.push(...rows.problems);
          problems.push(...(await stateProblems(page, width, "pillar opened")));
          return problems;
        },
      },
      {
        name: "harmony",
        path: `/analysis/${full}/harmony`,
        ready: "[data-metric-block]",
        purpose: () => metricBlocks(20),
      },
      {
        name: "angularity",
        path: `/analysis/${full}/angularity`,
        ready: "[data-metric-block]",
        purpose: () => metricBlocks(5),
      },
      {
        name: "dimorphism",
        path: `/analysis/${full}/dimorphism`,
        ready: "[data-trait]",
        purpose: async () => {
          const traits = await shown(page, "[data-trait]");
          return [...(traits >= 3 ? [] : [`${traits} traits are shown inside the screen`]), ...(await metricBlocks(3))];
        },
      },
      {
        name: "features",
        path: `/analysis/${full}/features`,
        ready: '[data-testid="feature-categories"]',
        purpose: async () => {
          const categories = await reach(page, '[data-testid="feature-categories"] button');
          return categories.found >= 4 ? categories.problems : [`${categories.found} feature categories can be chosen`];
        },
      },
      { name: "ai", path: `/analysis/${full}/ai`, ready: "main h1" },
      {
        name: "history",
        path: "/history",
        ready: '[data-testid="history-row"]',
        purpose: async () => {
          const problems: string[] = [];
          const rows = await parts(page, '[data-testid="history-row"]', ["name"], 8);
          if (rows.groups < 2) problems.push(`${rows.groups} snapshots are listed`);
          problems.push(...rows.problems);
          if ((await shown(page, '[data-testid="history-stats"] > *')) !== 4)
            problems.push("the four figures above the list are not all shown");
          const chart = await drawings(page, '[data-testid="trend-chart"]');
          problems.push(...chart.problems.map((problem) => `trend chart: ${problem}`));
          return problems;
        },
      },
      {
        name: "compare",
        path: "/compare",
        ready: "main select",
        purpose: async () => {
          const problems: string[] = [];
          const choices = await reach(page, "main select");
          if (choices.found < 4) problems.push(`${choices.found} choices of what to compare`);
          problems.push(...choices.problems);
          // Everything, not only what changed: the layout has to hold for a metric that did not move too.
          await page.evaluate(() =>
            [...document.querySelectorAll<HTMLElement>("button")]
              .find((button) => button.textContent?.trim() === "Only changes")
              ?.click(),
          );
          await sleep(300);
          const blocks = await parts(
            page,
            "[data-compare-block]",
            ["name", "left", "right", "value-delta", "score-delta"],
            12,
          );
          if (blocks.groups < 10) problems.push(`${blocks.groups} metrics are compared`);
          problems.push(...blocks.problems);
          if ((await shown(page, "main table")) > 0) problems.push("the wide table is shown as well");
          const rows = await shown(page, "[data-dumbbell-row]");
          if (rows < 5) problems.push(`${rows} pillars are compared inside the screen`);
          return problems;
        },
      },
      {
        name: "profiles",
        path: "/profiles",
        ready: 'main input[type="range"]',
        purpose: async () => {
          const problems: string[] = [];
          const sliders = await reach(page, 'main input[type="range"]', { limit: 12 });
          if (sliders.found < 8) problems.push(`${sliders.found} weights can be set`);
          problems.push(...sliders.problems);
          problems.push(...(await switchesOutOfReach(page)));
          return problems;
        },
      },
      { name: "library", path: "/library", ready: "main h1" },
      {
        name: "settings",
        path: "/settings",
        ready: "[data-settings-tab]",
        purpose: async () => {
          const problems = await switchesOutOfReach(page);
          const tabs = await page.$$eval("[data-settings-tab]", (buttons) =>
            buttons.map((button) => (button as HTMLElement).dataset.settingsTab ?? ""),
          );
          if (tabs.length !== 6) problems.push(`${tabs.length} sections of settings`);
          for (const section of tabs.slice(1)) {
            await page.$eval(`[data-settings-tab="${section}"]`, (button) => (button as HTMLElement).click());
            await page.waitForSelector(`[data-settings-tab="${section}"][aria-pressed="true"]`, { timeout: 10_000 });
            await sleep(250);
            problems.push(
              ...(await stateProblems(page, width, section)),
              ...(await switchesOutOfReach(page)).map((problem) => `${section}: ${problem}`),
            );
          }
          return problems;
        },
      },
      {
        name: "facegpt",
        path: "/facegpt",
        ready: "main textarea, main input, main button",
        purpose: async () => {
          const problems: string[] = [];
          // The conversation has a height of its own. It used to get what the heading, the three
          // fields and the composer left of one screen: a strip a few lines high on a short phone.
          const conversation = await box(page, '[data-testid="chat-messages"]');
          if (!conversation || conversation.height < 200)
            problems.push(`the conversation is ${Math.round(conversation?.height ?? 0)} px high`);
          // What to choose, what to ask, and how to send it.
          if ((await shown(page, "main select")) !== 3)
            problems.push(
              `${await shown(page, "main select")} of the three fields (analysis, provider, model) are shown`,
            );
          const composer = await reach(page, 'main textarea[aria-label="Message"]');
          if (composer.found !== 1) problems.push("no field for the message");
          problems.push(...composer.problems);
          if ((await shown(page, '[data-testid="conversations-fold"] summary')) !== 1)
            problems.push("the saved conversations are not offered");
          // The button that shows what the model is given is one line, not a column of single words.
          const toggle = await page.evaluate(() => {
            const button = [...document.querySelectorAll<HTMLElement>("main button")].find((candidate) =>
              /what the model sees/.test(candidate.textContent ?? ""),
            );
            if (!button) return null;
            const range = document.createRange();
            range.selectNodeContents(button);
            return new Set(
              [...range.getClientRects()].filter((rect) => rect.width > 1).map((rect) => Math.round(rect.top / 4)),
            ).size;
          });
          if (toggle === null) problems.push("no button that shows what the model is given");
          else if (toggle > 2) problems.push(`“Show what the model sees” is broken over ${toggle} lines`);
          return problems;
        },
      },
    ];

    beforeAll(async () => {
      await asPhone(page, width);
      // One analysis serves the editor tests of every width. It is put back to what the set-up stored,
      // so that every width works on the same landmarks — those tests leave one of them placed by
      // hand — and so that a test that failed half-way at one width does not decide the results of
      // the next.
      await page.goto(`${session.baseUrl}/`, { waitUntil: "domcontentloaded" });
      await sleep(1500); // by now the app has stored what its unsaved-change journal still held
      await restoreStoredCopy(page, other);
      for (const route of routes()) {
        await page.goto(`${session.baseUrl}${route.path}`, { waitUntil: "domcontentloaded" });
        await page.waitForSelector(route.ready, { timeout: 60_000 });
        await sleep(route.name === "editor" ? 1200 : 500);
        const fit = await pageFit(page);
        const controls = await reach(page, CONTROLS, { limit: 400 });
        const cut = [...(await cutText(page)), ...(await cutPlaceholders(page))];
        const squeezed = await squeezedText(page);
        const purpose = route.purpose ? await route.purpose() : [];
        reports.set(route.name, { fit, controls: controls.problems, cut, squeezed, purpose });
        if (SHOTS) {
          await page.evaluate(() => window.scrollTo(0, 0));
          await page
            .screenshot({ path: path.join(SHOTS, `${route.name}-${width}.png`) as `${string}.png`, fullPage: true })
            .catch(() => undefined);
        }
      }
    }, 600_000);

    /** One line per finding, with the page it was found on. */
    const findings = (pick: (report: RouteReport) => string[]): string[] =>
      [...reports.entries()].flatMap(([name, report]) => pick(report).map((problem) => `${name}: ${problem}`));

    it("is treated as a phone by the browser: laid out at this width and the height of such a phone, with a finger for a pointer", () => {
      expect(reports.size).toBe(17);
      // The same seventeen views, by the same addresses, as the widths above a phone are checked on.
      expect(routes().map(({ name, path, ready }) => ({ name, path, ready }))).toEqual(places(full));
      for (const [name, { fit }] of reports) {
        expect({ name, clientWidth: fit.clientWidth, height: fit.innerHeight, coarse: fit.coarsePointer }).toEqual({
          name,
          clientWidth: width,
          height: PHONE_HEIGHTS[width],
          coarse: true,
        });
      }
    });

    it("lays every page out no wider than the screen — and the browser has not zoomed it out to make it fit", () => {
      expect(
        findings(({ fit }) => [
          ...(fit.scrollWidth > width ? [`${fit.scrollWidth} px wide`] : []),
          ...(fit.innerWidth !== width || fit.zoom !== 1 ? [`shown at ${fit.innerWidth} px, zoom ${fit.zoom}`] : []),
          ...fit.beyond.map((element) => `past the edge — ${element}`),
        ]),
      ).toEqual([]);
    });

    it("gives every control room for a finger: 40 px high, on the screen, and nothing lying over it", () => {
      expect(findings(({ fit }) => fit.small.map((control) => `too small — ${control}`))).toEqual([]);
      expect(findings(({ controls }) => controls)).toEqual([]);
    });

    it("cuts no text off and squeezes no heading into a column", () => {
      expect(findings(({ cut }) => cut.map((text) => `cut off — ${text}`))).toEqual([]);
      expect(findings(({ squeezed }) => squeezed.map((text) => `squeezed — ${text}`))).toEqual([]);
    });

    it("shows on every view what the view is for — all of a metric, both sides of a comparison, labels that can be read", () => {
      expect(findings(({ purpose }) => purpose)).toEqual([]);
    });

    it("opens the navigation with a tap, lists every destination at finger size, and goes where it is told", async () => {
      const DRAWER = '[data-testid="navigation-drawer"]';
      await page.goto(`${session.baseUrl}/analysis/${full}/summary`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('[data-testid="radar-chart"] svg', { timeout: 60_000 });
      const finger = await fingers(page);
      try {
        expect(await shown(page, 'button[aria-label="Open navigation"]')).toBe(1);
        // Closed: no destination is on the screen (the sidebar of a wide screen is in the page, not shown).
        expect(await page.$(DRAWER)).toBeNull();
        expect(await shown(page, "nav a")).toBe(0);
        await tapElement(page, finger, 'button[aria-label="Open navigation"]');
        await page.waitForSelector(`${DRAWER} nav a.tap-row`, { timeout: 10_000 });
        await sleep(200);

        const drawer = await page.evaluate((query) => {
          const screen = document.documentElement.clientWidth;
          const panel = document.querySelector<HTMLElement>(`${query} nav`)!.getBoundingClientRect();
          return {
            inside: panel.left >= 0 && panel.right <= screen,
            links: [...document.querySelectorAll<HTMLElement>(`${query} nav a`)].map((link) => {
              const at = link.getBoundingClientRect();
              return {
                text: link.textContent?.trim() ?? "",
                href: link.getAttribute("href") ?? "",
                height: Math.round(at.height),
                inside: at.left >= 0 && at.right <= screen,
              };
            }),
          };
        }, DRAWER);
        expect(drawer.inside).toBe(true);
        // The workspace, the open analysis — by its name, then its eight parts — and the configuration.
        expect(drawer.links.map((link) => link.href)).toEqual([
          "/",
          "/history",
          "/compare",
          "/facegpt",
          `/analysis/${full}`,
          `/analysis/${full}`,
          `/analysis/${full}/editor`,
          `/analysis/${full}/harmony`,
          `/analysis/${full}/angularity`,
          `/analysis/${full}/dimorphism`,
          `/analysis/${full}/features`,
          `/analysis/${full}/scoring`,
          `/analysis/${full}/ai`,
          "/profiles",
          "/library",
          "/settings",
        ]);
        expect(drawer.links[4].text).toBe(LONG_NAME); // whole, on as many lines as it takes
        expect(drawer.links.filter((link) => link.height < 40 || !link.inside || !link.text)).toEqual([]);
        // Every one of them can be reached, also those below the fold of the drawer, and none is cut short.
        expect((await reach(page, `${DRAWER} nav a`)).problems).toEqual([]);
        expect(await cutText(page)).toEqual([]);

        await tapElement(page, finger, `${DRAWER} nav a[href="/history"]`);
        await page.waitForFunction(() => location.pathname === "/history", { timeout: 20_000 });
        await page.waitForSelector('[data-testid="history-row"]', { timeout: 20_000 });
        expect(await page.$(DRAWER)).toBeNull(); // and the drawer is out of the way again

        // Opened and closed without going anywhere.
        await tapElement(page, finger, 'button[aria-label="Open navigation"]');
        await page.waitForSelector(`${DRAWER} button[aria-label="Close navigation"]`, { timeout: 10_000 });
        await sleep(200);
        await tapElement(page, finger, `${DRAWER} button[aria-label="Close navigation"]`);
        await page.waitForFunction((query) => !document.querySelector(query), { timeout: 10_000 }, DRAWER);
        expect(new URL(page.url()).pathname).toBe("/history");
      } finally {
        await finger.close();
      }
    });

    it("says in the top bar whether the work is saved, and keeps search and “new analysis” within reach", async () => {
      await page.goto(`${session.baseUrl}/analysis/${full}`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('[data-testid="save-status"][data-state="saved"]', { timeout: 60_000 });
      // Below `md` the status used to be hidden altogether: a phone never said that a save had failed.
      expect(await shown(page, '[data-testid="save-status"]')).toBe(1);
      expect(
        (
          await reach(
            page,
            'header button[aria-label="Search metrics"], header a[href="/new"] button, header button[aria-label="Open navigation"]',
          )
        ).problems,
      ).toEqual([]);
      expect(
        await shown(
          page,
          'header button[aria-label="Search metrics"], header a[href="/new"] button, header button[aria-label="Open navigation"]',
        ),
      ).toBe(3);
    });

    it("opens a metric from its block with a tap: the detail fits the screen and can be closed", async () => {
      await page.goto(`${session.baseUrl}/analysis/${full}/harmony`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("[data-metric-block] > button", { timeout: 60_000 });
      const finger = await fingers(page);
      try {
        await tapElement(page, finger, "[data-metric-block] > button");
        await page.waitForSelector('[role="dialog"]', { timeout: 10_000 });
        await sleep(400);
        const fit = await pageFit(page);
        expect({ width: fit.scrollWidth, zoom: fit.zoom, beyond: fit.beyond }).toEqual({ width, zoom: 1, beyond: [] });
        const dialog = await box(page, '[role="dialog"]');
        expect(dialog!.left).toBeGreaterThanOrEqual(0);
        expect(dialog!.right).toBeLessThanOrEqual(width + 0.5);
        expect((await reach(page, '[role="dialog"] button', { limit: 30 })).problems).toEqual([]);
        expect(await cutText(page)).toEqual([]);
        await tapElement(page, finger, '[role="dialog"] button[aria-label^="Close"]');
        await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 10_000 });
      } finally {
        await finger.close();
      }
    });

    it("imports photographs: each one is listed with its role, the role can be changed, and “Create analysis” is within reach", async () => {
      const { front, threeQuarter } = session.renders;
      const staged = await stageImages(page, session.baseUrl, [front.file, threeQuarter.file]);
      expect(staged).toHaveLength(2);
      await sleep(300);
      const fit = await pageFit(page);
      expect({ width: fit.scrollWidth, zoom: fit.zoom, beyond: fit.beyond, small: fit.small }).toEqual({
        width,
        zoom: 1,
        beyond: [],
        small: [],
      });
      expect((await reach(page, CONTROLS, { limit: 80 })).problems).toEqual([]);
      expect(await cutText(page)).toEqual([]);
      // The three roles of each photograph are all on the screen, not cut off at its edge.
      const roles = await page.evaluate(() => {
        const screen = document.documentElement.clientWidth;
        return [...document.querySelectorAll<HTMLElement>('[data-testid="staged-image"]')].map(
          (row) =>
            [...row.querySelectorAll<HTMLElement>("button")].filter((button) => {
              const at = button.getBoundingClientRect();
              return (
                /front|side|three/i.test(button.textContent ?? "") && at.width > 0 && at.left >= 0 && at.right <= screen
              );
            }).length,
        );
      });
      expect(roles).toEqual([3, 3]);

      const finger = await fingers(page);
      try {
        // Changing a role with a finger changes it.
        const before = await page.$eval(
          '[data-testid="staged-image"]:nth-of-type(2)',
          (row) => (row as HTMLElement).dataset.role,
        );
        const wanted = before === "threeQuarter" ? "Side" : "Three";
        await page.evaluate((label) => {
          const row = document.querySelectorAll<HTMLElement>('[data-testid="staged-image"]')[1];
          const button = [...row.querySelectorAll<HTMLElement>("button")].find((candidate) =>
            (candidate.textContent ?? "").trim().startsWith(label),
          );
          document
            .querySelectorAll("[data-e2e-target]")
            .forEach((element) => element.removeAttribute("data-e2e-target"));
          button?.setAttribute("data-e2e-target", "1");
        }, wanted);
        await tapElement(page, finger, '[data-e2e-target="1"]');
        await page.waitForFunction(
          (was) => document.querySelectorAll<HTMLElement>('[data-testid="staged-image"]')[1]?.dataset.role !== was,
          { timeout: 10_000 },
          before,
        );
        const create = await reach(page, await buttonNamed(page, "Create analysis"));
        expect(create).toEqual({ found: 1, problems: [] });
      } finally {
        await finger.close();
      }
    });

    it("keeps the saved conversations within reach: folded above the chat, opened with a tap, deleted with a button that can be seen", async () => {
      const FOLD = '[data-testid="conversations-fold"]';
      const ROW = `${FOLD} [data-testid="conversation"]`;
      const title = "What does the lower third say about the chin, and how sure is that?";
      const answer = "The lower third is 39.8 % of the face height.";
      await page.goto(`${session.baseUrl}/facegpt`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector(FOLD, { timeout: 60_000 });
      // A conversation can only come from a model; the harness has none, so one is put into the store.
      const at = Date.now();
      await clearStoredChats(page);
      await storeChat(page, {
        id: `chat-phone-${width}`,
        title,
        createdAt: at,
        updatedAt: at,
        analysisId: full,
        provider: null,
        model: null,
        messages: [
          { id: "m1", role: "user", content: title, at },
          { id: "m2", role: "assistant", content: answer, at: at + 1 },
        ],
      });
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForFunction(
        (query) => /1 saved/.test(document.querySelector(query)?.textContent ?? ""),
        { timeout: 60_000 },
        `${FOLD} summary`,
      );
      const isOpen = () => page.$eval(FOLD, (fold) => (fold as HTMLDetailsElement).open);
      const finger = await fingers(page);
      try {
        // Folded, the list is one line that says how many there are; nothing of the list is drawn.
        expect(await isOpen()).toBe(false);
        expect((await reach(page, ROW, { hit: false })).found).toBe(0);
        expect(await reach(page, `${FOLD} summary`)).toEqual({ found: 1, problems: [] });
        await tapElement(page, finger, `${FOLD} summary`);
        await page.waitForFunction(
          (query) => (document.querySelector(query) as HTMLDetailsElement).open,
          { timeout: 10_000 },
          FOLD,
        );
        await sleep(150);

        // The title in full, and the button that deletes the conversation drawn — it used to appear
        // only under a mouse, in a column that a phone was not shown at all.
        expect(await reach(page, `${ROW}, ${ROW} button`)).toEqual({ found: 3, problems: [] });
        expect(await page.$eval(`${ROW} button`, (button) => button.textContent)).toContain(title);
        const fit = await pageFit(page);
        expect({ width: fit.scrollWidth, zoom: fit.zoom, beyond: fit.beyond, small: fit.small }).toEqual({
          width,
          zoom: 1,
          beyond: [],
          small: [],
        });

        // A tap opens the conversation and folds the list away: the conversation is what is on the screen.
        await tapElement(page, finger, `${ROW} button:not([aria-label])`);
        await page.waitForFunction((text) => document.body.innerText.includes(text), { timeout: 10_000 }, answer);
        expect(await isOpen()).toBe(false);

        // Deleted with its button: gone from the list and from the store.
        await tapElement(page, finger, `${FOLD} summary`);
        await page.waitForFunction(
          (query) => (document.querySelector(query) as HTMLDetailsElement).open,
          { timeout: 10_000 },
          FOLD,
        );
        await sleep(150);
        await tapElement(page, finger, `${ROW} button[aria-label="Delete conversation"]`);
        await page.waitForFunction((query) => !document.querySelector(query), { timeout: 10_000 }, ROW);
        await page.waitForFunction(
          (query) => /0 saved/.test(document.querySelector(query)?.textContent ?? ""),
          { timeout: 10_000 },
          `${FOLD} summary`,
        );
        expect((await storedChats(page)).map((chat) => chat.id)).toEqual([]);
        expect(await page.evaluate((text) => document.body.innerText.includes(text), answer)).toBe(false);
      } finally {
        await finger.close();
      }
    });

    // ---------------------------------------------------------------- the editor under a finger

    describe("the landmark editor under a finger", () => {
      let finger: Awaited<ReturnType<typeof fingers>>;
      /** The canvas, in the window, once it has been scrolled to. */
      let canvas: { left: number; top: number; right: number; bottom: number; width: number; height: number };

      const stored = async (id: string): Promise<At> => {
        const analysis = await storedAnalysis(page, other);
        const point = analysis!.landmarks.front[id];
        return { x: point.x, y: point.y };
      };
      /** Landmarks whose marker is on the canvas with room around it for a gesture. */
      const within = (points: LandmarkOnScreen[], margin = 30) =>
        points.filter(
          (point) =>
            point.screenX > canvas.left + margin &&
            point.screenX < canvas.right - margin &&
            point.screenY > canvas.top + margin &&
            point.screenY < canvas.bottom - margin,
        );
      const chooseToolByTap = async (name: "Select" | "Add point" | "Delete point", tool: string) => {
        await tapElement(page, finger, await buttonNamed(page, name));
        await page.waitForFunction(
          (wanted) => document.querySelector<HTMLElement>('[data-testid="landmark-editor"]')?.dataset.tool === wanted,
          { timeout: 10_000 },
          tool,
        );
        canvas = await canvasInView(page);
      };

      beforeAll(async () => {
        await openEditor(page, session.baseUrl, other, "front");
        await waitForLandmarks(page, 30);
        await waitForPhotographShown(page);
        await waitForSaved(page);
        finger = await fingers(page);
        canvas = await canvasInView(page);
      }, 120_000);
      afterAll(() => finger?.close());
      // Each test starts with the canvas in the middle of the screen, wherever the one before it left the page.
      beforeEach(async () => {
        canvas = await canvasInView(page);
      });

      it("takes a tap for the nearest landmark within reach of a fingertip, and for nothing when none is", async () => {
        const points = await landmarks(page);
        const before = await drawnPositions(page);

        // Beside a landmark, on the side away from its neighbours: 10 px from it, outside the 7 px marker.
        const candidates = within(points).map((point) => {
          const others = points.filter((candidate) => candidate.id !== point.id);
          const nearest = others.reduce((best, candidate) =>
            distance(onScreen(candidate), onScreen(point)) < distance(onScreen(best), onScreen(point))
              ? candidate
              : best,
          );
          const gap = distance(onScreen(nearest), onScreen(point));
          const away = {
            x: (point.screenX - nearest.screenX) / (gap || 1),
            y: (point.screenY - nearest.screenY) / (gap || 1),
          };
          return { point, at: { x: point.screenX + away.x * 10, y: point.screenY + away.y * 10 } };
        });
        const beside = candidates.find(
          ({ point, at }) => nearestTo(points, at) === point.id && at.x > canvas.left + 12 && at.x < canvas.right - 12,
        );
        expect(beside, "a landmark with room beside it").toBeDefined();
        await finger.tap(beside!.at);
        expect((await selectedLandmark(page))?.id).toBe(beside!.point.id);

        // Between two landmarks that a fingertip covers both of: the nearer one, each way.
        const pair = within(points, 12)
          .flatMap((first) =>
            points
              .filter((second) => second.id > first.id)
              .map((second) => ({ first, second, gap: distance(onScreen(first), onScreen(second)) })),
          )
          .filter(({ gap }) => gap >= 6 && gap <= 20)
          .sort((one, two) => two.gap - one.gap)[0];
        expect(pair, "two landmarks closer together than a fingertip is wide").toBeDefined();
        for (const [near, far] of [
          [pair.first, pair.second],
          [pair.second, pair.first],
        ]) {
          const at = {
            x: near.screenX + (far.screenX - near.screenX) * 0.3,
            y: near.screenY + (far.screenY - near.screenY) * 0.3,
          };
          const expected = nearestTo(points, at);
          await finger.tap(at);
          expect(
            (await selectedLandmark(page))?.id,
            `a tap ${distance(at, onScreen(near)).toFixed(1)} px from ${near.id} and ${distance(at, onScreen(far)).toFixed(1)} px from ${far.id}`,
          ).toBe(expected);
        }

        // Out of reach of every landmark: the photograph, which lets go of the selection.
        const corners: At[] = [
          { x: canvas.left + 16, y: canvas.top + 16 },
          { x: canvas.right - 16, y: canvas.top + 16 },
          { x: canvas.left + 16, y: canvas.bottom - 16 },
          { x: canvas.right - 16, y: canvas.bottom - 16 },
        ];
        const empty = corners.find((corner) => nearestTo(points, corner, 30) === null);
        expect(empty, "a corner of the canvas with no landmark near it").toBeDefined();
        await finger.tap(empty!);
        expect(await selectedLandmark(page)).toBeNull();

        // None of it moved anything or left a step to undo.
        expect(await drawnPositions(page)).toEqual(before);
        expect(await saveState(page)).toBe("saved");
      });

      it("moves the view, not a landmark, when a drag starts on a landmark that is not selected — and the page stays where it is", async () => {
        const points = within(await landmarks(page), 40);
        const [selected, grabbed] = [points[0], points[points.length - 1]];
        await finger.tap(onScreen(selected));
        expect((await selectedLandmark(page))?.id).toBe(selected.id);
        const before = await drawnPositions(page);
        const steps = await history(page);
        const pageBefore = await pagePosition(page);

        await finger.drag(onScreen(grabbed), 22, 17);
        const after = await landmark(page, grabbed.id);
        // The photograph went with the finger…
        expect(after.screenX - grabbed.screenX).toBeCloseTo(22, 0);
        expect(after.screenY - grabbed.screenY).toBeCloseTo(17, 0);
        // …and no landmark went anywhere on it.
        expect(await drawnPositions(page)).toEqual(before);
        expect(await history(page)).toEqual(steps);
        expect((await selectedLandmark(page))?.id).toBe(selected.id);
        // The canvas takes the gesture: the page has not scrolled or zoomed under it.
        expect(await pagePosition(page)).toEqual(pageBefore);

        // The same drag outside the canvas does scroll the page — so the line above is not a
        // harness that cannot scroll.
        const outside = { x: width / 2, y: canvas.bottom + (PHONE_HEIGHTS[width] - canvas.bottom) / 2 };
        await finger.drag(outside, 0, -60);
        await sleep(300);
        expect((await pagePosition(page)).y).toBeGreaterThan(pageBefore.y + 20);
        canvas = await canvasInView(page);
        // Back to the view as it was, with the button made for it.
        await tapElement(page, finger, await buttonNamed(page, "Reset view"));
        canvas = await canvasInView(page);
        expect(await zoomShown(page)).toBe(100);
      });

      it("moves the selected landmark with the finger — by the finger's travel, to where it is put, and stores it", async () => {
        const points = within(await landmarks(page), 48);
        const target = points.find((point) => point.id === "menton") ?? points[0];
        await finger.tap(onScreen(target));
        expect((await selectedLandmark(page))?.id).toBe(target.id);
        const before = await drawnPositions(page);
        const scale = await canvasScale(page);
        const pageBefore = await pagePosition(page);

        // The finger comes down 9 px beside the marker — nobody hits 7 px — and travels 23 right, 19 up.
        const from = { x: target.screenX + 6, y: target.screenY + 7 };
        await finger.drag(from, 23, -19);
        const moved = await landmark(page, target.id);
        // No pull towards the symmetry axis or a neighbour's line: a finger has no Alt key to hold.
        expect(moved.x - before[target.id].x).toBeCloseTo(23 / scale, 0);
        expect(moved.y - before[target.id].y).toBeCloseTo(-19 / scale, 0);
        // The landmark kept its distance from the finger instead of jumping under it.
        expect(moved.screenX - target.screenX).toBeCloseTo(23, 0);
        expect(moved.screenY - target.screenY).toBeCloseTo(-19, 0);
        expect(moved.source).toBe("adjusted");
        // Nothing else moved; the view did not move; the page did not scroll or zoom.
        const after = await drawnPositions(page);
        expect(Object.keys(after).filter((id) => after[id].x !== before[id].x || after[id].y !== before[id].y)).toEqual(
          [target.id],
        );
        expect(await zoomShown(page)).toBe(100);
        expect(await pagePosition(page)).toEqual(pageBefore);

        await waitForSaved(page);
        const kept = await stored(target.id);
        expect(kept.x).toBeCloseTo(moved.x, 3);
        expect(kept.y).toBeCloseTo(moved.y, 3);
        // Storing the change did not shift the canvas under the finger either (the toolbar above it
        // used to gain or lose a row when "1 min ago" turned into "just now").
        const canvasAfter = await box(page, CANVAS);
        expect({ top: Math.round(canvasAfter!.top), left: Math.round(canvasAfter!.left) }).toEqual({
          top: Math.round(canvas.top),
          left: Math.round(canvas.left),
        });

        // Undo is a button a finger reaches: the landmark is back where it was, in the store as well.
        expect((await history(page)).canUndo).toBe(true);
        await tapElement(page, finger, await buttonNamed(page, "Undo"));
        await page.waitForFunction(
          (id, x) =>
            Math.abs(Number(document.querySelector<SVGGElement>(`[data-point-id="${id}"]`)?.dataset.x) - x) < 0.01,
          { timeout: 10_000 },
          target.id,
          before[target.id].x,
        );
        await waitForSaved(page);
        expect(await stored(target.id)).toEqual(before[target.id]);
        // One step to take back, and it has been: the taps and the pan before it left nothing to undo.
        expect(await history(page)).toEqual({ canUndo: false, canRedo: true });
        canvas = await canvasInView(page);
      });

      it("commits nothing when the system takes the gesture away in the middle of a move", async () => {
        const target = await landmark(page, (await selectedLandmark(page))!.id);
        const before = await drawnPositions(page);
        const kept = await stored(target.id);

        await finger.drag(onScreen(target), 26, 21, { cancel: true });
        await sleep(200);
        expect(await drawnPositions(page)).toEqual(before);
        const back = await landmark(page, target.id);
        expect(back.screenX).toBeCloseTo(target.screenX, 0);
        expect(back.screenY).toBeCloseTo(target.screenY, 0);

        // Before, the move stayed "in progress" and the next touch anywhere committed it.
        await finger.tap({ x: canvas.left + 14, y: canvas.top + 14 });
        await sleep(600);
        expect(await drawnPositions(page)).toEqual(before);
        expect(await stored(target.id)).toEqual(kept);
        expect(await saveState(page)).toBe("saved");
      });

      it("zooms with two fingers around the point between them — the view only, never the page or a landmark", async () => {
        const before = await drawnPositions(page);
        const points = within(await landmarks(page), 30);
        const pageBefore = await pagePosition(page);
        const centre = { x: canvas.left + canvas.width / 2, y: canvas.top + canvas.height / 2 };
        const watched = points.reduce((best, point) =>
          distance(onScreen(point), centre) < distance(onScreen(best), centre) ? point : best,
        );

        // 60 px apart, opened to 120 px: twice the size.
        await finger.pinch(
          { x: centre.x - 30, y: centre.y },
          { x: centre.x + 30, y: centre.y },
          { x: centre.x - 60, y: centre.y },
          { x: centre.x + 60, y: centre.y },
        );
        expect(await zoomShown(page)).toBe(200);
        const zoomed = await landmark(page, watched.id);
        // What was between the fingers is still there; everything else is twice as far from it.
        expect(zoomed.screenX - centre.x).toBeCloseTo((watched.screenX - centre.x) * 2, 0);
        expect(zoomed.screenY - centre.y).toBeCloseTo((watched.screenY - centre.y) * 2, 0);
        expect(await drawnPositions(page)).toEqual(before);
        expect(await pagePosition(page)).toEqual(pageBefore); // the browser did not zoom or scroll the page itself

        // Closed again to the distance they started at.
        await finger.pinch(
          { x: centre.x - 60, y: centre.y },
          { x: centre.x + 60, y: centre.y },
          { x: centre.x - 30, y: centre.y },
          { x: centre.x + 30, y: centre.y },
        );
        expect(await zoomShown(page)).toBe(100);
        expect(await drawnPositions(page)).toEqual(before);
        expect(await saveState(page)).toBe("saved");
      });

      it("removes the landmark that is tapped with the delete tool, and places it again exactly under the finger — next to its neighbours", async () => {
        const points = within(await landmarks(page), 30);
        // A landmark with a neighbour within reach of a fingertip: the placing tap must not select that neighbour instead.
        const crowded = points.filter(
          (point) =>
            point.id !== "menton" &&
            points.some(
              (candidate) => candidate.id !== point.id && distance(onScreen(candidate), onScreen(point)) < 18,
            ),
        );
        // …and, of those, one whose description is longer than the 110 characters a wide screen shows of it.
        const target = crowded.find((point) => (LANDMARK_BY_ID[point.id]?.description.length ?? 0) > 110);
        expect(
          target,
          "a landmark with a neighbour closer than a fingertip and a description of more than 110 characters",
        ).toBeDefined();
        const id = target!.id;
        const was = { x: target!.x, y: target!.y };
        const total = (await landmarks(page)).length;

        await chooseToolByTap("Delete point", "delete");
        await finger.tap(onScreen(await landmark(page, id)));
        await page.waitForFunction(
          (pointId) => !document.querySelector(`[data-point-id="${pointId}"]`),
          { timeout: 10_000 },
          id,
        );
        expect((await landmarks(page)).length).toBe(total - 1); // that one, and only that one
        await chooseToolByTap("Select", "select");

        // The list under the canvas says it was removed, and offers to place it by hand.
        const ROW = `[data-testid="landmark-row"][data-landmark-id="${id}"]`;
        expect(await page.$eval(ROW, (row) => (row as HTMLElement).dataset.state)).toBe("removed");
        await tapElement(page, finger, ROW);
        await page.waitForSelector(`[data-testid="removed-landmark"][data-landmark-id="${id}"]`, { timeout: 10_000 });
        expect((await reach(page, '[data-testid="removed-landmark"] button')).problems).toEqual([]);
        await tapElement(page, finger, '[data-testid="place-landmark"]');
        await page.waitForSelector(`[data-testid="guided-placement"][data-landmark-id="${id}"]`, { timeout: 10_000 });
        expect((await guidedPlacement(page))?.id).toBe(id);

        // The banner says which landmark, and where it is — the whole description (on a wide screen it
        // is one line, cut after 110 characters), on the screen, with a button to stop that a finger can press.
        const description = LANDMARK_BY_ID[id].description;
        expect(
          await page.$eval('[data-testid="guided-placement-description"]', (element) => element.textContent?.trim()),
        ).toBe(description);
        expect(
          await reach(page, '[data-testid="guided-placement-description"], [data-testid="guided-placement"] button'),
        ).toEqual({ found: 2, problems: [] });
        const placing = await pageFit(page);
        expect({
          width: placing.scrollWidth,
          zoom: placing.zoom,
          beyond: placing.beyond,
          small: placing.small,
        }).toEqual({ width, zoom: 1, beyond: [], small: [] });

        // What to place is said in a line above the photograph as well, not in a note lying on it.
        canvas = await canvasInView(page);
        const hint = await box(page, '[data-testid="canvas-hint"]');
        expect(hint, "the hint that says what to place").not.toBeNull();
        expect(hint!.bottom).toBeLessThanOrEqual(canvas.top + 0.5);

        // Where it was: a spot within reach of its neighbour, which a tap with the select tool would have selected.
        const spot = await page.$eval(
          '[data-testid="image-overlay"]',
          (svg, at) => {
            const overlay = svg as SVGSVGElement;
            const point = overlay.createSVGPoint();
            point.x = at.x;
            point.y = at.y;
            const mapped = point.matrixTransform(overlay.getScreenCTM()!);
            return { x: mapped.x, y: mapped.y };
          },
          was,
        );
        expect(nearestTo(await landmarks(page), spot)).not.toBeNull();
        await finger.tap(spot);
        await page.waitForFunction(
          (pointId) => !!document.querySelector(`[data-point-id="${pointId}"]`),
          { timeout: 10_000 },
          id,
        );
        const placed = await landmark(page, id);
        const scale = await canvasScale(page);
        expect(Math.abs(placed.x - was.x) * scale).toBeLessThan(1.5);
        expect(Math.abs(placed.y - was.y) * scale).toBeLessThan(1.5);
        expect(placed.source).toBe("manual");
        expect((await landmarks(page)).length).toBe(total);
        await page.waitForFunction(() => !document.querySelector('[data-testid="guided-placement"]'), {
          timeout: 10_000,
        });
        await waitForSaved(page);
        expect(await stored(id)).toEqual({ x: placed.x, y: placed.y });
        await chooseToolByTap("Select", "select");
      });

      it("adds a landmark of the user's own with a tap right beside an existing one, names it in a dialog that fits, and takes it away again", async () => {
        await chooseToolByTap("Add point", "add");
        const all = await landmarks(page);
        const known = new Set(all.map((point) => point.id));
        const scale = await canvasScale(page);
        // A spot 10 px from a landmark and on no marker (a marker is about 7 px wide, the selected one
        // about 11): with any other tool a tap there is a tap on that landmark.
        let spot: At | null = null;
        let neighbour: LandmarkOnScreen | null = null;
        for (const point of within(all, 40)) {
          for (const angle of [0, 45, 90, 135, 180, 225, 270, 315]) {
            const at = {
              x: point.screenX + 10 * Math.cos((angle * Math.PI) / 180),
              y: point.screenY + 10 * Math.sin((angle * Math.PI) / 180),
            };
            if (all.every((other) => distance(onScreen(other), at) >= 9.5)) {
              spot = at;
              neighbour = point;
              break;
            }
          }
          if (spot) break;
        }
        expect(spot, "a spot beside a landmark that is on no marker").not.toBeNull();
        expect(nearestTo(all, spot!)).toBe(neighbour!.id);

        // On a marker the tool does what a click with a mouse does there: it selects the landmark, and asks for no name.
        await finger.tap(onScreen(neighbour!));
        await sleep(300);
        expect((await selectedLandmark(page))?.id).toBe(neighbour!.id);
        expect(await page.$('input[placeholder="Landmark name"]')).toBeNull();
        expect((await landmarks(page)).length).toBe(all.length);

        // Beside it, the tap is the place of a new landmark — not a tap on the neighbour.
        const fresh = await landmark(page, neighbour!.id);
        await finger.tap(spot!);
        const field = await page.waitForSelector('input[placeholder="Landmark name"]', { timeout: 10_000 });
        // The dialog stays until it is answered. The click a browser adds after a touch used to go to
        // the dialog the tap had just opened: it closed it, or pressed one of its buttons.
        await sleep(700);
        expect(await page.$('input[placeholder="Landmark name"]'), "the dialog that asks for the name").not.toBeNull();
        expect((await landmarks(page)).length).toBe(all.length);
        const fit = await pageFit(page);
        expect({ width: fit.scrollWidth, zoom: fit.zoom, beyond: fit.beyond, small: fit.small }).toEqual({
          width,
          zoom: 1,
          beyond: [],
          small: [],
        });
        expect((await reach(page, '[role="dialog"] button, [role="dialog"] input')).problems).toEqual([]);
        await field!.type("Scar");
        await tapElement(page, finger, await buttonNamed(page, "Add landmark"));
        await page.waitForFunction(
          (count) => document.querySelectorAll("[data-point-id]").length === count + 1,
          { timeout: 10_000 },
          all.length,
        );
        const added = (await landmarks(page)).find((point) => !known.has(point.id));
        expect(added, "the new landmark").toBeDefined();
        // Under the finger — and the neighbour is where it was.
        canvas = await canvasInView(page);
        const placed = await landmark(page, added!.id);
        const besideNow = await landmark(page, neighbour!.id);
        expect((placed.x - besideNow.x) * scale).toBeCloseTo(spot!.x - fresh.screenX, 0);
        expect((placed.y - besideNow.y) * scale).toBeCloseTo(spot!.y - fresh.screenY, 0);
        expect({ x: besideNow.x, y: besideNow.y }).toEqual({ x: fresh.x, y: fresh.y });
        await waitForSaved(page);

        // Taken away with the delete tool: of two markers 10 px apart, the one that is tapped.
        await chooseToolByTap("Delete point", "delete");
        await finger.tap(onScreen(await landmark(page, added!.id)));
        await page.waitForFunction(
          (pointId) => !document.querySelector(`[data-point-id="${pointId}"]`),
          { timeout: 10_000 },
          added!.id,
        );
        expect((await landmarks(page)).map((point) => point.id).sort()).toEqual([...known].sort());
        await chooseToolByTap("Select", "select");
        await waitForSaved(page);
      });

      it("says above the photograph what a finger does with the tool in hand, and names the field that focuses a metric", async () => {
        const HINT = '[data-testid="canvas-touch-hint"]';
        await chooseToolByTap("Select", "select");
        const hint = await box(page, HINT);
        expect(hint, "the hint for a finger").not.toBeNull();
        expect(await page.$eval(HINT, (element) => element.textContent)).toMatch(
          /Tap a landmark to select it, then drag it\..*two fingers zoom/,
        );
        // A line above the photograph — none of it on the photograph or past the edge of the screen.
        expect(hint!.bottom).toBeLessThanOrEqual(canvas.top + 0.5);
        expect(hint!.left).toBeGreaterThanOrEqual(0);
        expect(hint!.right).toBeLessThanOrEqual(width);
        expect((await reach(page, HINT, { hit: false })).problems).toEqual([]);

        await chooseToolByTap("Delete point", "delete");
        expect(await page.$eval(HINT, (element) => element.textContent)).toMatch(/Tap a landmark to remove it/);
        // With a task in hand, the task is what the line says: one line, not two.
        await chooseToolByTap("Add point", "add");
        expect(await shown(page, HINT)).toBe(0);
        expect(await page.$eval('[data-testid="canvas-hint"]', (element) => element.textContent)).toMatch(
          /place a custom landmark/,
        );
        await chooseToolByTap("Select", "select");

        // The field beside the layers says what it chooses ("None" — of what?).
        const label = await box(page, '[data-testid="metric-focus-label"]');
        expect(label, "the label of the metric focus field").not.toBeNull();
        expect(label!.left).toBeGreaterThanOrEqual(0);
        expect(label!.right).toBeLessThanOrEqual(width);
        const field = await box(page, 'select[aria-label="Focus a metric construction"]');
        expect(field, "the metric focus field").not.toBeNull();
        expect(Math.abs((label!.top + label!.bottom) / 2 - (field!.top + field!.bottom) / 2)).toBeLessThan(
          field!.height / 2,
        ); // on the field's row
      });

      it("measures a distance with two taps, lists it with its buttons in sight, and deletes it with a tap", async () => {
        const ROW = '[data-testid="measurement-row"]';

        // The tools are in the panel under the canvas; the button in the toolbar opens it.
        await tapElement(page, finger, await buttonNamed(page, "Measure"));
        await page.waitForSelector('[data-measure-tool="distance"]', { timeout: 10_000 });
        // This analysis is used at every width: nothing has been measured in it yet.
        expect(await page.$$eval(ROW, (rows) => rows.length)).toBe(0);
        expect((await reach(page, "[data-measure-tool]")).problems).toEqual([]);
        await tapElement(page, finger, '[data-measure-tool="distance"]');
        await page.waitForFunction(
          () => document.querySelector<HTMLElement>('[data-testid="landmark-editor"]')?.dataset.tool === "distance",
          { timeout: 10_000 },
        );

        // Back at the photograph, the line above it says what to do.
        canvas = await canvasInView(page);
        expect(await page.$eval('[data-testid="canvas-hint"]', (element) => element.textContent)).toMatch(
          /Distance: pick 2 landmarks/,
        );
        const before = await drawnPositions(page);
        const points = within(await landmarks(page), 30);
        const first = points.find((point) => point.id === "menton") ?? points[0];
        const second = points.reduce((best, point) =>
          distance(onScreen(point), onScreen(first)) > distance(onScreen(best), onScreen(first)) ? point : best,
        );
        // Each tap lands 9 px beside its landmark, as a finger does, and is still that landmark's.
        const beside = (point: LandmarkOnScreen): At => ({ x: point.screenX + 6, y: point.screenY + 7 });
        expect(nearestTo(await landmarks(page), beside(first))).toBe(first.id);
        await finger.tap(beside(first));
        await page.waitForFunction(
          () => /1 of 2 picked/.test(document.querySelector('[data-testid="canvas-hint"]')?.textContent ?? ""),
          { timeout: 10_000 },
        );
        const again = await landmark(page, second.id);
        expect(nearestTo(await landmarks(page), beside(again))).toBe(second.id);
        await finger.tap(beside(again));
        await page.waitForSelector(ROW, { timeout: 10_000 });
        // Picking is not editing: no landmark moved, none was selected for a move.
        expect(await drawnPositions(page)).toEqual(before);
        // The notification says what was made; it lies over the lower edge, where the list is, and is closed with its button.
        expect(await page.$eval('[data-testid="toasts"]', (toasts) => toasts.textContent)).toContain(
          "Measurement created",
        );
        expect(await dismissNotifications(page, finger)).toBeGreaterThanOrEqual(1);

        // The measurement is in the list: its name whole, its value, and both of its buttons drawn
        // (they used to appear only under a mouse) and large enough for a finger.
        const row = await page.$eval(ROW, (element) => ({
          name: element.querySelector('[data-part="name"]')?.textContent?.trim() ?? "",
          text: (element.textContent ?? "").replace(/\s+/g, " ").trim(),
          buttons: [...element.querySelectorAll("button")].map((button) => button.getAttribute("aria-label") ?? ""),
        }));
        expect(row.name.split(" → ")).toHaveLength(2);
        expect(row.text).toMatch(/\d/);
        expect(row.buttons).toEqual(["Hide measurement on image", "Delete measurement"]);
        expect((await reach(page, `${ROW} button, ${ROW} [data-part="name"]`)).problems).toEqual([]);
        const sizes = await page.$$eval(`${ROW} button`, (buttons) =>
          buttons.map((button) => ({
            width: Math.round(button.getBoundingClientRect().width),
            height: Math.round(button.getBoundingClientRect().height),
          })),
        );
        for (const size of sizes) {
          expect(size.width).toBeGreaterThanOrEqual(40);
          expect(size.height).toBeGreaterThanOrEqual(40);
        }
        const fit = await pageFit(page);
        expect({ width: fit.scrollWidth, zoom: fit.zoom, beyond: fit.beyond }).toEqual({ width, zoom: 1, beyond: [] });

        // Hidden and shown again by a tap on the first; gone by a tap on the second.
        await tapElement(page, finger, `${ROW} button[aria-label="Hide measurement on image"]`);
        await page.waitForSelector(`${ROW} button[aria-label="Show measurement on image"]`, { timeout: 10_000 });
        expect(await shown(page, ROW)).toBe(1);
        await tapElement(page, finger, `${ROW} button[aria-label="Show measurement on image"]`);
        await page.waitForSelector(`${ROW} button[aria-label="Hide measurement on image"]`, { timeout: 10_000 });
        await tapElement(page, finger, `${ROW} button[aria-label="Delete measurement"]`);
        await page.waitForFunction((query) => !document.querySelector(query), { timeout: 10_000 }, ROW);
        expect(await drawnPositions(page)).toEqual(before);

        await tapElement(page, finger, '[data-panel-tab="landmarks"]');
        await chooseToolByTap("Select", "select");
        await waitForSaved(page);
      });
    });
  });

  /**
   * The widths above a phone. The phone work must not cost them anything: a rule written for 320 px
   * can push something off a 1024 px screen — it did, once: the save status in the top bar was told
   * to keep its width, and between 768 and about 1100 px that put "New analysis" past the edge.
   * Checked with a mouse, not a finger: no minimum sizes here, only that every page fits.
   */
  describe.each(WIDER_WIDTHS.map((width) => ({ width })))("wider than a phone: $width px", ({ width }) => {
    const found = new Map<string, PageFit>();

    beforeAll(async () => {
      await page.setViewport({ width, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false });
      for (const place of places(full)) {
        await page.goto(`${session.baseUrl}${place.path}`, { waitUntil: "domcontentloaded" });
        await page.waitForSelector(place.ready, { timeout: 60_000 });
        await sleep(place.name === "editor" ? 1200 : 500);
        found.set(place.name, await pageFit(page));
      }
    }, 300_000);

    it("lays every page out no wider than the screen, with nothing reaching past its edge", () => {
      expect(found.size).toBe(17);
      expect(
        [...found.entries()].flatMap(([name, fit]) => [
          ...(fit.clientWidth !== width ? [`${name}: laid out at ${fit.clientWidth} px`] : []),
          ...(fit.scrollWidth > width ? [`${name}: ${fit.scrollWidth} px wide`] : []),
          ...fit.beyond.map((element) => `${name}: past the edge — ${element}`),
        ]),
      ).toEqual([]);
    });
  });
});

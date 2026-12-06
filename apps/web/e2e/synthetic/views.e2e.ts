/**
 * Every screen of the app, on a phone and on a desktop: fits the screen, and passes the basic
 * accessibility checks that a browser can make on its own (names, labels, one h1, no duplicate ids).
 *
 * This replaces the older, much longer responsive suite, which was written for the UI before the
 * rebuild (old menus, pages that no longer exist). Routes that only redirect are not listed.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "puppeteer-core";
import { keepEvidenceOnFailure, openSession, type Session, type Tab } from "../support/context";
import {
  PHONE_WIDTHS,
  asDesktop,
  asPhone,
  createAnalysis,
  pageFit,
  sleep,
  stageImages,
  waitForDetection,
  waitForLandmarks,
} from "../support/app";

const places = (id: string): { name: string; path: string; ready: string }[] => [
  { name: "dashboard", path: "/", ready: "main" },
  { name: "new", path: "/new", ready: 'input[type="file"]' },
  { name: "results", path: `/analysis/${id}`, ready: "main" },
  { name: "summary", path: `/analysis/${id}/summary`, ready: "main" },
  { name: "editor", path: `/analysis/${id}/editor?view=front`, ready: '[data-point-id="menton"]' },
  { name: "features", path: `/analysis/${id}/features`, ready: "main" },
  { name: "scoring", path: `/analysis/${id}/scoring`, ready: "[data-pillar]" },
  { name: "ai", path: `/analysis/${id}/ai`, ready: "main" },
  { name: "report", path: `/analysis/${id}/report`, ready: "main" },
  { name: "history", path: "/history", ready: "main" },
  { name: "compare", path: "/compare", ready: "main" },
  { name: "profiles", path: "/profiles", ready: "main" },
  { name: "library", path: "/library", ready: "main" },
  { name: "rate", path: "/rate", ready: "main" },
  { name: "account", path: "/account", ready: "main" },
  { name: "settings", path: "/settings", ready: "main" },
  { name: "facegpt", path: "/facegpt", ready: "main" },
  { name: "not-found", path: "/no-such-page", ready: "main" },
];

/** What a browser can tell about names and labels without a screen reader. */
const basicAccessibility = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const problems: string[] = [];
    const visible = (element: Element) =>
      (element as HTMLElement).checkVisibility?.() !== false && element.getClientRects().length > 0;
    const label = (element: Element) =>
      `${element.tagName.toLowerCase()}.${(element.getAttribute("class") ?? "").split(/\s+/).slice(0, 3).join(".")}`;
    const nameOf = (element: Element): string => {
      const aria = element.getAttribute("aria-label")?.trim();
      if (aria) return aria;
      const by = element.getAttribute("aria-labelledby");
      if (by && by.split(/\s+/).some((id) => document.getElementById(id)?.textContent?.trim())) return "labelled";
      if (element.getAttribute("title")?.trim()) return "title";
      if (
        element instanceof HTMLInputElement ||
        element instanceof HTMLSelectElement ||
        element instanceof HTMLTextAreaElement
      ) {
        if (element.labels && element.labels.length > 0 && [...element.labels].some((l) => l.textContent?.trim()))
          return "label";
      }
      // The options of a select are not its name.
      if (
        element instanceof HTMLSelectElement ||
        element instanceof HTMLTextAreaElement ||
        element instanceof HTMLInputElement
      )
        return "";
      const text = (element.textContent ?? "").trim();
      if (text) return text;
      const img = element.querySelector("img[alt]:not([alt=''])");
      return img ? "img" : "";
    };
    for (const element of document.querySelectorAll(
      'button, a[href], [role="button"], [role="switch"], [role="tab"]',
    )) {
      if (visible(element) && !nameOf(element)) problems.push(`no name: ${label(element)}`);
    }
    for (const element of document.querySelectorAll("input:not([type=hidden]), select, textarea")) {
      if (visible(element) && !nameOf(element)) problems.push(`no label: ${label(element)}`);
    }
    for (const image of document.querySelectorAll("img")) {
      if (visible(image) && !image.hasAttribute("alt"))
        problems.push(`img without alt: ${image.getAttribute("src")?.slice(0, 40)}`);
    }
    const seen = new Set<string>();
    for (const element of document.querySelectorAll("[id]")) {
      if (seen.has(element.id)) problems.push(`duplicate id: ${element.id}`);
      seen.add(element.id);
    }
    if (!document.querySelector("main")) problems.push("no <main> landmark");
    const h1 = [...document.querySelectorAll("h1")].filter(visible).length;
    if (h1 !== 1) problems.push(`${h1} visible h1 elements`);
    if (!document.documentElement.lang) problems.push("html has no lang");
    if (!document.title.trim()) problems.push("no document title");
    return problems;
  });

describe("every screen fits a phone and passes basic accessibility checks (synthetic render)", () => {
  let session: Session;
  let page: Page;
  let tab: Tab;
  let id: string;

  beforeAll(async () => {
    session = await openSession();
    tab = await session.newTab();
    page = tab.page;
    await asDesktop(page);
    const { front, threeQuarter, turn25 } = session.renders;
    await stageImages(page, session.baseUrl, [front.file, threeQuarter.file, turn25.file]);
    id = await createAnalysis(page);
    expect(await waitForDetection(page, 0)).toBe("ok");
    await waitForLandmarks(page, 30);
  }, 240_000);

  afterAll(async () => {
    await session?.close();
  });
  keepEvidenceOnFailure(() => tab);

  const visit = async (path: string, ready: string) => {
    await page.goto(`${session.baseUrl}${path}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.trim().length > 40, { timeout: 60_000 });
    await page.waitForSelector(ready, { timeout: 15_000 }).catch(() => undefined);
    await sleep(500);
  };

  for (const width of PHONE_WIDTHS) {
    it(`${width} px: no page is wider than the screen and nothing is pushed off its edge`, async () => {
      await asPhone(page, width);
      const failures: string[] = [];
      for (const place of places(id)) {
        await visit(place.path, place.ready);
        const fit = await pageFit(page);
        if (fit.scrollWidth > fit.clientWidth + 1)
          failures.push(`${place.name}: ${fit.scrollWidth} px of ${fit.clientWidth}`);
        if (fit.zoom < 0.99) failures.push(`${place.name}: zoomed out to ${fit.zoom}`);
        for (const item of fit.beyond.slice(0, 3)) failures.push(`${place.name}: beyond the edge: ${item}`);
      }
      expect(failures).toEqual([]);
    });
  }

  it("desktop: names, labels, one h1, a title and a language on every screen", async () => {
    await asDesktop(page);
    const failures: string[] = [];
    for (const place of places(id)) {
      await visit(place.path, place.ready);
      for (const problem of await basicAccessibility(page)) failures.push(`${place.name}: ${problem}`);
    }
    expect(failures).toEqual([]);
  });

  it("phone: every control a finger presses is at least 40 px high", async () => {
    await asPhone(page, 390);
    const failures: string[] = [];
    for (const place of places(id)) {
      await visit(place.path, place.ready);
      const fit = await pageFit(page);
      for (const item of fit.small.slice(0, 5)) failures.push(`${place.name}: ${item}`);
    }
    expect(failures).toEqual([]);
  });

  it("keyboard: tabbing through a screen always shows where the focus is", async () => {
    await asDesktop(page);
    const failures: string[] = [];
    for (const place of places(id).filter((item) => item.name !== "editor")) {
      await visit(place.path, place.ready);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      for (let step = 0; step < 30; step += 1) {
        await page.keyboard.press("Tab");
        const seen = await page.evaluate(() => {
          const element = document.activeElement as HTMLElement | null;
          if (!element || element === document.body) return null;
          const style = getComputedStyle(element);
          const outline = style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0;
          const ring = style.boxShadow !== "none";
          // A range input shows its focus on the thumb, a pseudo-element the page cannot read; the stylesheet rule is the check.
          if (element instanceof HTMLInputElement && element.type === "range") return { name: "range", visible: true };
          // A focused control may show it on a parent (a switch inside a label) or by a changed border.
          const parent = element.closest("label, [data-focus-within]");
          const parentRing = parent ? getComputedStyle(parent).boxShadow !== "none" : false;
          const name = `${element.tagName.toLowerCase()} “${(element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 30)}”`;
          return { name, visible: outline || ring || parentRing };
        });
        if (seen && !seen.visible) failures.push(`${place.name}: no focus indicator on ${seen.name}`);
      }
    }
    expect([...new Set(failures)]).toEqual([]);
  }, 240_000);
});

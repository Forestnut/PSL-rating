/** Shared helpers of the requirement-driven suite. Only public, user-visible behaviour is used. */
import { afterAll, beforeAll, inject } from "vitest";
import type { Browser, Page } from "puppeteer-core";
import { launchBrowser } from "../support/browser";
import { applicationErrors, recordConsole, type ConsoleEntry } from "../support/network";

export const DESKTOP = { width: 1280, height: 800 } as const;
export const MOBILE = { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } as const;
export type Viewport = {
  width: number;
  height: number;
  isMobile?: boolean;
  hasTouch?: boolean;
  deviceScaleFactor?: number;
};

export const LOCALE_KEY = "facelab.locale.v1";
export const THEME_KEY = "facelab.theme";

export interface Probe {
  page: Page;
  console: ConsoleEntry[];
  /** Same-origin requests that failed or answered >= 400. */
  failed: string[];
  /** Console errors and uncaught exceptions the application is responsible for. */
  errors: () => string[];
  close: () => Promise<void>;
}

export const suiteBaseUrl = (): string => inject("suite").baseUrl;

/** One browser per spec file; each `probe()` gets a fresh page. */
export const browserHarness = () => {
  const state: { browser?: Browser } = {};
  beforeAll(async () => {
    state.browser = await launchBrowser(inject("suite").chrome, { viewport: DESKTOP });
  });
  afterAll(async () => {
    await state.browser?.close().catch(() => undefined);
  });
  const probe = async (viewport: Viewport = DESKTOP, init?: (page: Page) => Promise<void>): Promise<Probe> => {
    if (!state.browser) throw new Error("browser not started");
    const page = await state.browser.newPage();
    await page.setViewport(viewport);
    const origin = new URL(suiteBaseUrl()).origin;
    const entries = recordConsole(page);
    const failed: string[] = [];
    await page.setRequestInterception(true);
    page.on("request", (request) => {
      const url = request.url();
      if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith(origin)) return void request.continue();
      // Third-party hosts never leave the machine.
      return void request.abort("blockedbyclient");
    });
    page.on("requestfailed", (request) => {
      if (request.url().startsWith(origin) && request.failure()?.errorText !== "net::ERR_ABORTED")
        failed.push(`${request.url()} ${request.failure()?.errorText ?? ""}`);
    });
    page.on("response", (response) => {
      if (response.url().startsWith(origin) && response.status() >= 400)
        failed.push(`${response.status()} ${response.url()}`);
    });
    if (init) await init(page);
    return {
      page,
      console: entries,
      failed,
      errors: () => applicationErrors(entries).map((entry) => `[${entry.level}] ${entry.text}`),
      close: async () => {
        await page.close().catch(() => undefined);
      },
    };
  };
  return { probe };
};

export const visit = async (page: Page, path: string): Promise<void> => {
  await page.goto(new URL(path, suiteBaseUrl()).href, { waitUntil: "networkidle2", timeout: 45_000 });
  await settle(page);
};

export const settle = (_page: Page, ms = 400): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export const bodyText = (page: Page): Promise<string> => page.evaluate(() => document.body.innerText);

export const pathname = (page: Page): string => new URL(page.url()).pathname;

/** Waits until the rendered page text matches. Returns the matching text for assertions. */
export const waitForText = async (page: Page, pattern: RegExp, timeout = 15_000): Promise<void> => {
  await page.waitForFunction(
    (source: string, flags: string) => new RegExp(source, flags).test(document.body.innerText),
    { timeout },
    pattern.source,
    pattern.flags,
  );
};

export const hasText = async (page: Page, pattern: RegExp): Promise<boolean> => pattern.test(await bodyText(page));

/** Clicks the first visible link/button/tab whose accessible name or text matches. Returns false when none. */
export const clickByName = (page: Page, pattern: RegExp, within = "body"): Promise<boolean> =>
  page.evaluate(
    (source: string, flags: string, scope: string) => {
      const re = new RegExp(source, flags);
      const root = document.querySelector(scope) ?? document.body;
      const candidates = Array.from(
        root.querySelectorAll<HTMLElement>("a,button,[role=tab],[role=button],[role=link],[role=menuitem],label"),
      );
      const visible = (el: HTMLElement) => {
        const box = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none";
      };
      const hit = candidates.find((el) => {
        const name = `${el.getAttribute("aria-label") ?? ""} ${el.innerText ?? ""}`.trim();
        return visible(el) && re.test(name);
      });
      if (!hit) return false;
      hit.click();
      return true;
    },
    pattern.source,
    pattern.flags,
    within,
  );

export interface VisibleNames {
  links: string[];
  buttons: string[];
  headings: string[];
}

export const visibleNames = (page: Page): Promise<VisibleNames> =>
  page.evaluate(() => {
    const visible = (el: Element) => {
      const box = el.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== "hidden";
    };
    const name = (el: Element) =>
      `${el.getAttribute("aria-label") ?? ""} ${(el as HTMLElement).innerText ?? ""}`.replace(/\s+/g, " ").trim();
    const pick = (selector: string) =>
      Array.from(document.querySelectorAll(selector)).filter(visible).map(name).filter(Boolean);
    return {
      links: pick("a,[role=link]"),
      buttons: pick("button,[role=button],[role=tab]"),
      headings: pick("h1,h2,h3"),
    };
  });

export const horizontalOverflow = (page: Page): Promise<number> =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

export const setStorage = async (page: Page, entries: Record<string, string>): Promise<void> => {
  await page.evaluateOnNewDocument((values: Record<string, string>) => {
    for (const [key, value] of Object.entries(values)) {
      if (localStorage.getItem(`__seeded:${key}`)) continue;
      localStorage.setItem(key, value);
      localStorage.setItem(`__seeded:${key}`, "1");
    }
  }, entries);
};

export const toggleLocale = (page: Page): Promise<boolean> =>
  clickByName(page, /switch language|zmień język|przełącz język/i);

/** WCAG relative-luminance contrast of the text colour against its effective background. */
export const textContrasts = (page: Page): Promise<{ text: string; ratio: number }[]> =>
  page.evaluate(() => {
    const parse = (value: string): [number, number, number, number] | null => {
      const m = value.match(/rgba?\(([^)]+)\)/);
      if (!m?.[1]) return null;
      const parts = m[1]
        .split(/[ ,/]+/)
        .filter(Boolean)
        .map(Number);
      return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1];
    };
    const lum = ([r, g, b]: number[]) => {
      const f = (c: number) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r ?? 0) + 0.7152 * f(g ?? 0) + 0.0722 * f(b ?? 0);
    };
    const backdrop = (el: Element | null): [number, number, number] => {
      for (let node = el; node; node = node.parentElement) {
        const bg = parse(getComputedStyle(node).backgroundColor);
        if (bg && bg[3] > 0.95) return [bg[0], bg[1], bg[2]];
      }
      const root = parse(getComputedStyle(document.documentElement).backgroundColor);
      return root && root[3] > 0.95 ? [root[0], root[1], root[2]] : [255, 255, 255];
    };
    const result: { text: string; ratio: number }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n && result.length < 400; n = walker.nextNode()) {
      const text = n.textContent?.trim();
      const el = n.parentElement;
      if (!text || !el) continue;
      const style = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.height === 0 || style.visibility === "hidden") continue;
      const fg = parse(style.color);
      if (!fg) continue;
      const bg = backdrop(el);
      const alpha = fg[3] * Number(style.opacity);
      const mix = [0, 1, 2].map((i) => (fg[i] ?? 0) * alpha + (bg[i] ?? 0) * (1 - alpha));
      const l1 = lum(mix);
      const l2 = lum(bg);
      result.push({ text: text.slice(0, 40), ratio: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05) });
    }
    return result;
  });

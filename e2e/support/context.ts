/** What the global setup hands to every spec, and a per-file browser session built from it. */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, inject } from "vitest";
import type { Browser, BrowserContext, Page } from "puppeteer-core";
import { launchBrowser, type ChromeChoice } from "./browser";
import { controlNetwork, recordConsole, type ConsoleEntry, type NetworkControl } from "./network";
import type { RenderedImage } from "./fixtures";
import { ARTIFACTS_DIR, type PoseName } from "./env";

export interface HarnessContext {
  baseUrl: string;
  modelFile: string;
  chrome: ChromeChoice;
  renders: Record<PoseName, RenderedImage>;
}

declare module "vitest" {
  export interface ProvidedContext {
    facelab: HarnessContext;
  }
}

export const harness = (): HarnessContext => inject("facelab");

export interface Tab {
  page: Page;
  network: NetworkControl;
  console: ConsoleEntry[];
}

export interface Session {
  /** One browser per spec file, started with an empty profile: specs cannot see each other's storage. */
  browser: Browser;
  context: BrowserContext;
  baseUrl: string;
  renders: HarnessContext["renders"];
  newTab(): Promise<Tab>;
  close(): Promise<void>;
}

export const openSession = async (): Promise<Session> => {
  const { baseUrl, modelFile, chrome, renders } = harness();
  const browser = await launchBrowser(chrome);
  // The default context: container builds of Chromium cannot create additional ones.
  const context = browser.defaultBrowserContext();
  const origin = new URL(baseUrl).origin;
  return {
    browser,
    context,
    baseUrl,
    renders,
    newTab: async () => {
      const page = await context.newPage();
      const console = recordConsole(page);
      const network = await controlNetwork(page, origin, modelFile);
      return { page, network, console };
    },
    close: async () => {
      await browser.close().catch(() => undefined);
    },
  };
};

/**
 * Call once inside a `describe`: when a test fails, the page as it was and its console output are
 * written to `e2e/.artifacts/failures/`, so a failure can be read instead of re-run.
 */
export const keepEvidenceOnFailure = (current: () => Tab | undefined): void => {
  afterEach(async (context) => {
    const tab = current();
    if (context.task.result?.state !== "fail" || !tab || tab.page.isClosed()) return;
    const directory = path.join(ARTIFACTS_DIR, "failures");
    mkdirSync(directory, { recursive: true });
    const name = `${path.basename(context.task.file.name)}--${context.task.name}`
      .replace(/[^a-z0-9.-]+/gi, "_")
      .slice(0, 120);
    await tab.page.screenshot({ path: path.join(directory, `${name}.png`) as `${string}.png` }).catch(() => undefined);
    const lines = [
      `url: ${tab.page.url()}`,
      "",
      ...tab.console.map((entry) => `[${entry.level}] ${entry.text}`),
      "",
      ...tab.network.requests.map((request) => `${request.kind} ${request.method} ${request.url}`),
    ];
    writeFileSync(path.join(directory, `${name}.log`), lines.join("\n"));
  });
};

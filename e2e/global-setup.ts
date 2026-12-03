/**
 * Runs once before the browser suites: finds a browser, makes sure the fixtures exist, starts the
 * app. Anything that is missing fails here with an instruction, not as forty confusing test failures.
 */
import { mkdirSync } from "node:fs";
import type { TestProject } from "vitest/node";
import { launchBrowser, resolveChrome } from "./support/browser";
import { ARTIFACTS_DIR, HEAD_SCAN } from "./support/env";
import { ensureModel, renderStandardPoses } from "./support/fixtures";
import { startApp } from "./support/server";
import type { HarnessContext } from "./support/context";

export default async function setup(project: TestProject) {
  mkdirSync(ARTIFACTS_DIR, { recursive: true });
  const chrome = await resolveChrome();
  const modelFile = await ensureModel();

  const browser = await launchBrowser(chrome);
  let renders: HarnessContext["renders"];
  try {
    renders = (await renderStandardPoses(browser)) as HarnessContext["renders"];
  } finally {
    await browser.close();
  }

  const app = await startApp();
  project.provide("facelab", { baseUrl: app.baseUrl, modelFile, chrome, renders });
  console.log(
    `\n  browser  ${chrome.source} (${chrome.executablePath})\n  app      ${app.baseUrl}\n  subject  ${HEAD_SCAN.attribution} — rendered, not a photograph\n`,
  );
  return async () => {
    await app.stop();
  };
}

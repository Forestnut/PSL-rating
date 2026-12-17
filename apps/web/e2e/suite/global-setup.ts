/**
 * Light global setup of the requirement-driven suite: finds a browser and starts (or points at) the
 * built app. Unlike the synthetic suite it downloads no model and renders no poses.
 */
import type { TestProject } from "vitest/node";
import { resolveChrome, type ChromeChoice } from "../support/browser";
import { startApp } from "../support/server";

export interface SuiteContext {
  baseUrl: string;
  chrome: ChromeChoice;
}

declare module "vitest" {
  export interface ProvidedContext {
    suite: SuiteContext;
  }
}

export default async function setup(project: TestProject) {
  const chrome = await resolveChrome();
  const app = await startApp();
  project.provide("suite", { baseUrl: app.baseUrl, chrome });
  console.log(`\n  browser  ${chrome.source} (${chrome.executablePath})\n  app      ${app.baseUrl}\n`);
  return async () => {
    await app.stop();
  };
}

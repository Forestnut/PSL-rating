/**
 * Finding and launching a browser.
 *
 * The project depends on `puppeteer-core` only, which downloads nothing. A browser is looked for in
 * this order:
 *   1. `FACELAB_CHROME` (or `CHROME_PATH` / `PUPPETEER_EXECUTABLE_PATH`);
 *   2. an installed Chrome, Chromium or Edge in the usual places;
 *   3. on Linux, and only with `FACELAB_E2E_INSTALL_CHROMIUM=1`: `@sparticuz/chromium`, a headless
 *      build made for containers, installed into the harness cache.
 */
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import puppeteer, { type Browser, type LaunchOptions } from "puppeteer-core";
import { SPARTICUZ_CHROMIUM_VERSION, env } from "./env";
import { ensureNpmPackage } from "./fixtures";

export interface ChromeChoice {
  executablePath: string;
  /** Extra arguments the build needs to start at all (none for an installed Chrome). */
  args: string[];
  /** `shell` is the old headless mode, which is what a headless-shell build provides. */
  headless: "shell" | true;
  source: string;
}

const SYSTEM_CANDIDATES: Record<string, string[]> = {
  linux: [
    "/usr/bin/google-chrome-stable",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/snap/bin/chromium",
    "/usr/bin/microsoft-edge",
  ],
  darwin: [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  ],
  win32: [
    `${process.env.PROGRAMFILES ?? "C:\\Program Files"}\\Google\\Chrome\\Application\\chrome.exe`,
    `${process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)"}\\Google\\Chrome\\Application\\chrome.exe`,
    `${process.env.LOCALAPPDATA ?? ""}\\Google\\Chrome\\Application\\chrome.exe`,
    `${process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)"}\\Microsoft\\Edge\\Application\\msedge.exe`,
  ],
};

const containerChromium = async (): Promise<ChromeChoice> => {
  const directory = await ensureNpmPackage("@sparticuz/chromium", SPARTICUZ_CHROMIUM_VERSION);
  // The package unpacks its shared libraries only when it believes it runs on AWS Lambda.
  process.env.AWS_EXECUTION_ENV ??= "AWS_Lambda_nodejs22.x";
  // It also skips unpacking when the binary already exists, so a binary left without its libraries
  // (an earlier run without the variable above) has to go first.
  if (existsSync("/tmp/chromium") && !existsSync("/tmp/al2023")) rmSync("/tmp/chromium", { force: true });
  const module = (await import(pathToFileURL(path.join(directory, "build", "index.js")).href)) as {
    default: { args: string[]; executablePath(): Promise<string> };
  };
  // The package's defaults target AWS Lambda. Two of them would make the browser behave unlike a
  // user's: `--disable-web-security` switches CORS off and `--allow-running-insecure-content` mixed
  // content. `--single-process` is dropped as well unless asked for: with it, closing a tab does not
  // end a renderer, which is exactly what the autosave tests need to observe.
  const dropped = new Set(["--disable-web-security", "--allow-running-insecure-content"]);
  if (process.env.FACELAB_E2E_SINGLE_PROCESS !== "1") dropped.add("--single-process").add("--in-process-gpu");
  return {
    executablePath: await module.default.executablePath(),
    args: [...module.default.args.filter((arg) => !dropped.has(arg)), "--disable-dev-shm-usage"],
    headless: "shell",
    source: `@sparticuz/chromium ${SPARTICUZ_CHROMIUM_VERSION}`,
  };
};

export const resolveChrome = async (): Promise<ChromeChoice> => {
  if (env.chrome) {
    if (!existsSync(env.chrome)) throw new Error(`FACELAB_CHROME points to ${env.chrome}, which does not exist.`);
    return { executablePath: env.chrome, args: [], headless: true, source: "FACELAB_CHROME" };
  }
  const installed = (SYSTEM_CANDIDATES[process.platform] ?? []).find((candidate) => candidate && existsSync(candidate));
  if (installed) return { executablePath: installed, args: [], headless: true, source: "installed browser" };
  if (process.platform === "linux" && env.installChromium) return containerChromium();
  throw new Error(
    "No Chrome, Chromium or Edge was found.\n" +
      "  Set FACELAB_CHROME to the browser executable, or — on Linux without a browser — run with\n" +
      "  FACELAB_E2E_INSTALL_CHROMIUM=1 to install a headless Chromium into e2e/.cache (about 70 MB).",
  );
};

/** Software rendering runs on any machine and gives the same WebGL everywhere; `hardware` uses the real GPU. */
const gpuArgs = (): string[] =>
  env.gpu === "hardware"
    ? ["--ignore-gpu-blocklist", "--enable-gpu"]
    : ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];

export const launchBrowser = async (
  choice: ChromeChoice,
  options: { args?: string[]; viewport?: { width: number; height: number } } = {},
): Promise<Browser> => {
  const launch: LaunchOptions = {
    executablePath: choice.executablePath,
    headless: env.headful ? false : choice.headless,
    args: [...choice.args, ...gpuArgs(), ...(options.args ?? [])],
    defaultViewport: options.viewport ?? { width: 1440, height: 1000 },
  };
  return puppeteer.launch(launch);
};

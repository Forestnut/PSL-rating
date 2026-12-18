/**
 * Light global setup of the requirement-driven suite: finds a browser and starts (or points at) the
 * built app. Unlike the synthetic suite it downloads no model and renders no poses.
 */
import type { TestProject } from "vitest/node";
import { existsSync } from "node:fs";
import { spawn, type ChildProcess } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { resolveChrome, type ChromeChoice } from "../support/browser";
import { startApp } from "../support/server";
import { env, REPO_ROOT } from "../support/env";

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
  let api: ChildProcess | undefined;
  if (!env.baseUrl) {
    const apiEntry = path.resolve(REPO_ROOT, "..", "..", "apps", "api", "dist", "main.js");
    if (!existsSync(apiEntry)) throw new Error("Build the monorepo first (`pnpm build`) to run the E2E suite.");
    const port = await new Promise<number>((resolve, reject) => {
      const probe = net.createServer();
      probe.once("error", reject);
      probe.listen(0, "127.0.0.1", () => {
        const address = probe.address();
        if (!address || typeof address === "string") return reject(new Error("Could not allocate an API port."));
        probe.close((error) => (error ? reject(error) : resolve(address.port)));
      });
    });
    process.env.FACELAB_API_URL = `http://127.0.0.1:${port}`;
    api = spawn(process.execPath, [apiEntry], {
      cwd: path.resolve(REPO_ROOT, "..", ".."),
      env: { ...process.env, FACELAB_API_HOST: "127.0.0.1", FACELAB_API_PORT: String(port), NODE_ENV: "production" },
      stdio: "ignore",
    });
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      if (api.exitCode !== null) throw new Error(`Local API exited with code ${api.exitCode}.`);
      try {
        const response = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000) });
        if (response.ok) break;
      } catch {
        // Wait for the loopback-only API to finish starting.
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (Date.now() >= deadline) {
      api.kill();
      throw new Error("Local API did not become ready within 15 seconds.");
    }
  }
  const app = await startApp();
  project.provide("suite", { baseUrl: app.baseUrl, chrome });
  console.log(`\n  browser  ${chrome.source} (${chrome.executablePath})\n  app      ${app.baseUrl}\n`);
  return async () => {
    await app.stop();
    if (api && api.exitCode === null) {
      api.kill();
      await new Promise<void>((resolve) => {
        api?.once("exit", () => resolve());
        setTimeout(() => resolve(), 5000).unref();
      });
    }
  };
}

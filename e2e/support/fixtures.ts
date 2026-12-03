/**
 * Fixtures: the model, the synthetic subject, the renderer and the rendered images.
 * Everything is cached under `e2e/.cache` and checked against a pinned SHA-256 before use.
 */
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { Browser, Page } from "puppeteer-core";
import {
  CACHE_DIR,
  E2E_ROOT,
  HEAD_SCAN,
  MODEL,
  POSES,
  RENDER,
  RENDER_REVISION,
  REPO_ROOT,
  THREE_VERSION,
  env,
  type Pose,
  type RemoteFile,
} from "./env";
import { serveStatic } from "./static-server";

const exec = promisify(execFile);

export const sha256Of = async (file: string): Promise<string> =>
  createHash("sha256")
    .update(await fs.readFile(file))
    .digest("hex");

/** One HTTP GET into memory: `fetch` first, then `curl`, which uses the system's certificates and proxy settings. */
const httpGet = async (url: string): Promise<Buffer> => {
  const headers: Record<string, string> = { "User-Agent": "facelab-e2e" };
  if (url.startsWith("https://api.github.com/")) headers.Accept = "application/vnd.github.raw+json";
  let fetchFailure: string;
  try {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(120_000) });
    if (response.ok) return Buffer.from(await response.arrayBuffer());
    throw new Error(`HTTP ${response.status}`);
  } catch (error) {
    const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : "";
    fetchFailure = `${error instanceof Error ? error.message : String(error)}${cause}`;
    if (/^HTTP \d+$/.test(fetchFailure)) throw new Error(fetchFailure, { cause: error });
  }
  try {
    const args = ["--fail", "--silent", "--show-error", "--location", "--max-time", "120"];
    for (const [name, value] of Object.entries(headers)) args.push("--header", `${name}: ${value}`);
    const { stdout } = await exec("curl", [...args, url], { encoding: "buffer", maxBuffer: 64 * 1024 * 1024 });
    return stdout;
  } catch (error) {
    const detail = error instanceof Error ? error.message.split("\n").slice(-2).join(" ").trim() : String(error);
    throw new Error(`fetch: ${fetchFailure}; curl: ${detail}`, { cause: error });
  }
};

const download = async (file: RemoteFile, destination: string): Promise<void> => {
  const attempts: string[] = [];
  for (const url of file.urls) {
    try {
      const body = await httpGet(url);
      const digest = createHash("sha256").update(body).digest("hex");
      if (digest !== file.sha256) {
        attempts.push(`${url} → wrong content (sha256 ${digest.slice(0, 12)}…, expected ${file.sha256.slice(0, 12)}…)`);
        continue;
      }
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.writeFile(destination, body);
      return;
    } catch (error) {
      attempts.push(`${url} → ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new Error(
    `Could not obtain ${file.name} (${file.bytes} bytes, sha256 ${file.sha256}).\n  ${attempts.join("\n  ")}\n` +
      `  Put the file at ${destination} yourself, or see e2e/README.md for the environment variables.`,
  );
};

/**
 * Returns the first candidate that exists and has the pinned content, downloading into the cache when
 * none does. `explicit` is a path the user named: a wrong file there is an error, not something to skip.
 */
const obtain = async (
  file: RemoteFile,
  options: { explicit?: string; candidates?: string[]; cached: string },
): Promise<string> => {
  if (options.explicit) {
    if (!existsSync(options.explicit)) throw new Error(`${options.explicit} does not exist (${file.name}).`);
    if ((await sha256Of(options.explicit)) !== file.sha256) {
      throw new Error(
        `${options.explicit} is not the pinned ${file.name}: the suite is calibrated for sha256 ${file.sha256}.`,
      );
    }
    return options.explicit;
  }
  for (const candidate of [...(options.candidates ?? []), options.cached]) {
    if (existsSync(candidate) && (await sha256Of(candidate)) === file.sha256) return candidate;
  }
  await download(file, options.cached);
  return options.cached;
};

export const ensureModel = (): Promise<string> =>
  obtain(MODEL, {
    explicit: env.modelPath,
    candidates: [path.join(REPO_ROOT, "public/models", MODEL.name)],
    cached: path.join(CACHE_DIR, "models", MODEL.name),
  });

export const ensureHeadScan = async (): Promise<{ directory: string }> => {
  const directory = env.assetsDir ? path.resolve(env.assetsDir) : path.join(CACHE_DIR, "assets");
  for (const file of [HEAD_SCAN.mesh, HEAD_SCAN.texture]) {
    await obtain(file, {
      explicit: env.assetsDir ? path.join(directory, file.name) : undefined,
      cached: path.join(directory, file.name),
    });
  }
  return { directory };
};

/**
 * Installs one npm package into its own folder in the cache and returns the package directory.
 * Used for tools the project itself does not depend on: the renderer, a fallback browser, and the
 * library versions the benchmark compares.
 */
export const ensureNpmPackage = async (name: string, version: string): Promise<string> => {
  const prefix = path.join(CACHE_DIR, "vendor", `${name.replace(/[@/]/g, "_")}@${version}`);
  const directory = path.join(prefix, "node_modules", ...name.split("/"));
  const manifest = path.join(directory, "package.json");
  if (
    existsSync(manifest) &&
    (JSON.parse(await fs.readFile(manifest, "utf8")) as { version?: string }).version === version
  )
    return directory;
  await fs.mkdir(prefix, { recursive: true });
  const args = [
    "install",
    "--prefix",
    prefix,
    `${name}@${version}`,
    "--no-save",
    "--no-package-lock",
    "--no-audit",
    "--no-fund",
    "--ignore-scripts",
    "--omit=dev",
  ];
  const cli = process.env.npm_execpath;
  try {
    if (cli && /npm-cli\.js$/.test(cli)) await exec(process.execPath, [cli, ...args], { maxBuffer: 16 * 1024 * 1024 });
    else await exec("npm", args, { maxBuffer: 16 * 1024 * 1024, shell: process.platform === "win32" });
  } catch (error) {
    throw new Error(
      `npm could not install ${name}@${version} into ${prefix}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  if (!existsSync(manifest)) throw new Error(`npm reported success but ${manifest} is missing.`);
  return directory;
};

export interface RenderedImage {
  name: string;
  file: string;
  pose: Required<Pose>;
}

const poseKey = (pose: Pose): string => `y${pose.yaw ?? 0}_p${pose.pitch ?? 0}_r${pose.roll ?? 0}`;

/**
 * Renders the head scan at the requested poses (cached per pose and render revision).
 * `pitch` is added to the fixed camera pitch in `RENDER`, so `{}` is the frontal reference image.
 */
export const renderPoses = async (
  browser: Browser,
  poses: Record<string, Pose>,
): Promise<Record<string, RenderedImage>> => {
  const directory = path.join(CACHE_DIR, "renders", `rev${RENDER_REVISION}`);
  await fs.mkdir(directory, { recursive: true });
  const result: Record<string, RenderedImage> = {};
  const missing: [string, Pose][] = [];
  for (const [name, pose] of Object.entries(poses)) {
    const file = path.join(directory, `${poseKey(pose)}.png`);
    result[name] = { name, file, pose: { yaw: pose.yaw ?? 0, pitch: pose.pitch ?? 0, roll: pose.roll ?? 0 } };
    if (!existsSync(file)) missing.push([name, pose]);
  }
  if (missing.length === 0) return result;

  const renderer = await openRenderer(browser);
  try {
    for (const [name, pose] of missing) {
      const dataUrl = (await renderer.page.evaluate(
        (options: object) => (window as unknown as { renderHead(options: object): string }).renderHead(options),
        renderOptions(pose),
      )) as string;
      await fs.writeFile(result[name].file, Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64"));
    }
  } finally {
    await renderer.close();
  }
  return result;
};

/** What `render.html` is given for a pose: the shared camera and framing, with the pose's pitch added to the camera's. */
export const renderOptions = (pose: Pose): Record<string, number> => ({
  ...RENDER,
  pitch: RENDER.pitch + (pose.pitch ?? 0),
  yaw: pose.yaw ?? 0,
  roll: pose.roll ?? 0,
});

/**
 * Opens the renderer page with the scan loaded. Besides pictures it answers questions about the
 * surface it draws (`scanPointsAt`, `scanVisibilityAt` in `render.html`), which is what makes the
 * renders a ground truth for experiments. The caller closes it.
 */
export const openRenderer = async (browser: Browser): Promise<{ page: Page; close(): Promise<void> }> => {
  const [scan, three] = await Promise.all([ensureHeadScan(), ensureNpmPackage("three", THREE_VERSION)]);
  const server = await serveStatic({
    "/three/": three,
    "/assets/": scan.directory,
    "/": path.join(E2E_ROOT, "support", "render"),
  });
  const page = await browser.newPage();
  const close = async (): Promise<void> => {
    await page.close().catch(() => undefined);
    await server.close();
  };
  try {
    const failures: string[] = [];
    page.on("pageerror", (error) => failures.push(String(error)));
    await page.goto(`${server.url}/render.html`);
    await page.waitForFunction("window.__ready === true || window.__failed", { timeout: 120_000 });
    const failed = await page.evaluate("window.__failed ?? null");
    if (failed || failures.length) throw new Error(`The renderer failed: ${String(failed ?? failures[0])}`);
  } catch (error) {
    await close();
    throw error;
  }
  return { page, close };
};

export const renderStandardPoses = (browser: Browser) => renderPoses(browser, POSES);

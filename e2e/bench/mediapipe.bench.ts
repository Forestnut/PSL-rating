/**
 * Compares builds of `@mediapipe/tasks-vision` on the same machine, browser, model and images.
 *
 *   npm run bench:mediapipe
 *
 * It measures what can be measured without photographs: API surface, start-up and inference time,
 * memory, agreement of the landmark output between builds, repeatability, behaviour without WebGL,
 * and every network request each build makes. The images are renders of one 3D head scan, so
 * "agreement" means the two builds do or do not compute the same thing — not that either is accurate.
 *
 * With FACELAB_REAL_PHOTOS=/folder the photographs in that folder join the output comparison (as
 * "photo 1…n"; file names are not written anywhere). That answers "do the builds agree on my
 * photographs", still not "are they accurate" — for that see `e2e/real`.
 *
 * Output: e2e/.artifacts/mediapipe-benchmark/{results.json,report.md}
 * Switches: see `settings` below. On a machine with a GPU run it with FACELAB_E2E_GPU=hardware;
 * the default software rendering says nothing about a real GPU.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser, Page } from "puppeteer-core";
import { launchBrowser, resolveChrome, type ChromeChoice } from "../support/browser";
import { ARTIFACTS_DIR, E2E_ROOT, MODEL, env, type Pose } from "../support/env";
import { ensureModel, ensureNpmPackage, renderPoses, type RenderedImage } from "../support/fixtures";
import { serveStatic, type StaticServer } from "../support/static-server";
import { decodeMessage, describeMessage } from "./protobuf";

const list = (value: string | undefined, fallback: string): string[] =>
  (value ?? fallback)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
const settings = {
  versions: list(process.env.FACELAB_BENCH_VERSIONS, "1.2.2,0.10.35"),
  delegates: list(process.env.FACELAB_BENCH_DELEGATES, "CPU,GPU") as ("CPU" | "GPU")[],
  rounds: Number(process.env.FACELAB_BENCH_ROUNDS ?? 2),
  /** Timed inferences on the frontal image after a warm-up. */
  repeats: Number(process.env.FACELAB_BENCH_REPEATS ?? 30),
  /** Further inferences in a row, to see whether memory grows. */
  soak: Number(process.env.FACELAB_BENCH_SOAK ?? 100),
  /** How long a loaded detector is watched for network requests; the 1.x logger reports every 60 s. */
  watchSeconds: Number(process.env.FACELAB_BENCH_WATCH_SECONDS ?? 130),
  skip: new Set(list(process.env.FACELAB_BENCH_SKIP, "")),
};

const POSES: Record<string, Pose> = {
  "yaw 0": {},
  "yaw 15": { yaw: 15 },
  "yaw -15": { yaw: -15 },
  "yaw 30": { yaw: 30 },
  "yaw -30": { yaw: -30 },
  "yaw 45": { yaw: 45 },
  "yaw -45": { yaw: -45 },
  "yaw 60": { yaw: 60 },
  "yaw -60": { yaw: -60 },
  "yaw 75": { yaw: 75 },
  "yaw 90": { yaw: 90 },
  "pitch 20": { pitch: 20 },
  "pitch -20": { pitch: -20 },
  "roll 20": { roll: 20 },
  "roll -20": { roll: -20 },
};
const IMAGE_SIZE = 1024;

/** Declarations of `vision.d.ts` that `src/lib/detection.ts` relies on, directly or through a result. */
const USED_DECLARATIONS = [
  "FilesetResolver",
  "FaceLandmarker",
  "FaceLandmarkerOptions",
  "FaceLandmarkerResult",
  "VisionTaskOptions",
  "TaskRunnerOptions",
  "BaseOptions_2",
  "NormalizedLandmark",
  "Classifications",
  "Category",
  "Matrix",
  "ImageProcessingOptions",
  "ImageSource",
];

// ------------------------------------------------------------------------------------- types

interface DetectOutput {
  faces: number;
  landmarks: number[] | null;
  visibility: (number | null)[] | null;
  presence: (number | null)[] | null;
  blendshapes: number;
  matrix: number[] | null;
}
interface DetectResult {
  times: number[];
  outputs: DetectOutput[];
  error?: string;
}
interface Run {
  version: string;
  delegate: string;
  round: number;
  created: { ok: boolean; filesetMs: number; createMs: number; error?: string };
  importMs: number;
  exports: string[];
  firstInferenceMs: number | null;
  steady: number[];
  recreateMs: number | null;
  firstAfterRecreateMs: number | null;
  poses: Record<string, DetectResult>;
  errors: string[];
  console: Record<string, string[]>;
  requests: { url: string; method: string; type: string; bytes: number }[];
  memory: { label: string; pageBytes: number | null; jsHeapBytes: number | null; processTreeMb: number | null }[];
}

type BenchWindow = {
  bench: {
    load(version: string): Promise<{ importMs: number; exports: string[] }>;
    create(delegate: string): Promise<Run["created"]>;
    prepare(urls: Record<string, string>): Promise<number>;
    detect(name: string, repeat?: number, keep?: number): DetectResult;
    close(): string | null;
    memory(): Promise<number | null>;
  };
};

const results = {
  generatedAt: new Date().toISOString(),
  environment: {} as Record<string, unknown>,
  packages: {} as Record<string, unknown>,
  runs: [] as Run[],
  withoutWebGl: [] as Record<string, unknown>[],
  network: [] as Record<string, unknown>[],
};

// ----------------------------------------------------------------------------------- helpers

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const percentile = (values: number[], p: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
};
const ms = (value: number | null | undefined): string =>
  value === null || value === undefined ? "—" : value >= 100 ? value.toFixed(0) : value.toFixed(1);
const mb = (bytes: number | null | undefined): string =>
  bytes === null || bytes === undefined ? "—" : (bytes / 1048576).toFixed(1);

/** Largest and mean distance between two landmark outputs, in pixels of the 1024 px image (x and y only). */
const landmarkDistance = (a: number[] | null, b: number[] | null): { max: number; mean: number } | null => {
  if (!a || !b || a.length !== b.length) return null;
  let max = 0;
  let sum = 0;
  const points = a.length / 3;
  for (let index = 0; index < a.length; index += 3) {
    const d = Math.hypot((a[index] - b[index]) * IMAGE_SIZE, (a[index + 1] - b[index + 1]) * IMAGE_SIZE);
    max = Math.max(max, d);
    sum += d;
  }
  return { max, mean: sum / points };
};

/** Resident memory of the browser and all its child processes, in MB (Linux only). */
const processTreeMb = (browser: Browser): number | null => {
  const root = browser.process()?.pid;
  if (!root || process.platform !== "linux") return null;
  try {
    const rows = execFileSync("ps", ["-eo", "pid=,ppid=,rss="], { encoding: "utf8" })
      .trim()
      .split("\n")
      .map((line) => line.trim().split(/\s+/).map(Number));
    const wanted = new Set([root]);
    for (let pass = 0; pass < 6; pass += 1) for (const [pid, ppid] of rows) if (wanted.has(ppid)) wanted.add(pid);
    return rows.filter(([pid]) => wanted.has(pid)).reduce((sum, [, , rss]) => sum + rss, 0) / 1024;
  } catch {
    return null;
  }
};

const sample = async (
  browser: Browser,
  page: Page,
  label: string,
  precise: boolean,
): Promise<Run["memory"][number]> => {
  const metrics = await page.metrics().catch(() => null);
  const pageBytes = precise
    ? await page.evaluate(() => (window as unknown as BenchWindow).bench.memory()).catch(() => null)
    : null;
  return { label, pageBytes, jsHeapBytes: metrics?.JSHeapUsedSize ?? null, processTreeMb: processTreeMb(browser) };
};

let chrome: ChromeChoice;
let server: StaticServer;
let images: Record<string, RenderedImage>;
/** Photographs from FACELAB_REAL_PHOTOS: label → file name inside that folder. */
const photos: Record<string, string> = {};
/** Every image the output comparison runs on: the rendered poses, then the photographs. */
const imageNames = (): string[] => [...Object.keys(POSES), ...Object.keys(photos)];
const packages: Record<string, string> = {};

const openBenchPage = async (browser: Browser, record: Pick<Run, "console" | "requests">): Promise<Page> => {
  const page = await browser.newPage();
  page.on("console", (message) => (record.console[message.type()] ??= []).push(message.text().slice(0, 200)));
  page.on("pageerror", (error) => (record.console.pageerror ??= []).push(String(error).slice(0, 200)));
  const client = await page.createCDPSession();
  await client.send("Network.enable");
  const pending = new Map<string, { url: string; method: string; type: string; bytes: number }>();
  client.on("Network.requestWillBeSent", (event) => {
    const entry = { url: event.request.url, method: event.request.method, type: event.type ?? "", bytes: 0 };
    pending.set(event.requestId, entry);
    record.requests.push(entry);
  });
  client.on("Network.loadingFinished", (event) => {
    const entry = pending.get(event.requestId);
    if (entry) entry.bytes = event.encodedDataLength;
  });
  await page.goto(`${server.url}/page.html`);
  await page.waitForFunction("window.__benchReady === true", { timeout: 60_000 });
  return page;
};

const imageUrls = (): Record<string, string> => ({
  ...Object.fromEntries(Object.entries(images).map(([name, image]) => [name, `/images/${path.basename(image.file)}`])),
  ...Object.fromEntries(Object.entries(photos).map(([name, file]) => [name, `/photos/${encodeURIComponent(file)}`])),
});

const runOnce = async (version: string, delegate: string, round: number): Promise<Run> => {
  const run: Run = {
    version,
    delegate,
    round,
    created: { ok: false, filesetMs: 0, createMs: 0 },
    importMs: 0,
    exports: [],
    firstInferenceMs: null,
    steady: [],
    recreateMs: null,
    firstAfterRecreateMs: null,
    poses: {},
    errors: [],
    console: {},
    requests: [],
    memory: [],
  };
  // A new browser for every run: nothing compiled or cached by an earlier run can help this one.
  const browser = await launchBrowser(chrome);
  try {
    const page = await openBenchPage(browser, run);
    const bench = <T>(fn: (api: BenchWindow["bench"], ...args: never[]) => T | Promise<T>, ...args: unknown[]) =>
      page.evaluate(`(${fn.toString()})(window.bench, ...${JSON.stringify(args)})`) as Promise<T>;

    run.memory.push(await sample(browser, page, "page loaded", round === 1));
    const loaded = await bench((api, v: string) => api.load(v), version);
    run.importMs = loaded.importMs;
    run.exports = loaded.exports;
    run.created = await bench((api, d: string) => api.create(d), delegate);
    if (!run.created.ok) {
      run.errors.push(`create: ${run.created.error}`);
      return run;
    }
    await bench((api, urls: Record<string, string>) => api.prepare(urls), imageUrls());

    const first = await bench((api) => api.detect("yaw 0", 1, 1));
    if (first.error) run.errors.push(`first inference: ${first.error}`);
    run.firstInferenceMs = first.times[0] ?? null;
    run.memory.push(await sample(browser, page, "after first inference", round === 1));

    for (const name of imageNames()) {
      const outcome = await bench((api, pose: string) => api.detect(pose, 3, 3), name);
      if (outcome.error) run.errors.push(`${name}: ${outcome.error}`);
      run.poses[name] = outcome;
    }

    await bench((api) => api.detect("yaw 0", 3, 0));
    const steady = await bench((api, count: number) => api.detect("yaw 0", count, 0), settings.repeats);
    if (steady.error) run.errors.push(`steady state: ${steady.error}`);
    run.steady = steady.times;

    if (settings.soak > 0) {
      const soak = await bench((api, count: number) => api.detect("yaw 0", count, 0), settings.soak);
      if (soak.error) run.errors.push(`soak: ${soak.error}`);
      run.memory.push(
        await sample(
          browser,
          page,
          `after ${settings.repeats + settings.soak + 3 * imageNames().length + 4} inferences`,
          round === 1,
        ),
      );
    }

    const closed = await bench((api) => api.close());
    if (closed) run.errors.push(`close: ${closed}`);
    const again = await bench((api, d: string) => api.create(d), delegate);
    run.recreateMs = again.ok ? again.filesetMs + again.createMs : null;
    if (!again.ok) run.errors.push(`second create: ${again.error}`);
    else run.firstAfterRecreateMs = (await bench((api) => api.detect("yaw 0", 1, 0))).times[0] ?? null;
    await bench((api) => api.close());
    run.memory.push(await sample(browser, page, "after close", false));
  } finally {
    await browser.close().catch(() => undefined);
  }
  return run;
};

// --------------------------------------------------------------------------------- the bench

describe("@mediapipe/tasks-vision builds", () => {
  beforeAll(async () => {
    chrome = await resolveChrome();
    const model = await ensureModel();
    for (const version of settings.versions)
      packages[version] = await ensureNpmPackage("@mediapipe/tasks-vision", version);
    const browser = await launchBrowser(chrome);
    try {
      images = await renderPoses(browser, POSES);
      const version = await browser.version();
      const gpu = await (async () => {
        const page = await browser.newPage();
        const info = await page.evaluate(() => {
          const gl = document.createElement("canvas").getContext("webgl2");
          const extension = gl?.getExtension("WEBGL_debug_renderer_info");
          return {
            webgl2: Boolean(gl),
            renderer: gl && extension ? String(gl.getParameter(extension.UNMASKED_RENDERER_WEBGL)) : null,
            cores: navigator.hardwareConcurrency,
            simd: WebAssembly.validate(
              new Uint8Array([
                0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253,
                98, 11,
              ]),
            ),
          };
        });
        await page.close();
        return info;
      })();
      results.environment = {
        browser: version,
        browserSource: chrome.source,
        gpuMode: env.gpu,
        webglRenderer: gpu.renderer,
        webgl2: gpu.webgl2,
        logicalCores: gpu.cores,
        wasmSimd: gpu.simd,
        cpu: os.cpus()[0]?.model ?? "unknown",
        memoryGb: Math.round(os.totalmem() / 1073741824),
        platform: `${os.platform()} ${os.release()} ${os.arch()}`,
        node: process.version,
        model: `${MODEL.name} sha256 ${MODEL.sha256.slice(0, 12)}… (${MODEL.bytes} bytes)`,
        imageSize: `${IMAGE_SIZE} × ${IMAGE_SIZE} px, renders of one 3D head scan`,
        settings: { ...settings, skip: [...settings.skip] },
      };
    } finally {
      await browser.close();
    }
    const mounts: Record<string, string> = {
      "/model/face_landmarker.task": model,
      "/images/": path.dirname(Object.values(images)[0].file),
      "/": path.join(E2E_ROOT, "bench"),
    };
    if (env.realPhotos && existsSync(env.realPhotos)) {
      const files = readdirSync(env.realPhotos)
        .filter((file) => /\.(jpe?g|png|webp)$/i.test(file))
        .sort();
      files.forEach((file, index) => (photos[`photo ${index + 1}`] = file));
      if (files.length) mounts["/photos/"] = path.resolve(env.realPhotos);
      results.environment.photographs = `${files.length} from FACELAB_REAL_PHOTOS, long edge reduced to ${IMAGE_SIZE} px as the app does`;
    }
    for (const [version, directory] of Object.entries(packages)) mounts[`/lib/${version}/`] = directory;
    // Cross-origin isolation is what `performance.measureUserAgentSpecificMemory()` asks for.
    server = await serveStatic(mounts, { isolate: true });
  });

  afterAll(async () => {
    await server?.close();
    const directory = path.join(ARTIFACTS_DIR, "mediapipe-benchmark");
    mkdirSync(directory, { recursive: true });
    // Landmark arrays are large; keep the first output per pose only.
    const slim = {
      ...results,
      runs: results.runs.map((run) => ({
        ...run,
        poses: Object.fromEntries(
          Object.entries(run.poses).map(([name, pose]) => [name, { ...pose, outputs: pose.outputs.slice(0, 1) }]),
        ),
      })),
    };
    writeFileSync(path.join(directory, "results.json"), JSON.stringify(slim));
    writeFileSync(path.join(directory, "report.md"), report());
    console.log(`\n  report: ${path.join(directory, "report.md")}\n`);
  });

  it("describes the packages: files, sizes, API surface, network-capable code", () => {
    for (const [version, directory] of Object.entries(packages)) {
      const files = ["vision_bundle.mjs", "wasm/vision_wasm_internal.js", "wasm/vision_wasm_internal.wasm"];
      const wasmFiles = execFileSync("ls", [path.join(directory, "wasm")], { encoding: "utf8" })
        .trim()
        .split("\n");
      const declarations = readFileSync(path.join(directory, "vision.d.ts"), "utf8").replace(/\r\n/g, "\n");
      const exported = [
        ...declarations.matchAll(
          /^export (?:declare )?(?:abstract )?(class|interface|type|function|const|enum) (\w+)/gm,
        ),
      ].map((match) => `${match[1]} ${match[2]}`);
      // The declarations FaceLab touches, with comments removed, so two builds can be compared as text.
      const used = Object.fromEntries(
        USED_DECLARATIONS.map((name) => {
          const start = declarations.search(
            new RegExp(`^(?:export )?(?:declare )?(?:abstract )?(?:class|interface|type) ${name}[ <=]`, "m"),
          );
          if (start < 0) return [name, null];
          const end = declarations.indexOf("\n}\n", start);
          const semicolon = declarations.indexOf(";\n", start);
          const block = declarations.slice(
            start,
            end > -1 && (declarations.slice(start, semicolon).includes("{") || semicolon < 0) ? end + 2 : semicolon + 1,
          );
          return [
            name,
            block
              .replace(/\/\*[\s\S]*?\*\//g, "")
              .split("\n")
              .map((line) => line.trim())
              .filter(Boolean)
              .join("\n"),
          ];
        }),
      );
      const scan = Object.fromEntries(
        files.map((file) => {
          const bytes = readFileSync(path.join(directory, file));
          const text = bytes.toString("latin1");
          const urls = [
            ...new Set(
              [...text.matchAll(/https?:\/\/[A-Za-z0-9._~:/?#@!$&'*+,;=%-]+/g)].map((match) =>
                match[0].replace(/[.,;:'")]+$/, ""),
              ),
            ),
          ].sort();
          const count = (token: string) => text.split(token).length - 1;
          return [
            file,
            {
              bytes: statSync(path.join(directory, file)).size,
              gzipBytes: gzipSync(bytes).length,
              urls,
              networkApis: {
                "fetch(": count("fetch("),
                XMLHttpRequest: count("XMLHttpRequest"),
                sendBeacon: count("sendBeacon"),
                WebSocket: count("WebSocket"),
                "importScripts(": count("importScripts("),
              },
            },
          ];
        }),
      );
      results.packages[version] = {
        published: (JSON.parse(readFileSync(path.join(directory, "package.json"), "utf8")) as { version: string })
          .version,
        wasmFiles,
        exported,
        used,
        readmeMentionsMetrics: /metrics about the performance and utilization/i.test(
          readFileSync(path.join(directory, "README.md"), "utf8"),
        ),
        scan,
      };
    }
    expect(Object.keys(results.packages)).toEqual(settings.versions);
  });

  it("times start-up and inference, compares the output, watches memory", async () => {
    // Rounds alternate the order of the builds, so drift of the machine does not favour one of them.
    for (let round = 1; round <= settings.rounds; round += 1) {
      const order = round % 2 ? settings.versions : [...settings.versions].reverse();
      for (const delegate of settings.delegates) {
        if (delegate === "GPU" && (settings.skip.has("gpu") || round > 1)) continue;
        for (const version of order) results.runs.push(await runOnce(version, delegate, round));
      }
    }
    expect(results.runs.length).toBeGreaterThan(0);
  });

  it.skipIf(settings.skip.has("webgl"))("creates a GPU-delegate detector in a browser without WebGL", async () => {
    for (const version of settings.versions) {
      const record = { console: {} as Record<string, string[]>, requests: [] as Run["requests"] };
      const browser = await launchBrowser(chrome);
      try {
        const page = await browser.newPage();
        // What a browser with WebGL switched off looks like to a page: no context, for any canvas.
        await page.evaluateOnNewDocument(() => {
          const refuse = <T extends { getContext: (...args: never[]) => unknown }>(prototype: T) => {
            const original = prototype.getContext;
            prototype.getContext = function (this: unknown, type: string, ...rest: unknown[]) {
              return /webgl/i.test(String(type))
                ? null
                : (original as (...args: unknown[]) => unknown).call(this, type, ...rest);
            } as never;
          };
          refuse(HTMLCanvasElement.prototype as never);
          if (typeof OffscreenCanvas !== "undefined") refuse(OffscreenCanvas.prototype as never);
        });
        page.on("console", (message) => (record.console[message.type()] ??= []).push(message.text().slice(0, 200)));
        page.on("pageerror", (error) => (record.console.pageerror ??= []).push(String(error).slice(0, 200)));
        await page.goto(`${server.url}/page.html`);
        await page.waitForFunction("window.__benchReady === true");
        const outcome = (await page.evaluate(
          `(async () => { const api = window.bench; await api.load(${JSON.stringify(version)}); const created = await api.create("GPU"); if (!created.ok) return { created }; await api.prepare(${JSON.stringify({ "yaw 0": imageUrls()["yaw 0"] })}); let detect; try { detect = api.detect("yaw 0", 2, 1); } catch (error) { detect = { error: String(error) }; } return { created, detect: { error: detect.error ?? null, times: detect.times, faces: detect.outputs?.[0]?.faces ?? null } }; })()`,
        )) as Record<string, unknown>;
        results.withoutWebGl.push({ version, ...outcome, console: record.console });
      } catch (error) {
        results.withoutWebGl.push({ version, crashed: String(error).slice(0, 300), console: record.console });
      } finally {
        await browser.close().catch(() => undefined);
      }
    }
    expect(results.withoutWebGl).toHaveLength(settings.versions.length);
  });

  it.skipIf(settings.skip.has("network"))("records every request a loaded detector makes", async () => {
    // Two passes per build. With the browser's normal security a cross-origin report is preceded by a
    // CORS preflight, which is refused here, so the report itself is never sent. With web security
    // off, the report is sent and can be read; it is answered locally and never leaves the machine.
    for (const version of settings.versions) {
      for (const webSecurity of [true, false]) {
        const browser = await launchBrowser(chrome, { args: webSecurity ? [] : ["--disable-web-security"] });
        const foreign: {
          at: number;
          method: string;
          url: string;
          type: string;
          headers: Record<string, string>;
          body: string | null;
          decoded: string[] | null;
        }[] = [];
        const own: Record<string, number> = {};
        try {
          const page = await browser.newPage();
          const origin = new URL(server.url).origin;
          const client = await page.createCDPSession();
          await client.send("Network.enable");
          const started = Date.now();
          client.on("Network.requestWillBeSent", (event) => {
            const url = event.request.url;
            if (url.startsWith(origin) || url.startsWith("data:") || url.startsWith("blob:")) {
              const kind = url.endsWith(".wasm")
                ? "wasm"
                : url.endsWith(".task")
                  ? "model"
                  : /\.(m?js)$/.test(url)
                    ? "script"
                    : url.endsWith(".png")
                      ? "image"
                      : "page";
              own[kind] = (own[kind] ?? 0) + 1;
              return;
            }
          });
          await page.setRequestInterception(true);
          page.on("request", (request) => {
            const url = request.url();
            if (url.startsWith(origin) || url.startsWith("data:") || url.startsWith("blob:"))
              return void request.continue();
            const text = request.postData();
            const body = text === undefined ? null : Buffer.from(text, "latin1");
            const decoded = body ? decodeMessage(body) : null;
            const headers = { ...request.headers() };
            // The key is a constant shipped inside the library; its presence matters, its value does not.
            if (headers["x-goog-api-key"])
              headers["x-goog-api-key"] = `<${headers["x-goog-api-key"].length} characters, constant in the bundle>`;
            const preflight = request.method() === "OPTIONS";
            foreign.push({
              at: Math.round((Date.now() - started) / 1000),
              method: request.method(),
              url,
              type: preflight ? "CORS preflight" : request.resourceType(),
              headers,
              body: body ? body.toString("base64") : null,
              decoded: decoded ? describeMessage(decoded) : null,
            });
            // Never forwarded. A preflight is refused, which is what an unreachable host looks like; a
            // report (only possible with web security off) is accepted so that the logger keeps going.
            if (preflight) void request.abort("internetdisconnected");
            else
              void request.respond({
                status: 200,
                contentType: "text/plain",
                headers: { "access-control-allow-origin": "*" },
                body: "",
              });
          });
          await page.goto(`${server.url}/page.html`);
          await page.waitForFunction("window.__benchReady === true");
          await page.evaluate(
            `(async () => { const api = window.bench; await api.load(${JSON.stringify(version)}); await api.create("CPU"); await api.prepare(${JSON.stringify({ "yaw 0": imageUrls()["yaw 0"], "yaw 90": imageUrls()["yaw 90"] })}); api.detect("yaw 0", 5, 0); api.detect("yaw 90", 2, 0); })()`,
          );
          await new Promise((resolve) => setTimeout(resolve, settings.watchSeconds * 1000));
          const beforeClose = foreign.length;
          await page.evaluate("window.bench.close()");
          await new Promise((resolve) => setTimeout(resolve, 4000));
          results.network.push({
            version,
            webSecurity,
            watchedSeconds: settings.watchSeconds,
            ownOrigin: own,
            foreign,
            sentOnClose: foreign.length - beforeClose,
          });
        } finally {
          await browser.close().catch(() => undefined);
        }
      }
    }
    expect(results.network).toHaveLength(settings.versions.length * 2);
  });
});

// ------------------------------------------------------------------------------------ report

const report = (): string => {
  const lines: string[] = [];
  const push = (...text: string[]) => lines.push(...text);
  const environment = results.environment;
  push(
    "# @mediapipe/tasks-vision benchmark",
    "",
    `Generated ${results.generatedAt} by \`npm run bench:mediapipe\`.`,
    "",
    "The images are renders of one 3D head scan. Agreement between builds says whether they compute the same",
    "thing; it says nothing about accuracy on photographs.",
    "",
    "## Environment",
    "",
    ...Object.entries(environment)
      .filter(([key]) => key !== "settings")
      .map(([key, value]) => `- ${key}: ${String(value)}`),
    `- settings: ${JSON.stringify(environment.settings)}`,
    "",
  );

  push(
    "## Packages",
    "",
    "| | " + settings.versions.join(" | ") + " |",
    "| --- | " + settings.versions.map(() => "---").join(" | ") + " |",
  );
  const pkg = (version: string) =>
    results.packages[version] as {
      wasmFiles: string[];
      exported: string[];
      used: Record<string, string | null>;
      readmeMentionsMetrics: boolean;
      scan: Record<string, { bytes: number; gzipBytes: number; urls: string[]; networkApis: Record<string, number> }>;
    };
  const row = (label: string, value: (version: string) => string) =>
    push(`| ${label} | ${settings.versions.map(value).join(" | ")} |`);
  if (Object.keys(results.packages).length) {
    row("WASM files", (v) => pkg(v).wasmFiles.join(", "));
    for (const file of ["vision_bundle.mjs", "wasm/vision_wasm_internal.js", "wasm/vision_wasm_internal.wasm"]) {
      row(`${file} (MB, gzip MB)`, (v) => `${mb(pkg(v).scan[file].bytes)}, ${mb(pkg(v).scan[file].gzipBytes)}`);
    }
    row("exported declarations", (v) => String(pkg(v).exported.length));
    row("README states that metrics are sent", (v) => (pkg(v).readmeMentionsMetrics ? "yes" : "no"));
    push("");
    const [a, b] = settings.versions;
    if (a && b) {
      const only = (x: string, y: string, pick: (version: string) => string[]) =>
        pick(x).filter((item) => !pick(y).includes(item));
      push(
        `Declarations only in ${a}: ${only(a, b, (v) => pkg(v).exported).join(", ") || "none"}`,
        "",
        `Declarations only in ${b}: ${only(b, a, (v) => pkg(v).exported).join(", ") || "none"}`,
        "",
      );
      push(
        "Declarations FaceLab relies on, compared as text with comments removed:",
        "",
        "| Declaration | Result |",
        "| --- | --- |",
      );
      for (const name of USED_DECLARATIONS) {
        const x = pkg(a).used[name];
        const y = pkg(b).used[name];
        if (x === null || y === null) {
          push(`| \`${name}\` | ${x === null && y === null ? "in neither build" : `only in ${x === null ? b : a}`} |`);
          continue;
        }
        if (x === y) {
          push(`| \`${name}\` | identical |`);
          continue;
        }
        const linesA = x.split("\n");
        const linesB = y.split("\n");
        const onlyA = linesA.filter((line) => !linesB.includes(line));
        const onlyB = linesB.filter((line) => !linesA.includes(line));
        push(
          `| \`${name}\` | differs — only in ${a}: ${onlyA.map((line) => `\`${line.slice(0, 110)}\``).join(", ") || "nothing"}; only in ${b}: ${onlyB.map((line) => `\`${line.slice(0, 110)}\``).join(", ") || "nothing"} |`,
        );
      }
      push("");
    }
    push("### Addresses and network APIs found in the shipped files", "");
    for (const version of settings.versions) {
      for (const [file, scan] of Object.entries(pkg(version).scan)) {
        // Minified code and binaries contain fragments that merely look like addresses; a host needs a dot.
        const hosts = [
          ...new Set(
            scan.urls.map((url) => {
              try {
                return new URL(url).hostname;
              } catch {
                return "";
              }
            }),
          ),
        ]
          .filter((host) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(host))
          .sort();
        push(
          `- **${version}** \`${file}\`: hosts ${hosts.length ? hosts.join(", ") : "none"}; ${
            Object.entries(scan.networkApis)
              .filter(([, count]) => count > 0)
              .map(([name, count]) => `${name} × ${count}`)
              .join(", ") || "no network API"
          }`,
        );
      }
    }
    push("");
  }

  const runsOf = (version: string, delegate: string) =>
    results.runs.filter((run) => run.version === version && run.delegate === delegate);
  push(
    "## Timing",
    "",
    "Milliseconds. A new browser per run; `cold start` = import + WASM + model + graph. Steady state: frontal image, after a warm-up.",
    "",
  );
  push(
    "| Build | Delegate | Round | import | fileset | create | cold start | first inference | steady median | p90 | min | max | re-create | errors |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
  );
  for (const delegate of settings.delegates) {
    for (const version of settings.versions) {
      for (const run of runsOf(version, delegate)) {
        push(
          `| ${version} | ${delegate} | ${run.round} | ${ms(run.importMs)} | ${ms(run.created.filesetMs)} | ${ms(run.created.createMs)} | ${ms(run.importMs + run.created.filesetMs + run.created.createMs)} | ${ms(run.firstInferenceMs)} | ${run.steady.length ? ms(median(run.steady)) : "—"} | ${run.steady.length ? ms(percentile(run.steady, 90)) : "—"} | ${run.steady.length ? ms(Math.min(...run.steady)) : "—"} | ${run.steady.length ? ms(Math.max(...run.steady)) : "—"} | ${ms(run.recreateMs)} | ${run.errors.join("; ") || "none"} |`,
        );
      }
    }
  }
  push("");

  push(
    "## Memory",
    "",
    "`page` is `performance.measureUserAgentSpecificMemory()` (JS, WASM and DOM of the page; first round only), `JS heap` comes from the DevTools protocol, `process tree` is the resident memory of the browser and its children.",
    "",
  );
  push(
    "| Build | Delegate | Round | Moment | page (MB) | JS heap (MB) | process tree (MB) |",
    "| --- | --- | ---: | --- | ---: | ---: | ---: |",
  );
  for (const run of results.runs)
    for (const point of run.memory)
      push(
        `| ${run.version} | ${run.delegate} | ${run.round} | ${point.label} | ${mb(point.pageBytes)} | ${mb(point.jsHeapBytes)} | ${point.processTreeMb === null ? "—" : point.processTreeMb.toFixed(0)} |`,
      );
  push("");

  const [first, second] = settings.versions;
  if (first && second) {
    push(
      `## Output: ${first} against ${second}`,
      "",
      "Distance between the 478 mesh points of the two builds on the same image, in pixels of the 1024 px image (for photographs: normalised coordinates × 1024).",
      "",
    );
    for (const delegate of settings.delegates) {
      const a = runsOf(first, delegate)[0];
      const b = runsOf(second, delegate)[0];
      if (!a || !b) continue;
      push(
        `### ${delegate} delegate`,
        "",
        `| Pose | ${first} | ${second} | max distance (px) | mean distance (px) | matrix identical |`,
        "| --- | --- | --- | ---: | ---: | --- |",
      );
      for (const name of imageNames()) {
        const x = a.poses[name]?.outputs[0];
        const y = b.poses[name]?.outputs[0];
        const outcome = (output: DetectOutput | undefined, pose: DetectResult | undefined) =>
          pose?.error ? `error` : !output ? "—" : output.faces ? `face, ${output.blendshapes} blendshapes` : "no face";
        const d = landmarkDistance(x?.landmarks ?? null, y?.landmarks ?? null);
        const sameMatrix =
          x?.matrix && y?.matrix
            ? x.matrix.every((value, index) => Math.abs(value - y.matrix![index]) < 1e-4)
              ? "yes"
              : "no"
            : "—";
        push(
          `| ${name} | ${outcome(x, a.poses[name])} | ${outcome(y, b.poses[name])} | ${d ? d.max.toFixed(3) : "—"} | ${d ? d.mean.toFixed(3) : "—"} | ${sameMatrix} |`,
        );
      }
      push("");
    }
  }

  push(
    "## Repeatability",
    "",
    "Largest distance, over all poses with a face, between repeated detections of the same image.",
    "",
    "| Build | Delegate | same detector, 3 runs (px) | fresh browser, round 1 vs 2 (px) | CPU vs GPU (px) |",
    "| --- | --- | ---: | ---: | ---: |",
  );
  for (const delegate of settings.delegates) {
    for (const version of settings.versions) {
      const runs = runsOf(version, delegate);
      if (!runs.length) continue;
      const within = Math.max(
        0,
        ...runs.flatMap((run) =>
          Object.values(run.poses).flatMap((pose) =>
            pose.outputs
              .slice(1)
              .map((output) => landmarkDistance(pose.outputs[0]?.landmarks ?? null, output.landmarks)?.max ?? 0),
          ),
        ),
      );
      const across =
        runs.length > 1
          ? Math.max(
              0,
              ...imageNames().map(
                (name) =>
                  landmarkDistance(
                    runs[0].poses[name]?.outputs[0]?.landmarks ?? null,
                    runs[1].poses[name]?.outputs[0]?.landmarks ?? null,
                  )?.max ?? 0,
              ),
            )
          : null;
      const other = runsOf(version, delegate === "CPU" ? "GPU" : "CPU")[0];
      const delegates = other
        ? Math.max(
            0,
            ...imageNames().map(
              (name) =>
                landmarkDistance(
                  runs[0].poses[name]?.outputs[0]?.landmarks ?? null,
                  other.poses[name]?.outputs[0]?.landmarks ?? null,
                )?.max ?? 0,
            ),
          )
        : null;
      push(
        `| ${version} | ${delegate} | ${within.toFixed(4)} | ${across === null ? "—" : across.toFixed(4)} | ${delegates === null ? "—" : delegates.toFixed(3)} |`,
      );
    }
  }
  push("");

  push("## Console output per build", "");
  for (const delegate of settings.delegates) {
    for (const version of settings.versions) {
      const run = runsOf(version, delegate)[0];
      if (!run) continue;
      push(
        `- **${version}, ${delegate}**: ${
          Object.entries(run.console)
            .map(([level, entries]) => `${level} × ${entries.length}`)
            .join(", ") || "nothing"
        }`,
      );
      for (const [level, entries] of Object.entries(run.console))
        for (const text of [...new Set(entries)].slice(0, 6))
          push(`  - \`[${level}] ${text.replace(/`/g, "'").slice(0, 160)}\``);
    }
  }
  push("");

  if (results.withoutWebGl.length) {
    push(
      "## GPU delegate in a browser without WebGL",
      "",
      'Every `getContext("webgl…")` returns null, as with WebGL switched off.',
      "",
    );
    for (const entry of results.withoutWebGl)
      push(
        `- **${String(entry.version)}**: \`${JSON.stringify({ created: entry.created, detect: entry.detect, crashed: entry.crashed }).slice(0, 600)}\``,
        `  - console: ${
          Object.entries((entry.console ?? {}) as Record<string, string[]>)
            .map(
              ([level, items]) =>
                `${level} × ${items.length}${level === "error" || level === "warn" || level === "pageerror" ? ` (${[...new Set(items)].slice(0, 2).join(" | ").slice(0, 220)})` : ""}`,
            )
            .join(", ") || "nothing"
        }`,
      );
    push("");
  }

  if (results.network.length) {
    push(
      "## Network",
      "",
      "Requests to the benchmark's own server are counted by kind. Every other request is listed; none was forwarded.",
      "",
    );
    for (const entry of results.network as {
      version: string;
      webSecurity: boolean;
      watchedSeconds: number;
      ownOrigin: Record<string, number>;
      sentOnClose: number;
      foreign: {
        at: number;
        method: string;
        url: string;
        type: string;
        headers: Record<string, string>;
        body: string | null;
        decoded: string[] | null;
      }[];
    }[]) {
      push(
        `### ${entry.version}, web security ${entry.webSecurity ? "on (as in any browser)" : "off (so that the report can be read)"}`,
        "",
        `Own server: ${Object.entries(entry.ownOrigin)
          .map(([kind, count]) => `${kind} × ${count}`)
          .join(", ")}. Watched for ${entry.watchedSeconds} s after 7 inferences, then closed the detector.`,
        "",
      );
      if (!entry.foreign.length) {
        push("No request to any other host.", "");
        continue;
      }
      push("| t (s) | Method | URL | Type | Body (bytes) |", "| ---: | --- | --- | --- | ---: |");
      for (const request of entry.foreign)
        push(
          `| ${request.at} | ${request.method} | ${request.url} | ${request.type} | ${request.body ? Buffer.from(request.body, "base64").length : 0} |`,
        );
      push("", `Sent when the detector was closed: ${entry.sentOnClose}.`, "");
      const withBody = entry.foreign.filter((request) => request.body);
      if (withBody.length) {
        push(
          "Request headers of the first report:",
          "",
          "```",
          ...Object.entries(withBody[0].headers).map(([name, value]) => `${name}: ${value}`),
          "```",
          "",
        );
        withBody.forEach((request, index) =>
          push(
            `Body ${index + 1} at t = ${request.at} s, decoded without a schema (field numbers, not names):`,
            "",
            "```",
            ...(request.decoded ?? [`<not a protobuf message: ${request.body}>`]),
            "```",
            "",
          ),
        );
      }
    }
  }
  return lines.join("\n");
};

/**
 * What a page asks the network for, and control over it.
 *
 * The harness serves the landmark model itself (the repository does not ship it) and keeps every
 * third-party request inside the machine: a request to a foreign host is recorded and then either
 * failed or answered with an empty 200, never forwarded.
 */
import { readFileSync } from "node:fs";
import type { HTTPRequest, Page } from "puppeteer-core";

export type RequestKind = "app" | "model" | "model-cdn" | "telemetry" | "other";

export interface RecordedRequest {
  kind: RequestKind;
  method: string;
  url: string;
  /** Request body, when there is one. Binary bodies are kept as bytes. */
  body?: Buffer;
  headers: Record<string, string>;
  at: number;
}

export const MODEL_PATH_SUFFIX = "/models/face_landmarker.task";
export const MODEL_CDN_HOST = "storage.googleapis.com";
/** Usage-metrics endpoint of `@mediapipe/tasks-vision` 1.x. */
export const TELEMETRY_HOST = "odml.pa.googleapis.com";

export const classify = (url: string, origin: string): RequestKind => {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "other";
  }
  if (parsed.protocol === "data:" || parsed.protocol === "blob:") return "app";
  if (parsed.pathname.endsWith(MODEL_PATH_SUFFIX) && parsed.origin === origin) return "model";
  if (parsed.host === TELEMETRY_HOST) return "telemetry";
  if (parsed.host === MODEL_CDN_HOST) return "model-cdn";
  return parsed.origin === origin ? "app" : "other";
};

export interface NetworkControl {
  requests: RecordedRequest[];
  /** `available` serves the pinned model; `missing` answers 404, as a fresh checkout does. */
  model: "available" | "missing";
  /** What a foreign host answers: `offline` fails the request, `accept` returns an empty 200. */
  foreign: "offline" | "accept";
  of(kind: RequestKind): RecordedRequest[];
  clear(): void;
  /**
   * Holds every answer for the model until the returned function is called. A detector that has
   * not loaded the model yet then stays "running" for exactly as long as a test needs — the only
   * way to do something *during* a run, because inference itself blocks the page.
   */
  holdModel(): () => void;
}

const bodyOf = async (request: HTTPRequest): Promise<Buffer | undefined> => {
  if (!request.hasPostData()) return undefined;
  const text = request.postData() ?? (await request.fetchPostData().catch(() => undefined));
  // Puppeteer hands binary bodies over as a "binary string": one char per byte.
  return text === undefined ? undefined : Buffer.from(text, "latin1");
};

/**
 * Routes every request of `page`. `origin` is the app's own origin; everything else is third party.
 * Call before the first navigation.
 */
export const controlNetwork = async (page: Page, origin: string, modelFile: string): Promise<NetworkControl> => {
  const model = readFileSync(modelFile);
  let modelGate: Promise<void> = Promise.resolve();
  const control: NetworkControl = {
    requests: [],
    model: "available",
    foreign: "offline",
    of: (kind) => control.requests.filter((request) => request.kind === kind),
    clear: () => {
      control.requests.length = 0;
    },
    holdModel: () => {
      let release: () => void = () => undefined;
      modelGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return release;
    },
  };
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    void (async () => {
      const url = request.url();
      const kind = classify(url, origin);
      if (kind !== "app") {
        control.requests.push({
          kind,
          method: request.method(),
          url,
          body: await bodyOf(request),
          headers: request.headers(),
          at: Date.now(),
        });
      }
      if (request.isInterceptResolutionHandled()) return;
      if (kind === "model") {
        await modelGate;
        if (request.isInterceptResolutionHandled()) return;
        if (control.model === "missing")
          return request.respond({ status: 404, contentType: "text/html", body: "<!doctype html><title>404</title>" });
        const headers = { "content-type": "application/octet-stream", "content-length": String(model.length) };
        return request.method() === "HEAD"
          ? request.respond({ status: 200, headers })
          : request.respond({ status: 200, headers, body: model });
      }
      if (kind === "app") return request.continue();
      if (control.foreign === "accept" && kind === "telemetry") {
        return request.respond({
          status: 200,
          contentType: "text/plain",
          headers: { "access-control-allow-origin": "*" },
          body: "",
        });
      }
      return request.abort("internetdisconnected");
    })().catch(() => undefined);
  });
  return control;
};

export interface ConsoleEntry {
  level: string;
  text: string;
}

/** Console output and uncaught errors of a page, with the level the page used. */
export const recordConsole = (page: Page): ConsoleEntry[] => {
  const entries: ConsoleEntry[] = [];
  page.on("console", (message) => entries.push({ level: message.type(), text: message.text() }));
  page.on("pageerror", (error) =>
    entries.push({ level: "pageerror", text: error instanceof Error ? error.message : String(error) }),
  );
  return entries;
};

/**
 * Error-level output that the application is responsible for. The browser's own "Failed to load
 * resource" lines for requests this harness refused on purpose are not the application's doing.
 */
export const applicationErrors = (entries: readonly ConsoleEntry[]): ConsoleEntry[] =>
  entries.filter(
    (entry) => (entry.level === "error" || entry.level === "pageerror") && !/^Failed to load resource/.test(entry.text),
  );

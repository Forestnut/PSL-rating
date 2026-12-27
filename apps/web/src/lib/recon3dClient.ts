/**
 * Seamless, provider-agnostic HTTP client for an optional external 3D face reconstruction worker.
 *
 * Legacy sync contract (kept for backward compatibility):
 * - `GET {endpoint}/health` -> 2xx JSON health check
 * - `POST {endpoint}/reconstruct` -> `multipart/form-data` with PNG views (`views`), returning binary `.ply`/`.glb`
 *
 * Portable async job contract (`Recon3DProvider`):
 * - `GET {endpoint}/health` -> engine/GPU/weights status JSON
 * - `POST {endpoint}/v1/reconstruct` -> `multipart/form-data` (`views` or `.zip`), returns `202 Accepted` `{ job_id, ... }`
 * - `GET {endpoint}/v1/jobs/{job_id}` -> `{ job_id, status, progress, stage, message, telemetry, mesh_url, error }`
 * - `GET {endpoint}/v1/jobs/{job_id}/mesh` -> binary `.ply` / `.glb` with `X-Recon-*` telemetry headers
 *
 * Zero-friction fallback: whenever no endpoint is configured, `/health` fails, or reconstruction
 * errors/times out, legacy `reconstructFace3d` returns `{ status: "fallback" }` so the app stays
 * 100% functional on the local browser engine ($0).
 */
import type { MeshModelFormat } from "@/components/results/meshModelLoader";
import { pickLocale, type Locale } from "@/lib/i18n";

export interface Recon3dMetadata {
  engine: string;
  format: MeshModelFormat;
  durationMs: number | null;
  peakVramMb: number | null;
  colored?: boolean;
  directCoveragePct?: number | null;
  colorMode?: string | null;
}

export type Recon3dResult =
  | { status: "ok"; buffer: ArrayBuffer; metadata: Recon3dMetadata }
  | {
      status: "fallback";
      reason: "not-configured" | "unhealthy" | "invalid-input" | "network-error" | "server-error" | "timeout";
      message: string;
    };

export type Recon3dJobStatus = "queued" | "preprocessing" | "inferring" | "coloring" | "completed" | "failed";

export interface Recon3dTelemetry {
  durationMs?: number | null;
  peakVramMb?: number | null;
  colored?: boolean | null;
  colorMode?: string | null;
  directCoveragePct?: number | null;
  vertexCount?: number | null;
  faceCount?: number | null;
  stages?: Array<{ stage: string; duration_s?: number; peak_vram_mb?: number | null }>;
}

export interface Recon3dJobSnapshot {
  jobId: string;
  status: Recon3dJobStatus;
  progress: number;
  stage: string;
  message: string;
  telemetry: Recon3dTelemetry | null;
  meshUrl: string | null;
  error: string | null;
  expiresAt: string | null;
}

export interface Recon3dHealthInfo {
  ok: boolean;
  engine: string;
  ready: boolean;
  gpuAvailable: boolean;
  gpuName: string | null;
  weightsReady: boolean;
  authRequired: boolean;
  activeJobs: number;
  maxJobsPerHour: number | null;
}

export interface Recon3dMeshDownload {
  buffer: ArrayBuffer;
  fileName: string;
  metadata: Recon3dMetadata;
}

export interface Recon3dClientOptions {
  /** Override endpoint URL (defaults to `VITE_RECON3D_WORKER_URL` then `VITE_RECON3D_URL`). */
  endpoint?: string | null;
  /** Optional Bearer token for cost-protected workers. */
  token?: string | null;
  /** Fetch implementation override for testing. */
  fetchImpl?: typeof fetch;
  /** Health probe timeout in milliseconds. */
  healthTimeoutMs?: number;
  /** Reconstruction request timeout in milliseconds. */
  reconstructTimeoutMs?: number;
  /** Optional caller AbortSignal for cancellation. */
  signal?: AbortSignal;
}

export interface Recon3dPollOptions extends Recon3dClientOptions {
  /** Poll interval in milliseconds (default 1500 ms). */
  intervalMs?: number;
  /** Maximum polling duration in milliseconds (default 10 min). */
  timeoutMs?: number;
  /** Callback invoked after each job snapshot update. */
  onUpdate?: (snapshot: Recon3dJobSnapshot) => void;
}

/** Provider-agnostic interface so the 3D engine or cloud vendor can be swapped without touching UI. */
export interface Recon3DProvider {
  readonly endpoint: string | null;
  health(signal?: AbortSignal): Promise<Recon3dHealthInfo>;
  submitViews(
    views: readonly Blob[] | Blob,
    options?: { manifest?: unknown; filenames?: readonly string[]; signal?: AbortSignal },
  ): Promise<Recon3dJobSnapshot>;
  pollJob(
    jobId: string,
    options?: {
      intervalMs?: number;
      timeoutMs?: number;
      signal?: AbortSignal;
      onUpdate?: (snapshot: Recon3dJobSnapshot) => void;
    },
  ): Promise<Recon3dJobSnapshot>;
  downloadMesh(jobId: string, signal?: AbortSignal): Promise<Recon3dMeshDownload>;
}

export class Recon3dApiError extends Error {
  readonly status: number;
  readonly retryAfterSeconds: number | null;

  constructor(message: string, status: number, retryAfterSeconds: number | null = null) {
    super(message);
    this.name = "Recon3dApiError";
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export const RECON3D_SESSION_URL_KEY = "facelab.recon3d.workerUrl";
export const RECON3D_SESSION_TOKEN_KEY = "facelab.recon3d.workerToken";

const HEALTH_TIMEOUT_DEFAULT_MS = 3_500;
const RECONSTRUCT_TIMEOUT_DEFAULT_MS = 120_000;
const POLL_INTERVAL_DEFAULT_MS = 1_500;
const POLL_TIMEOUT_DEFAULT_MS = 600_000;

export function normalizeRecon3dEndpoint(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin + parsed.pathname.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export function resolveRecon3dEndpoint(override?: string | null): string | null {
  const explicit = normalizeRecon3dEndpoint(override);
  if (explicit) return explicit;
  if (typeof import.meta !== "undefined" && import.meta.env) {
    const workerEnv = normalizeRecon3dEndpoint(import.meta.env.VITE_RECON3D_WORKER_URL as string | undefined);
    if (workerEnv) return workerEnv;
    const legacyEnv = normalizeRecon3dEndpoint(import.meta.env.VITE_RECON3D_URL as string | undefined);
    if (legacyEnv) return legacyEnv;
  }
  return null;
}

/** Reads dev worker URL / token from `sessionStorage` safely (SSR returns empty strings). */
export function loadSessionRecon3dConfig(): { url: string; token: string } {
  if (typeof window === "undefined") return { url: "", token: "" };
  try {
    return {
      url: window.sessionStorage.getItem(RECON3D_SESSION_URL_KEY) ?? "",
      token: window.sessionStorage.getItem(RECON3D_SESSION_TOKEN_KEY) ?? "",
    };
  } catch {
    return { url: "", token: "" };
  }
}

/** Saves dev worker URL / token into `sessionStorage` safely (never persists secret tokens to localStorage). */
export function saveSessionRecon3dConfig(config: { url?: string; token?: string }): void {
  if (typeof window === "undefined") return;
  try {
    if (config.url !== undefined) {
      const normalized = config.url.trim();
      if (normalized) window.sessionStorage.setItem(RECON3D_SESSION_URL_KEY, normalized);
      else window.sessionStorage.removeItem(RECON3D_SESSION_URL_KEY);
    }
    if (config.token !== undefined) {
      const token = config.token.trim();
      if (token) window.sessionStorage.setItem(RECON3D_SESSION_TOKEN_KEY, token);
      else window.sessionStorage.removeItem(RECON3D_SESSION_TOKEN_KEY);
    }
  } catch {
    /* ignore storage quota or privacy-mode restrictions */
  }
}

/** Resolves effective worker endpoint and optional token from explicit override, env, or sessionStorage. */
export function resolveActiveWorkerConfig(override?: { url?: string | null; token?: string | null }): {
  endpoint: string | null;
  token: string | null;
} {
  const session = loadSessionRecon3dConfig();
  const endpoint = resolveRecon3dEndpoint(override?.url || session.url || undefined);
  const rawToken = override?.token !== undefined ? override.token : session.token;
  const token = rawToken && rawToken.trim() ? rawToken.trim() : null;
  return { endpoint, token };
}

/** Returns concise localized Polish/English label for a worker job status. */
export function describeRecon3dStage(status: Recon3dJobStatus, locale: Locale = "en"): string {
  const L = (en: string, pl: string) => pickLocale(locale, { en, pl });
  switch (status) {
    case "queued":
      return L("Queued on GPU worker…", "W kolejce na workerze GPU…");
    case "preprocessing":
      return L("Preparing views & face tracking…", "Przygotowanie ujęć i geometrii twarzy…");
    case "inferring":
      return L("Reconstructing 3D face mesh…", "Rekonstrukcja siatki 3D twarzy…");
    case "coloring":
      return L("Baking multi-view colors…", "Nakładanie kolorów z widoków…");
    case "completed":
      return L("3D model ready!", "Model 3D gotowy!");
    case "failed":
      return L("Reconstruction failed.", "Rekonstrukcja nie powiodła się.");
  }
}

function parseOptionalNumber(value: string | number | null | undefined): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (!value) return null;
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : null;
}

function parseOptionalBool(value: string | null): boolean | undefined {
  if (!value) return undefined;
  const low = value.trim().toLowerCase();
  if (low === "true" || low === "1" || low === "yes") return true;
  if (low === "false" || low === "0" || low === "no") return false;
  return undefined;
}

function formatFromContentType(contentType: string | null, buffer: ArrayBuffer): MeshModelFormat {
  const ct = (contentType ?? "").toLowerCase();
  if (ct.includes("gltf-binary") || ct.includes("glb")) return "glb";
  if (buffer.byteLength >= 4 && new DataView(buffer, 0, 4).getUint32(0, true) === 0x46546c67) return "glb";
  return "ply";
}

function authHeaders(token: string | null | undefined): HeadersInit {
  if (!token || !token.trim()) return {};
  return { Authorization: `Bearer ${token.trim()}` };
}

function mergeSignals(timeoutMs: number, externalSignal?: AbortSignal): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException("Request timed out", "TimeoutError"));
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason ?? new DOMException("Aborted", "AbortError"));
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    },
  };
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<Response> {
  const { signal, cleanup } = mergeSignals(timeoutMs, externalSignal);
  try {
    return await fetchImpl(url, { ...init, signal });
  } finally {
    cleanup();
  }
}

async function parseErrorDetail(res: Response): Promise<string> {
  try {
    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const data = (await res.json()) as { detail?: unknown; error?: unknown; message?: unknown };
      const raw = data.detail ?? data.error ?? data.message;
      if (typeof raw === "string" && raw.trim()) return raw.trim();
    }
    const text = await res.text();
    if (text.trim()) return text.trim().slice(0, 280);
  } catch {
    /* ignore body decode errors */
  }
  return `HTTP ${res.status}`;
}

function normalizeJobSnapshot(raw: Record<string, unknown>, endpoint: string): Recon3dJobSnapshot {
  const jobId = String(raw.job_id ?? raw.jobId ?? "");
  const statusRaw = String(raw.status ?? "queued").toLowerCase();
  const validStatuses: Recon3dJobStatus[] = ["queued", "preprocessing", "inferring", "coloring", "completed", "failed"];
  const status: Recon3dJobStatus = validStatuses.includes(statusRaw as Recon3dJobStatus)
    ? (statusRaw as Recon3dJobStatus)
    : "queued";
  const progressRaw = Number(raw.progress ?? 0);
  const progress = Number.isFinite(progressRaw) ? Math.max(0, Math.min(100, progressRaw)) : 0;
  const rawMeshUrl =
    typeof raw.mesh_url === "string" ? raw.mesh_url : typeof raw.meshUrl === "string" ? raw.meshUrl : null;
  const meshUrl = rawMeshUrl
    ? rawMeshUrl.startsWith("http://") || rawMeshUrl.startsWith("https://")
      ? rawMeshUrl
      : `${endpoint}${rawMeshUrl.startsWith("/") ? "" : "/"}${rawMeshUrl}`
    : null;
  const telRaw = raw.telemetry && typeof raw.telemetry === "object" ? (raw.telemetry as Record<string, unknown>) : null;
  const telemetry: Recon3dTelemetry | null = telRaw
    ? {
        durationMs: parseOptionalNumber(telRaw.duration_ms as number | string | null | undefined),
        peakVramMb: parseOptionalNumber(telRaw.peak_vram_mb as number | string | null | undefined),
        colored: typeof telRaw.colored === "boolean" ? telRaw.colored : null,
        colorMode: typeof telRaw.color_mode === "string" ? telRaw.color_mode : null,
        directCoveragePct: parseOptionalNumber(telRaw.direct_coverage_pct as number | string | null | undefined),
        vertexCount: parseOptionalNumber(telRaw.vertex_count as number | string | null | undefined),
        faceCount: parseOptionalNumber(telRaw.face_count as number | string | null | undefined),
        stages: Array.isArray(telRaw.stages)
          ? (telRaw.stages as Array<{ stage: string; duration_s?: number; peak_vram_mb?: number | null }>)
          : undefined,
      }
    : null;

  return {
    jobId,
    status,
    progress,
    stage: String(raw.stage ?? status),
    message: String(raw.message ?? ""),
    telemetry,
    meshUrl,
    error: typeof raw.error === "string" ? raw.error : null,
    expiresAt: typeof raw.expires_at === "string" ? raw.expires_at : null,
  };
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function checkRecon3dHealth(options: Recon3dClientOptions = {}): Promise<boolean> {
  const endpoint = resolveRecon3dEndpoint(options.endpoint);
  if (!endpoint) return false;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (!fetchImpl) return false;
  try {
    const res = await fetchWithTimeout(
      fetchImpl,
      `${endpoint}/health`,
      { method: "GET" },
      options.healthTimeoutMs ?? HEALTH_TIMEOUT_DEFAULT_MS,
      options.signal,
    );
    return res.ok;
  } catch {
    return false;
  }
}

/** Fetches structured `/health` telemetry from a portable `Recon3DProvider` worker. */
export async function fetchRecon3dHealthInfo(options: Recon3dClientOptions = {}): Promise<Recon3dHealthInfo> {
  const endpoint = resolveRecon3dEndpoint(options.endpoint);
  if (!endpoint) throw new Recon3dApiError("No 3D worker endpoint configured.", 0);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (!fetchImpl) throw new Recon3dApiError("Fetch API unavailable.", 0);

  const res = await fetchWithTimeout(
    fetchImpl,
    `${endpoint}/health`,
    { method: "GET" },
    options.healthTimeoutMs ?? HEALTH_TIMEOUT_DEFAULT_MS,
    options.signal,
  );
  if (!res.ok) {
    throw new Recon3dApiError(await parseErrorDetail(res), res.status);
  }
  const data = (await res.json()) as Record<string, unknown>;
  return {
    ok: Boolean(data.ok ?? true),
    engine: String(data.engine ?? "unknown"),
    ready: Boolean(data.ready ?? data.ok ?? true),
    gpuAvailable: Boolean(data.gpu_available ?? false),
    gpuName: typeof data.gpu_name === "string" ? data.gpu_name : null,
    weightsReady: Boolean(data.weights_ready ?? false),
    authRequired: Boolean(data.auth_required ?? false),
    activeJobs: Number(data.active_jobs ?? 0) || 0,
    maxJobsPerHour: parseOptionalNumber(data.max_jobs_per_hour as number | string | null | undefined),
  };
}

/**
 * Submits 16 PNG views (or a `.zip` archive) to `POST /v1/reconstruct` and returns the queued job snapshot.
 */
export async function submitViews(
  views: readonly Blob[] | Blob,
  options: Recon3dClientOptions & { manifest?: unknown; filenames?: readonly string[] } = {},
): Promise<Recon3dJobSnapshot> {
  const endpoint = resolveRecon3dEndpoint(options.endpoint);
  if (!endpoint) throw new Recon3dApiError("No 3D worker endpoint configured.", 0);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (!fetchImpl) throw new Recon3dApiError("Fetch API unavailable.", 0);

  const form = new FormData();
  if (views instanceof Blob) {
    form.append("archive", views, "capture16.zip");
  } else {
    if (views.length === 0) throw new Recon3dApiError("No views provided.", 400);
    views.forEach((blob, index) => {
      const name = options.filenames?.[index] ?? `${String(index).padStart(5, "0")}.png`;
      form.append("views", blob, name);
    });
  }
  if (options.manifest !== undefined) {
    form.append(
      "manifest",
      new Blob([JSON.stringify(options.manifest)], { type: "application/json" }),
      "manifest.json",
    );
  }

  const res = await fetchWithTimeout(
    fetchImpl,
    `${endpoint}/v1/reconstruct`,
    { method: "POST", headers: authHeaders(options.token), body: form },
    options.reconstructTimeoutMs ?? RECONSTRUCT_TIMEOUT_DEFAULT_MS,
    options.signal,
  );
  if (!res.ok) {
    const retryAfter = parseOptionalNumber(res.headers.get("retry-after"));
    throw new Recon3dApiError(await parseErrorDetail(res), res.status, retryAfter);
  }
  const data = (await res.json()) as Record<string, unknown>;
  return normalizeJobSnapshot(data, endpoint);
}

/** Fetches a single job status snapshot from `GET /v1/jobs/{jobId}`. */
export async function getRecon3dJob(jobId: string, options: Recon3dClientOptions = {}): Promise<Recon3dJobSnapshot> {
  const endpoint = resolveRecon3dEndpoint(options.endpoint);
  if (!endpoint) throw new Recon3dApiError("No 3D worker endpoint configured.", 0);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (!fetchImpl) throw new Recon3dApiError("Fetch API unavailable.", 0);

  const res = await fetchWithTimeout(
    fetchImpl,
    `${endpoint}/v1/jobs/${encodeURIComponent(jobId)}`,
    { method: "GET", headers: authHeaders(options.token) },
    options.healthTimeoutMs ?? HEALTH_TIMEOUT_DEFAULT_MS * 2,
    options.signal,
  );
  if (!res.ok) {
    throw new Recon3dApiError(await parseErrorDetail(res), res.status);
  }
  const data = (await res.json()) as Record<string, unknown>;
  return normalizeJobSnapshot(data, endpoint);
}

/** Polls `GET /v1/jobs/{jobId}` until `completed` or `failed`, respecting `AbortSignal`. */
export async function pollJob(jobId: string, options: Recon3dPollOptions = {}): Promise<Recon3dJobSnapshot> {
  const intervalMs = Math.max(50, options.intervalMs ?? POLL_INTERVAL_DEFAULT_MS);
  const timeoutMs = Math.max(100, options.timeoutMs ?? POLL_TIMEOUT_DEFAULT_MS);
  const startedAt = Date.now();

  while (true) {
    if (options.signal?.aborted) {
      throw options.signal.reason ?? new DOMException("Aborted", "AbortError");
    }
    const snapshot = await getRecon3dJob(jobId, options);
    options.onUpdate?.(snapshot);
    if (snapshot.status === "completed" || snapshot.status === "failed") {
      return snapshot;
    }
    if (Date.now() - startedAt >= timeoutMs) {
      throw new Recon3dApiError("3D reconstruction job timed out.", 408);
    }
    await sleepAbortable(intervalMs, options.signal);
  }
}

/** Downloads the finished binary `.ply`/`.glb` mesh from `GET /v1/jobs/{jobId}/mesh`. */
export async function downloadMesh(jobId: string, options: Recon3dClientOptions = {}): Promise<Recon3dMeshDownload> {
  const endpoint = resolveRecon3dEndpoint(options.endpoint);
  if (!endpoint) throw new Recon3dApiError("No 3D worker endpoint configured.", 0);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (!fetchImpl) throw new Recon3dApiError("Fetch API unavailable.", 0);

  const res = await fetchWithTimeout(
    fetchImpl,
    `${endpoint}/v1/jobs/${encodeURIComponent(jobId)}/mesh`,
    { method: "GET", headers: authHeaders(options.token) },
    options.reconstructTimeoutMs ?? RECONSTRUCT_TIMEOUT_DEFAULT_MS,
    options.signal,
  );
  if (!res.ok) {
    throw new Recon3dApiError(await parseErrorDetail(res), res.status);
  }
  const buffer = await res.arrayBuffer();
  if (buffer.byteLength === 0) {
    throw new Recon3dApiError("Worker returned an empty mesh payload.", 502);
  }
  const format = formatFromContentType(res.headers.get("content-type"), buffer);
  const colored = parseOptionalBool(res.headers.get("x-recon-colored"));
  const disposition = res.headers.get("content-disposition") ?? "";
  const match = disposition.match(/filename="?([^";]+)"?/i);
  const fileName = match?.[1] ?? (colored ? `result_colored.${format}` : `result.${format}`);

  return {
    buffer,
    fileName,
    metadata: {
      engine: res.headers.get("x-recon-engine") || "unknown",
      format,
      durationMs: parseOptionalNumber(res.headers.get("x-recon-time-ms")),
      peakVramMb: parseOptionalNumber(res.headers.get("x-recon-peak-vram-mb")),
      ...(colored !== undefined ? { colored } : {}),
      colorMode: res.headers.get("x-recon-color-mode"),
      directCoveragePct: parseOptionalNumber(res.headers.get("x-recon-direct-coverage-pct")),
    },
  };
}

/** Creates a portable `Recon3DProvider` instance bound to an HTTP worker endpoint and optional token. */
export function createHttpRecon3DProvider(baseOptions: Recon3dClientOptions = {}): Recon3DProvider {
  const endpoint = resolveRecon3dEndpoint(baseOptions.endpoint);
  return {
    endpoint,
    health: (signal) => fetchRecon3dHealthInfo({ ...baseOptions, endpoint, signal }),
    submitViews: (views, opts) =>
      submitViews(views, {
        ...baseOptions,
        endpoint,
        manifest: opts?.manifest,
        filenames: opts?.filenames,
        signal: opts?.signal,
      }),
    pollJob: (jobId, opts) =>
      pollJob(jobId, {
        ...baseOptions,
        endpoint,
        intervalMs: opts?.intervalMs,
        timeoutMs: opts?.timeoutMs,
        signal: opts?.signal,
        onUpdate: opts?.onUpdate,
      }),
    downloadMesh: (jobId, signal) => downloadMesh(jobId, { ...baseOptions, endpoint, signal }),
  };
}

/**
 * Legacy sync helper: uploads captured 512×512 PNG views to `POST /reconstruct` and returns a
 * binary `.ply`/`.glb` model, or gracefully falls back when unavailable.
 */
export async function reconstructFace3d(
  views: readonly Blob[],
  options: Recon3dClientOptions = {},
): Promise<Recon3dResult> {
  const endpoint = resolveRecon3dEndpoint(options.endpoint);
  if (!endpoint) {
    return {
      status: "fallback",
      reason: "not-configured",
      message: "No remote 3D reconstruction endpoint configured; using local browser engine.",
    };
  }
  if (views.length === 0) {
    return {
      status: "fallback",
      reason: "invalid-input",
      message: "No views provided for remote 3D reconstruction.",
    };
  }
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (!fetchImpl) {
    return {
      status: "fallback",
      reason: "network-error",
      message: "Fetch API unavailable; using local browser engine.",
    };
  }

  const healthy = await checkRecon3dHealth({ ...options, endpoint, fetchImpl });
  if (!healthy) {
    return {
      status: "fallback",
      reason: "unhealthy",
      message: "Remote 3D engine did not respond to /health; falling back to local browser engine.",
    };
  }

  const form = new FormData();
  views.forEach((blob, index) => {
    const name = `${String(index).padStart(5, "0")}.png`;
    form.append("views", blob, name);
  });

  try {
    const res = await fetchWithTimeout(
      fetchImpl,
      `${endpoint}/reconstruct`,
      { method: "POST", headers: authHeaders(options.token), body: form },
      options.reconstructTimeoutMs ?? RECONSTRUCT_TIMEOUT_DEFAULT_MS,
      options.signal,
    );
    if (!res.ok) {
      return {
        status: "fallback",
        reason: "server-error",
        message: `Remote 3D engine returned HTTP ${res.status}; falling back to local browser engine.`,
      };
    }
    const buffer = await res.arrayBuffer();
    if (buffer.byteLength === 0) {
      return {
        status: "fallback",
        reason: "server-error",
        message: "Remote 3D engine returned an empty model payload.",
      };
    }
    const format = formatFromContentType(res.headers.get("content-type"), buffer);
    return {
      status: "ok",
      buffer,
      metadata: {
        engine: res.headers.get("x-recon-engine") || "uvfacefusion",
        format,
        durationMs: parseOptionalNumber(res.headers.get("x-recon-time-ms")),
        peakVramMb: parseOptionalNumber(res.headers.get("x-recon-peak-vram-mb")),
      },
    };
  } catch (err) {
    const isAbort = err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError");
    return {
      status: "fallback",
      reason: isAbort ? "timeout" : "network-error",
      message: isAbort
        ? "Remote 3D reconstruction timed out; falling back to local browser engine."
        : "Network error contacting remote 3D engine; falling back to local browser engine.",
    };
  }
}

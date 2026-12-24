/**
 * Seamless HTTP client for an optional external 3D face reconstruction engine (e.g. UVFaceFusion).
 *
 * Contract:
 * - `GET {endpoint}/health` -> 2xx JSON health check
 * - `POST {endpoint}/reconstruct` -> `multipart/form-data` with PNG views (`views`), returning a
 *   binary `.ply` or `.glb` payload with optional telemetry headers (`X-Recon-Engine`,
 *   `X-Recon-Time-Ms`, `X-Recon-Peak-Vram-Mb`).
 *
 * Zero-friction fallback: whenever no endpoint is configured, `/health` fails, or reconstruction
 * errors/times out, the client returns `{ status: "fallback" }` so the app stays 100% functional
 * on the local browser engine ($0).
 */
import type { MeshModelFormat } from "@/components/results/meshModelLoader";

export interface Recon3dMetadata {
  engine: string;
  format: MeshModelFormat;
  durationMs: number | null;
  peakVramMb: number | null;
}

export type Recon3dResult =
  | { status: "ok"; buffer: ArrayBuffer; metadata: Recon3dMetadata }
  | {
      status: "fallback";
      reason: "not-configured" | "unhealthy" | "invalid-input" | "network-error" | "server-error" | "timeout";
      message: string;
    };

export interface Recon3dClientOptions {
  /** Override endpoint URL (defaults to expert setting or `VITE_RECON3D_URL`). */
  endpoint?: string | null;
  /** Fetch implementation override for testing. */
  fetchImpl?: typeof fetch;
  /** Health probe timeout in milliseconds. */
  healthTimeoutMs?: number;
  /** Reconstruction request timeout in milliseconds. */
  reconstructTimeoutMs?: number;
}

const HEALTH_TIMEOUT_DEFAULT_MS = 3_500;
const RECONSTRUCT_TIMEOUT_DEFAULT_MS = 120_000;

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
  const envUrl =
    typeof import.meta !== "undefined" && import.meta.env
      ? (import.meta.env.VITE_RECON3D_URL as string | undefined)
      : undefined;
  return normalizeRecon3dEndpoint(envUrl);
}

function parseOptionalNumber(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const n = Number.parseFloat(headerValue);
  return Number.isFinite(n) ? n : null;
}

function formatFromContentType(contentType: string | null, buffer: ArrayBuffer): MeshModelFormat {
  const ct = (contentType ?? "").toLowerCase();
  if (ct.includes("gltf-binary") || ct.includes("glb")) return "glb";
  if (buffer.byteLength >= 4 && new DataView(buffer, 0, 4).getUint32(0, true) === 0x46546c67) return "glb";
  return "ply";
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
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
    );
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Uploads captured 512×512 PNG views to the remote 3D reconstruction service and returns a binary
 * `.ply`/`.glb` model, or gracefully falls back when unavailable.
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
      { method: "POST", body: form },
      options.reconstructTimeoutMs ?? RECONSTRUCT_TIMEOUT_DEFAULT_MS,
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
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      status: "fallback",
      reason: isAbort ? "timeout" : "network-error",
      message: isAbort
        ? "Remote 3D reconstruction timed out; falling back to local browser engine."
        : "Network error contacting remote 3D engine; falling back to local browser engine.",
    };
  }
}

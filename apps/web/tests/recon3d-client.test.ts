import { describe, expect, it, vi } from "vitest";
import {
  checkRecon3dHealth,
  normalizeRecon3dEndpoint,
  reconstructFace3d,
  resolveRecon3dEndpoint,
} from "../src/lib/recon3dClient";

describe("recon3dClient", () => {
  it("normalizes valid http/https endpoints and rejects invalid ones", () => {
    expect(normalizeRecon3dEndpoint("https://recon.example.com///")).toBe("https://recon.example.com");
    expect(normalizeRecon3dEndpoint("http://localhost:8000/api/")).toBe("http://localhost:8000/api");
    expect(normalizeRecon3dEndpoint("ftp://bad.example.com")).toBeNull();
    expect(normalizeRecon3dEndpoint("not-a-url")).toBeNull();
    expect(normalizeRecon3dEndpoint("")).toBeNull();
    expect(resolveRecon3dEndpoint("https://override.example.com/")).toBe("https://override.example.com");
  });

  it("falls back cleanly when no endpoint is configured", async () => {
    const res = await reconstructFace3d([new Blob(["png"], { type: "image/png" })], { endpoint: "" });
    expect(res.status).toBe("fallback");
    if (res.status === "fallback") {
      expect(res.reason).toBe("not-configured");
    }
  });

  it("falls back cleanly when /health fails or network throws", async () => {
    const unhealthyFetch = vi.fn(async () => new Response("down", { status: 503 }));
    expect(await checkRecon3dHealth({ endpoint: "https://recon.example.com", fetchImpl: unhealthyFetch })).toBe(false);
    const res1 = await reconstructFace3d([new Blob(["png"], { type: "image/png" })], {
      endpoint: "https://recon.example.com",
      fetchImpl: unhealthyFetch,
    });
    expect(res1.status).toBe("fallback");
    if (res1.status === "fallback") expect(res1.reason).toBe("unhealthy");

    const throwingFetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/health")) return new Response("ok", { status: 200 });
      throw new TypeError("Failed to fetch");
    });
    const res2 = await reconstructFace3d([new Blob(["png"], { type: "image/png" })], {
      endpoint: "https://recon.example.com",
      fetchImpl: throwingFetch,
    });
    expect(res2.status).toBe("fallback");
    if (res2.status === "fallback") expect(res2.reason).toBe("network-error");
  });

  it("uploads multipart views and parses binary PLY response with telemetry headers", async () => {
    const payload = new TextEncoder().encode("ply\nformat ascii 1.0\nend_header\n").buffer;
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/health")) return new Response("ok", { status: 200 });
      expect(init?.method).toBe("POST");
      expect(init?.body).toBeInstanceOf(FormData);
      const form = init?.body as FormData;
      expect(form.getAll("views")).toHaveLength(2);
      return new Response(payload, {
        status: 200,
        headers: {
          "content-type": "application/octet-stream",
          "x-recon-engine": "UVFaceFusion",
          "x-recon-time-ms": "4320",
          "x-recon-peak-vram-mb": "9120",
        },
      });
    });

    const views = [new Blob(["a"], { type: "image/png" }), new Blob(["b"], { type: "image/png" })];
    const res = await reconstructFace3d(views, {
      endpoint: "https://recon.example.com",
      fetchImpl: mockFetch,
    });
    expect(res.status).toBe("ok");
    if (res.status === "ok") {
      expect(res.metadata.engine).toBe("UVFaceFusion");
      expect(res.metadata.format).toBe("ply");
      expect(res.metadata.durationMs).toBe(4320);
      expect(res.metadata.peakVramMb).toBe(9120);
      expect(res.buffer.byteLength).toBe(payload.byteLength);
    }
  });
});

import {
  Recon3dApiError,
  createHttpRecon3DProvider,
  describeRecon3dStage,
  downloadMesh,
  pollJob,
  submitViews,
} from "../src/lib/recon3dClient";

describe("Recon3DProvider async worker contract", () => {
  it("submits views with Bearer auth, polls until completed, and downloads colored PLY mesh", async () => {
    const payload = new TextEncoder().encode("ply\nformat ascii 1.0\nend_header\n").buffer;
    let pollCalls = 0;
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const auth = new Headers(init?.headers).get("authorization");
      if (url.endsWith("/v1/reconstruct")) {
        expect(init?.method).toBe("POST");
        expect(auth).toBe("Bearer secret-token");
        const form = init?.body as FormData;
        expect(form.getAll("views")).toHaveLength(2);
        return new Response(
          JSON.stringify({
            job_id: "abc123def456",
            status: "queued",
            progress: 0,
            stage: "queued",
            message: "Queued",
          }),
          { status: 202, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith("/v1/jobs/abc123def456")) {
        expect(auth).toBe("Bearer secret-token");
        pollCalls += 1;
        const done = pollCalls >= 2;
        return new Response(
          JSON.stringify({
            job_id: "abc123def456",
            status: done ? "completed" : "inferring",
            progress: done ? 100 : 62,
            stage: done ? "completed" : "inferring",
            message: done ? "Ready" : "Reconstructing",
            mesh_url: done ? "/v1/jobs/abc123def456/mesh" : null,
            telemetry: done
              ? { duration_ms: 4200, peak_vram_mb: 12100, colored: true, direct_coverage_pct: 91.2 }
              : null,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith("/v1/jobs/abc123def456/mesh")) {
        expect(auth).toBe("Bearer secret-token");
        return new Response(payload, {
          status: 200,
          headers: {
            "content-type": "application/octet-stream",
            "content-disposition": 'attachment; filename="result_colored.ply"',
            "x-recon-engine": "uvfacefusion",
            "x-recon-colored": "true",
            "x-recon-time-ms": "4200",
            "x-recon-peak-vram-mb": "12100",
            "x-recon-direct-coverage-pct": "91.2",
          },
        });
      }
      return new Response("not found", { status: 404 });
    });

    const provider = createHttpRecon3DProvider({
      endpoint: "https://worker.example.com/",
      token: "secret-token",
      fetchImpl: mockFetch,
    });
    const queued = await provider.submitViews([
      new Blob(["a"], { type: "image/png" }),
      new Blob(["b"], { type: "image/png" }),
    ]);
    expect(queued.jobId).toBe("abc123def456");
    expect(queued.status).toBe("queued");

    const updates: string[] = [];
    const done = await provider.pollJob(queued.jobId, {
      intervalMs: 50,
      onUpdate: (s) => updates.push(s.status),
    });
    expect(updates).toEqual(["inferring", "completed"]);
    expect(done.meshUrl).toBe("https://worker.example.com/v1/jobs/abc123def456/mesh");

    const mesh = await provider.downloadMesh(queued.jobId);
    expect(mesh.fileName).toBe("result_colored.ply");
    expect(mesh.metadata.colored).toBe(true);
    expect(mesh.metadata.directCoveragePct).toBe(91.2);
    expect(mesh.buffer.byteLength).toBe(payload.byteLength);
  });

  it("propagates 401/429 Recon3dApiError and respects AbortSignal during polling", async () => {
    const rateLimitFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ detail: "Too many jobs" }), {
          status: 429,
          headers: { "content-type": "application/json", "retry-after": "120" },
        }),
    );
    await expect(
      submitViews([new Blob(["a"], { type: "image/png" })], {
        endpoint: "https://worker.example.com",
        fetchImpl: rateLimitFetch,
      }),
    ).rejects.toMatchObject({ name: "Recon3dApiError", status: 429, retryAfterSeconds: 120 });

    const abortController = new AbortController();
    const pendingFetch = vi.fn(async () => {
      abortController.abort(new DOMException("Canceled", "AbortError"));
      return new Response(JSON.stringify({ job_id: "j1", status: "queued", progress: 0 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    await expect(
      pollJob("j1", {
        endpoint: "https://worker.example.com",
        fetchImpl: pendingFetch,
        signal: abortController.signal,
      }),
    ).rejects.toBeDefined();

    await expect(
      downloadMesh("missing", {
        endpoint: "https://worker.example.com",
        fetchImpl: vi.fn(async () => new Response("Unauthorized", { status: 401 })),
      }),
    ).rejects.toBeInstanceOf(Recon3dApiError);

    expect(describeRecon3dStage("coloring", "pl")).toMatch(/kolor/i);
    expect(describeRecon3dStage("inferring", "en")).toMatch(/Reconstructing/i);
  });
});
